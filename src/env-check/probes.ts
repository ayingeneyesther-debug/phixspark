import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

// ---------------------------------------------------------------------------
// Pure parsers (unit-tested; no I/O)
// ---------------------------------------------------------------------------

/** True when `version` ("v22.1.0" or "22.1.0") is at least `minimum` ("20.12.0"). */
export function meetsMinimumNode(version: string, minimum: string): boolean {
  const parse = (value: string): number[] =>
    value
      .replace(/^v/i, "")
      .split(".")
      .map((part) => Number.parseInt(part, 10))
      .map((n) => (Number.isFinite(n) ? n : 0));
  const have = parse(version);
  const need = parse(minimum);
  for (let i = 0; i < 3; i += 1) {
    const a = have[i] ?? 0;
    const b = need[i] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

/** Extracts "6.1.1" from "ffmpeg version 6.1.1 Copyright ..." (also works for ffprobe). */
export function parseToolVersion(output: string): string | undefined {
  const match = /^(?:ffmpeg|ffprobe) version (\S+)/im.exec(output);
  return match?.[1];
}

/** Checks `ffmpeg -encoders` output for an encoder name such as "libx264" or "aac". */
export function hasEncoder(encodersOutput: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\s*[VAS][.A-Z]{5}\\s+${escaped}(\\s|$)`, "m").test(encodersOutput);
}

const ollamaTagsSchema = z.object({ models: z.array(z.object({ name: z.string() })) });

/** Reads installed model names from Ollama's GET /api/tags response. */
export function parseOllamaModelNames(body: unknown): string[] | undefined {
  const parsed = ollamaTagsSchema.safeParse(body);
  return parsed.success ? parsed.data.models.map((model) => model.name) : undefined;
}

/** "name" matches "name:latest"; "name:tag" must match exactly. */
export function ollamaHasModel(installed: readonly string[], wanted: string): boolean {
  if (installed.includes(wanted)) return true;
  return !wanted.includes(":") && installed.includes(`${wanted}:latest`);
}

// ---------------------------------------------------------------------------
// I/O probes (thin wrappers; injected into the doctor so they can be faked in tests)
// ---------------------------------------------------------------------------

export interface CommandResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  /** Present when the command could not be started (for example, not installed) or timed out. */
  readonly error?: string;
}

const MAX_CAPTURE_CHARS = 2_000_000;

export function runCommand(command: string, args: readonly string[], timeoutMs = 15_000): Promise<CommandResult> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result: CommandResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const child = spawn(command, [...args], { windowsHide: true, shell: false });
    const timer = setTimeout(() => {
      child.kill();
      finish({ ok: false, stdout, stderr, error: `timed out after ${timeoutMs} ms` });
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_CAPTURE_CHARS) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_CAPTURE_CHARS) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => finish({ ok: false, stdout, stderr, error: error.message }));
    child.on("close", (code) =>
      finish(code === 0 ? { ok: true, stdout, stderr } : { ok: false, stdout, stderr, error: `exit code ${code}` }),
    );
  });
}

export type OllamaTagsResult =
  | { readonly ok: true; readonly models: string[] }
  | { readonly ok: false; readonly error: string };

export async function fetchOllamaTags(baseUrl: string, timeoutMs = 5_000): Promise<OllamaTagsResult> {
  try {
    const response = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
    const models = parseOllamaModelNames(await response.json());
    return models === undefined ? { ok: false, error: "unexpected response format" } : { ok: true, models };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

/** Creates the directory if needed and proves we can write inside it. */
export async function checkWritableDir(dir: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const probeFile = path.join(dir, `.write-test-${process.pid}`);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(probeFile, "ok");
    await rm(probeFile, { force: true });
    return { ok: true };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
}
