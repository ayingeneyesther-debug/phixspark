import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { VideoScene } from "../planner/plan-schema.js";

export interface SceneNarrationOptions {
  readonly scenes: readonly VideoScene[];
  readonly modelPath: string;
  readonly outputPath: string;
  readonly configPath?: string;
  readonly piperExecutablePath?: string;
  readonly ffmpegPath?: string;
  readonly ffprobePath?: string;
  readonly timeoutMs?: number;
}

export interface SceneNarrationResult {
  readonly outputPath: string;
  readonly durationSeconds: number;
  readonly sceneCount: number;
  readonly narratedSceneCount: number;
  readonly silentSceneCount: number;
}

interface PiperBatchResult {
  readonly completed?: unknown;
}

const DEFAULT_TIMEOUT_MS = 600_000;
const MAX_TIMEOUT_MS = 600_000;
const AUDIO_SAMPLE_RATE = 22_050;
const DURATION_TOLERANCE_SECONDS = 0.08;

export function validateSceneNarrationOptions(options: SceneNarrationOptions): void {
  if (!Array.isArray(options.scenes) || options.scenes.length < 2 || options.scenes.length > 100) {
    throw new Error("Narration requires between 2 and 100 scenes.");
  }
  if (!options.modelPath.trim()) throw new Error("Piper model path must not be empty.");
  if (!options.outputPath.trim() || !options.outputPath.toLowerCase().endsWith(".wav")) {
    throw new Error("Narration output path must be a non-empty .wav path.");
  }
  if (options.configPath !== undefined && !options.configPath.trim()) {
    throw new Error("Piper config path must not be empty.");
  }
  if (options.piperExecutablePath !== undefined && !options.piperExecutablePath.trim()) {
    throw new Error("Piper executable path must not be empty.");
  }
  if (options.ffmpegPath !== undefined && !options.ffmpegPath.trim()) {
    throw new Error("FFmpeg path must not be empty.");
  }
  if (options.ffprobePath !== undefined && !options.ffprobePath.trim()) {
    throw new Error("FFprobe path must not be empty.");
  }
  if (
    options.timeoutMs !== undefined &&
    (!Number.isInteger(options.timeoutMs) ||
      options.timeoutMs < 1_000 ||
      options.timeoutMs > MAX_TIMEOUT_MS)
  ) {
    throw new Error("Narration timeout must be between 1000 and 600000 ms.");
  }

  const sceneNumbers = new Set<number>();
  for (const scene of options.scenes) {
    if (!Number.isInteger(scene.sceneNumber) || scene.sceneNumber < 1) {
      throw new Error("Every scene must have a positive integer scene number.");
    }
    if (sceneNumbers.has(scene.sceneNumber)) {
      throw new Error(`Duplicate scene number: ${scene.sceneNumber}.`);
    }
    sceneNumbers.add(scene.sceneNumber);
    if (!Number.isInteger(scene.durationSeconds) || scene.durationSeconds < 1) {
      throw new Error(`Scene ${scene.sceneNumber} must have a positive integer duration.`);
    }
    if (typeof scene.narration !== "string") {
      throw new Error(`Scene ${scene.sceneNumber} narration must be text.`);
    }
  }
}

function runProcess(
  command: string,
  args: readonly string[],
  timeoutMs: number,
  cwd?: string,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      windowsHide: true,
      shell: false,
      ...(cwd ? { cwd } : {}),
    });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve({ stdout, stderr });
    };

    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`${path.basename(command)} timed out after ${timeoutMs} ms.`));
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout = (stdout + chunk.toString("utf8")).slice(-100_000);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-4_000);
    });
    child.on("error", (error) => {
      finish(new Error(`Could not start ${command}: ${error.message}`));
    });
    child.on("close", (code) => {
      if (code === 0) finish();
      else finish(new Error(`${path.basename(command)} exited with code ${code}.\n${stderr}`));
    });
  });
}

async function probeDuration(
  ffprobePath: string,
  filePath: string,
  timeoutMs: number,
): Promise<number> {
  const result = await runProcess(
    ffprobePath,
    [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      filePath,
    ],
    timeoutMs,
  );

  const duration = Number.parseFloat(result.stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`FFprobe could not read a valid audio duration for ${filePath}.`);
  }
  return duration;
}

export async function createSceneNarration(
  options: SceneNarrationOptions,
): Promise<SceneNarrationResult> {
  validateSceneNarrationOptions(options);

  const ffmpeg = options.ffmpegPath ?? "ffmpeg";
  const ffprobe = options.ffprobePath ?? "ffprobe";
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const outputPath = path.resolve(options.outputPath);
  const outputDirectory = path.dirname(outputPath);
  const modelPath = path.resolve(options.modelPath);
  const configPath = path.resolve(options.configPath ?? `${options.modelPath}.json`);

  // Preserve the existing Piper executable option and use its virtual
  // environment's Python interpreter to run the batch worker.
  const piperExecutable = path.resolve(
    options.piperExecutablePath ?? ".venv/Scripts/piper.exe",
  );
  const pythonExecutable = path.join(path.dirname(piperExecutable), "python.exe");
  const workerPath = fileURLToPath(
    new URL("../../scripts/piper-batch-worker.py", import.meta.url),
  );

  await mkdir(outputDirectory, { recursive: true });
  await access(modelPath);
  await access(configPath);
  await access(pythonExecutable);
  await access(workerPath);

  const workDirectory = await mkdtemp(
    path.join(outputDirectory, ".phixspark-narration-"),
  );

  let narratedSceneCount = 0;
  let silentSceneCount = 0;
  const expectedDuration = options.scenes.reduce(
    (total, scene) => total + scene.durationSeconds,
    0,
  );

  try {
    const rawPaths = new Map<number, string>();
    const jobs: Array<{ text: string; outputPath: string }> = [];

    // Prepare every non-empty narration before starting Piper.
    options.scenes.forEach((scene, index) => {
      if (!scene.narration.trim()) return;

      const stem = `scene-${String(index + 1).padStart(3, "0")}`;
      const rawPath = path.join(workDirectory, `${stem}-raw.wav`);

      rawPaths.set(index, rawPath);
      jobs.push({
        text: scene.narration,
        outputPath: rawPath,
      });
    });

    // One Python process loads the Piper model once and synthesizes
    // every narrated scene in this video.
    if (jobs.length > 0) {
      const manifestPath = path.join(workDirectory, "piper-batch-manifest.json");

      await writeFile(
        manifestPath,
        JSON.stringify({
          modelPath,
          configPath,
          jobs,
        }),
        "utf8",
      );

      const batchResult = await runProcess(
        pythonExecutable,
        [workerPath, manifestPath],
        timeoutMs,
      );

      let workerResponse: PiperBatchResult;
      try {
        workerResponse = JSON.parse(batchResult.stdout.trim()) as PiperBatchResult;
      } catch {
        throw new Error(
          `Piper batch worker returned invalid JSON. Output: ${batchResult.stdout.slice(-2_000)}`,
        );
      }

      if (workerResponse.completed !== jobs.length) {
        throw new Error(
          `Piper batch worker completed ${String(workerResponse.completed)} ` +
          `of ${jobs.length} narration jobs.`,
        );
      }

      // Confirm every expected WAV exists before beginning alignment.
      for (const rawPath of rawPaths.values()) {
        await access(rawPath);
      }
    }

    const concatLines: string[] = [];

    for (let index = 0; index < options.scenes.length; index += 1) {
      const scene = options.scenes[index]!;
      const stem = `scene-${String(index + 1).padStart(3, "0")}`;
      const rawPath = rawPaths.get(index);
      const alignedName = `${stem}.wav`;
      const alignedPath = path.join(workDirectory, alignedName);

      if (rawPath) {
        const spokenDuration = await probeDuration(ffprobe, rawPath, timeoutMs);
        if (spokenDuration > scene.durationSeconds) {
          throw new Error(
            `Scene ${scene.sceneNumber} narration is too long ` +
            `(${spokenDuration.toFixed(2)}s for a ${scene.durationSeconds}s scene). ` +
            "Shorten the narration or increase the scene duration.",
          );
        }

        await runProcess(
          ffmpeg,
          [
            "-y", "-i", rawPath,
            "-af",
            `apad=whole_dur=${scene.durationSeconds},` +
              `atrim=duration=${scene.durationSeconds},asetpts=PTS-STARTPTS`,
            "-ar", String(AUDIO_SAMPLE_RATE),
            "-ac", "1",
            "-c:a", "pcm_s16le",
            alignedPath,
          ],
          timeoutMs,
        );
        narratedSceneCount += 1;
      } else {
        await runProcess(
          ffmpeg,
          [
            "-y",
            "-f", "lavfi",
            "-i", `anullsrc=r=${AUDIO_SAMPLE_RATE}:cl=mono`,
            "-t", String(scene.durationSeconds),
            "-ar", String(AUDIO_SAMPLE_RATE),
            "-ac", "1",
            "-c:a", "pcm_s16le",
            alignedPath,
          ],
          timeoutMs,
        );
        silentSceneCount += 1;
      }

      concatLines.push(`file '${alignedName}'`);
    }

    await writeFile(
      path.join(workDirectory, "concat.txt"),
      `${concatLines.join("\n")}\n`,
      "utf8",
    );

    const assembledPath = path.join(workDirectory, "narration-complete.wav");
    await runProcess(
      ffmpeg,
      [
        "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", "concat.txt",
        "-ar", String(AUDIO_SAMPLE_RATE),
        "-ac", "1",
        "-c:a", "pcm_s16le",
        assembledPath,
      ],
      timeoutMs,
      workDirectory,
    );

    const actualDuration = await probeDuration(ffprobe, assembledPath, timeoutMs);
    if (
      Math.abs(actualDuration - expectedDuration) >
      DURATION_TOLERANCE_SECONDS * options.scenes.length
    ) {
      throw new Error(
        `Assembled narration duration mismatch: expected ${expectedDuration}s, ` +
        `received ${actualDuration.toFixed(3)}s.`,
      );
    }

    // Replace an existing output only after the new WAV has been assembled and verified.
    await rm(outputPath, { force: true });
    await rename(assembledPath, outputPath);

    return {
      outputPath,
      durationSeconds: actualDuration,
      sceneCount: options.scenes.length,
      narratedSceneCount,
      silentSceneCount,
    };
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}