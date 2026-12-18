import path from "node:path";
import { spawn } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  rm,
  writeFile,
} from "node:fs/promises";
import { performance } from "node:perf_hooks";

const texts = [
  "Every extraordinary journey begins with a simple idea.",
  "Curiosity encourages us to explore the world around us.",
  "Every discovery opens the door to new possibilities.",
  "Learning gives our imagination the power to grow.",
  "Challenges teach us to think differently and creatively.",
  "With determination, difficult goals become achievable.",
  "Technology gives creative ideas new ways to come alive.",
  "Innovation begins when imagination meets practical action.",
  "Collaboration brings different perspectives together.",
  "Every small improvement moves us closer to excellence.",
  "Our creativity can inspire positive change in the world.",
  "And every extraordinary achievement begins with a spark.",
  "New perspectives help us discover unexpected opportunities.",
  "Knowledge becomes powerful when we put it into practice.",
  "Creative thinking helps us solve meaningful problems.",
  "Every experiment teaches us something valuable.",
  "Progress comes from learning, improving and trying again.",
  "Great ideas become stronger when people work together.",
  "Technology can connect imagination with real-world solutions.",
  "Our decisions today can shape a brighter tomorrow.",
  "Innovation grows through curiosity and continuous learning.",
  "There is always another possibility waiting to be explored.",
  "The future belongs to those who dare to create.",
  "And every extraordinary achievement begins with imagination.",
];

const modelPath = path.resolve(
  "models/tts/piper/en_US-libritts-high/en_US-libritts-high.onnx",
);
const configPath = `${modelPath}.json`;
const python = path.resolve(".venv/Scripts/python.exe");
const worker = path.resolve("scripts/piper-batch-worker.py");
const ffmpeg = "ffmpeg";
const ffprobe = "ffprobe";
const sampleRate = 22050;
const sceneDuration = 5;
const timeoutMs = 600000;

function timed<T>(operation: () => Promise<T>) {
  const start = performance.now();
  return operation().then((value) => ({
    value,
    seconds: (performance.now() - start) / 1000,
  }));
}

function run(
  command: string,
  args: string[],
  cwd?: string,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      shell: false,
      ...(cwd ? { cwd } : {}),
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`${path.basename(command)} timed out.`));
    }, timeoutMs);

    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve({ stdout, stderr });
    }

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout = (stdout + chunk.toString()).slice(-100000);
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });

    child.on("error", (error) => finish(error));
    child.on("close", (code) => {
      if (code === 0) finish();
      else finish(
        new Error(`${path.basename(command)} exited ${code}:\n${stderr}`),
      );
    });
  });
}

async function probe(file: string): Promise<number> {
  const result = await run(ffprobe, [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    file,
  ]);

  const duration = Number.parseFloat(result.stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Invalid duration reported for ${file}`);
  }
  return duration;
}

async function main() {
  await Promise.all([
    access(modelPath),
    access(configPath),
    access(python),
    access(worker),
  ]);

  const outputDirectory = path.resolve("data/narration-phase-profile");
  await mkdir(outputDirectory, { recursive: true });

  const workDirectory = await mkdtemp(
    path.join(outputDirectory, ".profile-"),
  );

  try {
    const jobs = texts.map((text, index) => ({
      text,
      outputPath: path.join(
        workDirectory,
        `scene-${String(index + 1).padStart(3, "0")}-raw.wav`,
      ),
    }));

    const manifestPath = path.join(workDirectory, "manifest.json");

    await writeFile(
      manifestPath,
      JSON.stringify({ modelPath, configPath, jobs }),
      "utf8",
    );

    console.log("\n===== 1. PIPER BATCH WORKER =====");

    const workerTiming = await timed(() =>
      run(python, [worker, manifestPath]),
    );

    const workerResponse = JSON.parse(workerTiming.value.stdout.trim());

    if (workerResponse.completed !== jobs.length) {
      throw new Error(
        `Worker completed ${workerResponse.completed} of ${jobs.length} jobs.`,
      );
    }

    console.log(`Batch worker: ${workerTiming.seconds.toFixed(2)}s`);

    console.log("\n===== 2. RAW AUDIO DURATION CHECKS =====");

    const probeTiming = await timed(async () => {
      const durations: number[] = [];

      for (const job of jobs) {
        durations.push(await probe(job.outputPath));
      }

      return durations;
    });

    console.log(`24 FFprobe calls: ${probeTiming.seconds.toFixed(2)}s`);
    console.log(
      `Average per probe: ${(probeTiming.seconds / jobs.length).toFixed(3)}s`,
    );

    for (let i = 0; i < probeTiming.value.length; i++) {
      if (probeTiming.value[i] > sceneDuration) {
        throw new Error(
          `Scene ${i + 1} narration exceeds its ${sceneDuration}s duration.`,
        );
      }
    }

    console.log("\n===== 3. PER-SCENE AUDIO ALIGNMENT =====");

    const alignmentTiming = await timed(async () => {
      const alignedFiles: string[] = [];

      for (let i = 0; i < jobs.length; i++) {
        const output = path.join(
          workDirectory,
          `scene-${String(i + 1).padStart(3, "0")}.wav`,
        );

        await run(ffmpeg, [
          "-y", "-i", jobs[i].outputPath,
          "-af",
          `apad=whole_dur=${sceneDuration},atrim=duration=${sceneDuration},asetpts=PTS-STARTPTS`,
          "-ar", String(sampleRate),
          "-ac", "1",
          "-c:a", "pcm_s16le",
          output,
        ]);

        alignedFiles.push(output);
      }

      return alignedFiles;
    });

    console.log(
      `24 alignment FFmpeg processes: ${alignmentTiming.seconds.toFixed(2)}s`,
    );
    console.log(
      `Average per alignment: ${(alignmentTiming.seconds / jobs.length).toFixed(3)}s`,
    );

    console.log("\n===== 4. FINAL CONCATENATION =====");

    const concatPath = path.join(workDirectory, "concat.txt");

    await writeFile(
      concatPath,
      jobs.map((_, i) =>
        `file 'scene-${String(i + 1).padStart(3, "0")}.wav'`
      ).join("\n") + "\n",
      "utf8",
    );

    const assembledPath = path.join(workDirectory, "assembled.wav");

    const concatTiming = await timed(() =>
      run(ffmpeg, [
        "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", "concat.txt",
        "-ar", String(sampleRate),
        "-ac", "1",
        "-c:a", "pcm_s16le",
        assembledPath,
      ], workDirectory),
    );

    const finalDuration = await probe(assembledPath);

    if (Math.abs(finalDuration - 120) > 1) {
      throw new Error(
        `Expected approximately 120 seconds; received ${finalDuration.toFixed(3)}.`,
      );
    }

    const phases = {
      batchWorkerSeconds: workerTiming.seconds,
      rawDurationChecksSeconds: probeTiming.seconds,
      sceneAlignmentSeconds: alignmentTiming.seconds,
      finalConcatenationSeconds: concatTiming.seconds,
    };

    const measuredTotal = Object.values(phases).reduce(
      (sum, value) => sum + value,
      0,
    );

    console.log("\n===== NARRATION PHASE PROFILE =====");
    console.log(JSON.stringify({
      sceneCount: jobs.length,
      finalNarrationSeconds: Number(finalDuration.toFixed(3)),
      phases: Object.fromEntries(
        Object.entries(phases).map(([key, value]) => [
          key,
          Number(value.toFixed(3)),
        ]),
      ),
      measuredTotalSeconds: Number(measuredTotal.toFixed(2)),
      outputVerified: true,
    }, null, 2));
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error("\nNARRATION PROFILE FAILED:");
  console.error(error);
  process.exitCode = 1;
});
