import type { EngineConfig } from "../config/load.js";
import { formatDuration } from "../domain/duration.js";
import {
  checkWritableDir,
  fetchOllamaTags,
  hasEncoder,
  meetsMinimumNode,
  ollamaHasModel,
  parseToolVersion,
  runCommand,
  type CommandResult,
  type OllamaTagsResult,
} from "./probes.js";

export const MINIMUM_NODE_VERSION = "20.12.0";

export type CheckStatus = "pass" | "warn" | "fail";

export interface CheckResult {
  readonly id: string;
  readonly title: string;
  readonly status: CheckStatus;
  readonly detail: string;
  readonly hint?: string;
}

export interface DoctorDeps {
  readonly nodeVersion: string;
  readonly runCommand: (command: string, args: readonly string[]) => Promise<CommandResult>;
  readonly fetchOllamaTags: (baseUrl: string) => Promise<OllamaTagsResult>;
  readonly checkWritableDir: (dir: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}

export const defaultDoctorDeps: DoctorDeps = {
  nodeVersion: process.version,
  runCommand: (command, args) => runCommand(command, args),
  fetchOllamaTags: (baseUrl) => fetchOllamaTags(baseUrl),
  checkWritableDir,
};

const FFMPEG_HINT =
  "Install FFmpeg and open a NEW terminal. On Windows one option is: winget install Gyan.FFmpeg " +
  "(confirm the package id with: winget search ffmpeg). Or set FFMPEG_PATH / FFPROBE_PATH in .env to the full .exe paths.";

function result(
  id: string,
  title: string,
  status: CheckStatus,
  detail: string,
  hint?: string,
): CheckResult {
  return hint === undefined ? { id, title, status, detail } : { id, title, status, detail, hint };
}

async function checkTool(
  deps: DoctorDeps,
  id: "ffmpeg" | "ffprobe",
  command: string,
): Promise<CheckResult> {
  const run = await deps.runCommand(command, ["-version"]);
  const version = parseToolVersion(run.stdout);
  if (run.ok && version !== undefined) {
    return result(id, id, "pass", `${command} version ${version}`);
  }
  return result(id, id, "fail", `Could not run "${command}" (${run.error ?? "unrecognised output"}).`, FFMPEG_HINT);
}

export async function runDoctor(config: EngineConfig, deps: DoctorDeps = defaultDoctorDeps): Promise<CheckResult[]> {
  const results: CheckResult[] = [];

  // Node.js
  results.push(
    meetsMinimumNode(deps.nodeVersion, MINIMUM_NODE_VERSION)
      ? result("node", "Node.js", "pass", `${deps.nodeVersion} (needs >= ${MINIMUM_NODE_VERSION})`)
      : result(
          "node",
          "Node.js",
          "fail",
          `${deps.nodeVersion} is too old (needs >= ${MINIMUM_NODE_VERSION}).`,
          "Install the current LTS release from https://nodejs.org",
        ),
  );

  // Configuration (already validated by loadConfig; reported so the active limits are visible)
  results.push(
    result(
      "config",
      "Configuration",
      "pass",
      `duration ${formatDuration(config.limits.minSeconds)}-${formatDuration(config.limits.maxSeconds)}, provider "${config.provider.name}"` +
        (config.provider.name === "mock" ? " (TEST output only - not real AI video)" : ""),
    ),
  );

  // Data directory
  const dir = await deps.checkWritableDir(config.dataDir);
  results.push(
    dir.ok
      ? result("data-dir", "Data folder", "pass", `${config.dataDir} is writable`)
      : result("data-dir", "Data folder", "fail", `Cannot write to ${config.dataDir}: ${dir.error}`, "Set DATA_DIR in .env to a folder you can write to."),
  );

  // FFmpeg and FFprobe
  results.push(await checkTool(deps, "ffmpeg", config.ffmpeg.ffmpegPath));
  results.push(await checkTool(deps, "ffprobe", config.ffmpeg.ffprobePath));

  // Encoders needed for the final MP4 (Phase 5)
  const encoders = await deps.runCommand(config.ffmpeg.ffmpegPath, ["-hide_banner", "-encoders"]);
  if (encoders.ok) {
    const missing = ["libx264", "aac"].filter((name) => !hasEncoder(encoders.stdout, name));
    results.push(
      missing.length === 0
        ? result("encoders", "FFmpeg encoders", "pass", "libx264 (H.264 video) and aac (audio) are available")
        : result(
            "encoders",
            "FFmpeg encoders",
            "warn",
            `Missing encoder(s): ${missing.join(", ")}. Needed to export a widely playable MP4 in Phase 5.`,
            "Use a full FFmpeg build (for example the 'essentials' or 'full' Windows builds).",
          ),
    );
  } else {
    results.push(result("encoders", "FFmpeg encoders", "warn", "Skipped because ffmpeg could not be run."));
  }

  // Ollama (planning only; needed from Phase 2, so problems are warnings for now)
  const tags = await deps.fetchOllamaTags(config.ollama.baseUrl);
  if (!tags.ok) {
    results.push(
      result(
        "ollama",
        "Ollama",
        "warn",
        `Cannot reach Ollama at ${config.ollama.baseUrl} (${tags.error}). Needed from Phase 2 for script planning.`,
        "Install and start Ollama (https://ollama.com/download), or set OLLAMA_BASE_URL in .env.",
      ),
    );
  } else if (config.ollama.model === undefined) {
    results.push(
      result(
        "ollama",
        "Ollama",
        "warn",
        `Reachable. OLLAMA_MODEL is not set. Installed models: ${tags.models.join(", ") || "(none)"}.`,
        "Set OLLAMA_MODEL in .env to one of the installed models (a larger model plans scenes more reliably than a very small one).",
      ),
    );
  } else if (!ollamaHasModel(tags.models, config.ollama.model)) {
    results.push(
      result(
        "ollama",
        "Ollama",
        "warn",
        `Reachable, but model "${config.ollama.model}" is not installed. Installed: ${tags.models.join(", ") || "(none)"}.`,
        `Run: ollama pull ${config.ollama.model}`,
      ),
    );
  } else {
    results.push(result("ollama", "Ollama", "pass", `Reachable, model "${config.ollama.model}" is installed`));
  }

  return results;
}

export function summarize(results: readonly CheckResult[]): { pass: number; warn: number; fail: number; ok: boolean } {
  const count = (status: CheckStatus): number => results.filter((r) => r.status === status).length;
  const fail = count("fail");
  return { pass: count("pass"), warn: count("warn"), fail, ok: fail === 0 };
}

const MARKERS: Record<CheckStatus, string> = { pass: "[PASS]", warn: "[WARN]", fail: "[FAIL]" };

export function formatReport(results: readonly CheckResult[]): string {
  const lines: string[] = ["PHIXSPARK Video Engine - environment check", ""];
  for (const r of results) {
    lines.push(`${MARKERS[r.status]} ${r.title}: ${r.detail}`);
    if (r.hint !== undefined && r.status !== "pass") lines.push(`       -> ${r.hint}`);
  }
  const s = summarize(results);
  lines.push("", `${s.pass} passed, ${s.warn} warning(s), ${s.fail} failed.`);
  lines.push(s.ok ? "Ready for Phase 1." : "Fix the [FAIL] items above, then run: npm run doctor");
  return lines.join("\n");
}
