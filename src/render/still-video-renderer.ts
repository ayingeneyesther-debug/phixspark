import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type RenderAspectRatio = "16:9" | "9:16" | "1:1";

export interface StillScene {
  readonly imagePath: string;
  readonly durationSeconds: number;
}

export interface StillVideoOptions {
  readonly scenes: readonly StillScene[];
  readonly outputPath: string;
  readonly audioPath?: string;
  readonly aspectRatio: RenderAspectRatio;
  readonly ffmpegPath?: string;
  readonly ffprobePath?: string;
  readonly fps?: number;
  readonly timeoutMs?: number;
}

export interface RenderedVideo {
  readonly outputPath: string;
  readonly durationSeconds: number;
  readonly width: number;
  readonly height: number;
  readonly codec: string;
  readonly audioCodec?: string;
}

interface ProcessResult {
  readonly stdout: string;
  readonly stderr: string;
}

const MAX_DURATION_SECONDS = 300;
const MAX_SCENES = 100;

export function getOutputDimensions(ratio: RenderAspectRatio): {
  width: number;
  height: number;
} {
  switch (ratio) {
    case "16:9":
      return { width: 1280, height: 720 };
    case "9:16":
      return { width: 720, height: 1280 };
    case "1:1":
      return { width: 1080, height: 1080 };
  }
}

function runProcess(
  command: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      windowsHide: true,
      shell: false,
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
      finish(new Error(`${command} timed out after ${timeoutMs} ms`));
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (error) => finish(error));

    child.on("close", (code) => {
      if (code === 0) {
        finish();
      } else {
        finish(
          new Error(
            `${command} exited with code ${code}.\n${stderr.slice(-5000)}`,
          ),
        );
      }
    });
  });
}

function concatFilePath(filePath: string): string {
  const normalized = path.resolve(filePath).replace(/\\/g, "/");
  return normalized.replace(/'/g, "'\\''");
}

function validateOptions(options: StillVideoOptions): void {
  if (options.scenes.length === 0 || options.scenes.length > MAX_SCENES) {
    throw new Error(`Scene count must be between 1 and ${MAX_SCENES}.`);
  }

  const total = options.scenes.reduce((sum, scene) => {
    if (
      !Number.isInteger(scene.durationSeconds) ||
      scene.durationSeconds < 1
    ) {
      throw new Error("Every scene duration must be a positive whole number.");
    }

    if (!scene.imagePath.trim()) {
      throw new Error("Every scene must have an image path.");
    }

    return sum + scene.durationSeconds;
  }, 0);

  if (total > MAX_DURATION_SECONDS) {
    throw new Error("Total video duration cannot exceed 300 seconds.");
  }

  if (!options.outputPath.toLowerCase().endsWith(".mp4")) {
    throw new Error("Output path must end in .mp4.");
  }

  if (options.audioPath !== undefined && !options.audioPath.trim()) {
    throw new Error("Audio path must not be empty.");
  }

  if (
    options.fps !== undefined &&
    (!Number.isInteger(options.fps) || options.fps < 1 || options.fps > 60)
  ) {
    throw new Error("FPS must be a whole number between 1 and 60.");
  }
}

export async function renderStillVideo(
  options: StillVideoOptions,
): Promise<RenderedVideo> {
  validateOptions(options);

  const ffmpeg = options.ffmpegPath ?? "ffmpeg";
  const ffprobe = options.ffprobePath ?? "ffprobe";
  const fps = options.fps ?? 24;
  const timeoutMs = options.timeoutMs ?? 600_000;
  const dimensions = getOutputDimensions(options.aspectRatio);
  const outputPath = path.resolve(options.outputPath);

  for (const scene of options.scenes) {
    await access(path.resolve(scene.imagePath));
  }

  if (options.audioPath !== undefined) {
    await access(path.resolve(options.audioPath));
  }

  const totalDurationSeconds = options.scenes.reduce(
    (sum, scene) => sum + scene.durationSeconds,
    0,
  );

  await mkdir(path.dirname(outputPath), { recursive: true });

  const tempDir = await mkdtemp(
    path.join(os.tmpdir(), "phixspark-render-"),
  );

  try {
    const clipPaths: string[] = [];

    for (let index = 0; index < options.scenes.length; index += 1) {
      const scene = options.scenes[index];

      if (!scene) {
        throw new Error(`Scene ${index + 1} is missing.`);
      }

      const clipPath = path.join(
        tempDir,
        `scene-${String(index + 1).padStart(3, "0")}.mp4`,
      );

      const { width, height } = dimensions;

      const filter = [
        `scale=${width}:${height}:force_original_aspect_ratio=increase`,
        `crop=${width}:${height}`,
        `zoompan=z='min(zoom+0.0005,1.05)':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${width}x${height}:fps=${fps}`,
        "setsar=1",
        "format=yuv420p",
      ].join(",");

      await runProcess(
        ffmpeg,
        [
          "-y",
          "-loop", "1",
          "-framerate", String(fps),
          "-t", String(scene.durationSeconds),
          "-i", path.resolve(scene.imagePath),
          "-vf", filter,
          "-an",
          "-c:v", "libx264",
          "-preset", "veryfast",
          "-crf", "23",
          "-pix_fmt", "yuv420p",
          "-r", String(fps),
          "-t", String(scene.durationSeconds),
          clipPath,
        ],
        timeoutMs,
      );

      clipPaths.push(clipPath);
    }

    const concatPath = path.join(tempDir, "scenes.txt");

    const concatContents = clipPaths
      .map((clip) => `file '${concatFilePath(clip)}'`)
      .join("\n");

    await writeFile(concatPath, `${concatContents}\n`, "utf8");

    const assemblyArgs = [
      "-y",
      "-f", "concat",
      "-safe", "0",
      "-i", concatPath,
    ];

    if (options.audioPath !== undefined) {
      assemblyArgs.push(
        "-i", path.resolve(options.audioPath),
        "-map", "0:v:0",
        "-map", "1:a:0",
      );
    }

    assemblyArgs.push("-c:v", "copy");

    if (options.audioPath !== undefined) {
      assemblyArgs.push(
        "-af", "apad",
        "-c:a", "aac",
        "-b:a", "192k",
      );
    } else {
      assemblyArgs.push("-an");
    }

    assemblyArgs.push(
      "-t", String(totalDurationSeconds),
      "-movflags", "+faststart",
      outputPath,
    );

    await runProcess(ffmpeg, assemblyArgs, timeoutMs);

    const probe = await runProcess(
      ffprobe,
      [
        "-v", "error",
        "-show_entries", "format=duration:stream=codec_type,codec_name,width,height",
        "-of", "json",
        outputPath,
      ],
      30_000,
    );

    const metadata = JSON.parse(probe.stdout) as {
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
      }>;
      format?: { duration?: string };
    };

    const videoStream = metadata.streams?.find(
      (stream) => stream.codec_type === "video",
    );
    const audioStream = metadata.streams?.find(
      (stream) => stream.codec_type === "audio",
    );

    const durationSeconds = Number(metadata.format?.duration);

    if (
      !videoStream ||
      !Number.isFinite(durationSeconds) ||
      durationSeconds <= 0
    ) {
      throw new Error("FFprobe could not verify the generated MP4.");
    }

    if (options.audioPath !== undefined && !audioStream) {
      throw new Error("FFprobe could not verify the generated audio track.");
    }

    return {
      outputPath,
      durationSeconds,
      width: videoStream.width ?? dimensions.width,
      height: videoStream.height ?? dimensions.height,
      codec: videoStream.codec_name ?? "unknown",
      ...(audioStream?.codec_name
        ? { audioCodec: audioStream.codec_name }
        : {}),
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
