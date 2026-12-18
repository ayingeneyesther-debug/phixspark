import { spawn } from "node:child_process";
import { access, mkdir, open, rm, stat } from "node:fs/promises";
import path from "node:path";

export interface PiperTtsOptions {
  readonly text: string;
  readonly modelPath: string;
  readonly outputPath: string;
  readonly configPath?: string;
  readonly executablePath?: string;
  readonly timeoutMs?: number;
}

export interface PiperTtsResult {
  readonly outputPath: string;
  readonly format: "wav";
}

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;

export function validatePiperTtsOptions(options: PiperTtsOptions): void {
  if (!options.text.trim()) {
    throw new Error("Narration text must not be empty.");
  }

  if (!options.modelPath.trim()) {
    throw new Error("Piper model path must not be empty.");
  }

  if (!options.outputPath.trim()) {
    throw new Error("Output path must not be empty.");
  }

  if (!options.outputPath.toLowerCase().endsWith(".wav")) {
    throw new Error("Piper output path must end in .wav.");
  }

  if (
    options.configPath !== undefined &&
    !options.configPath.trim()
  ) {
    throw new Error("Piper config path must not be empty.");
  }

  if (
    options.executablePath !== undefined &&
    !options.executablePath.trim()
  ) {
    throw new Error("Piper executable path must not be empty.");
  }

  if (
    options.timeoutMs !== undefined &&
    (!Number.isInteger(options.timeoutMs) ||
      options.timeoutMs < 1_000 ||
      options.timeoutMs > MAX_TIMEOUT_MS)
  ) {
    throw new Error("Piper timeout must be between 1000 and 600000 ms.");
  }
}

function runPiper(
  executablePath: string,
  modelPath: string,
  configPath: string,
  outputPath: string,
  text: string,
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      executablePath,
      [
        "--model", modelPath,
        "--config", configPath,
        "--output_file", outputPath,
      ],
      {
        windowsHide: true,
        shell: false,
        stdio: ["pipe", "ignore", "pipe"],
      },
    );

    let stderr = "";
    let settled = false;

    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      if (error) reject(error);
      else resolve();
    };

    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`Piper timed out after ${timeoutMs} ms.`));
    }, timeoutMs);

    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-4000);
    });

    child.on("error", (error) => {
      finish(new Error(`Could not start Piper: ${error.message}`));
    });

    child.stdin.on("error", (error) => {
      finish(new Error(`Could not send narration to Piper: ${error.message}`));
    });

    child.on("close", (code) => {
      if (code === 0) {
        finish();
      } else {
        finish(
          new Error(
            `Piper exited with code ${code}.\n${stderr}`,
          ),
        );
      }
    });

    child.stdin.end(text, "utf8");
  });
}

async function verifyWav(outputPath: string): Promise<void> {
  const info = await stat(outputPath);

  if (!info.isFile() || info.size < 44) {
    throw new Error("Piper did not produce a valid WAV file.");
  }

  const file = await open(outputPath, "r");

  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await file.read(header, 0, 12, 0);

    if (
      bytesRead !== 12 ||
      header.toString("ascii", 0, 4) !== "RIFF" ||
      header.toString("ascii", 8, 12) !== "WAVE"
    ) {
      throw new Error("Piper output is not a valid WAV file.");
    }
  } finally {
    await file.close();
  }
}

export async function synthesizeWithPiper(
  options: PiperTtsOptions,
): Promise<PiperTtsResult> {
  validatePiperTtsOptions(options);

  const executablePath = path.resolve(
    options.executablePath ?? ".venv/Scripts/piper.exe",
  );
  const modelPath = path.resolve(options.modelPath);
  const configPath = path.resolve(
    options.configPath ?? `${options.modelPath}.json`,
  );
  const outputPath = path.resolve(options.outputPath);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  await access(executablePath);
  await access(modelPath);
  await access(configPath);

  await mkdir(path.dirname(outputPath), { recursive: true });
  await rm(outputPath, { force: true });

  try {
    await runPiper(
      executablePath,
      modelPath,
      configPath,
      outputPath,
      options.text,
      timeoutMs,
    );

    await verifyWav(outputPath);

    return {
      outputPath,
      format: "wav",
    };
  } catch (error) {
    await rm(outputPath, { force: true });

    throw error;
  }
}
