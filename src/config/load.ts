import { existsSync } from "node:fs";
import path from "node:path";
import { EngineError, formatZodIssues } from "../util/errors.js";
import type { LogLevel } from "../util/logger.js";
import type { DurationLimits } from "../domain/duration.js";
import { envSchema, type ProviderName } from "./schema.js";

export interface EngineConfig {
  readonly logLevel: LogLevel;
  /** Absolute path. */
  readonly dataDir: string;
  readonly ollama: {
    readonly baseUrl: string;
    readonly model: string | undefined;
    readonly timeoutMs: number;
  };
  readonly ffmpeg: {
    readonly ffmpegPath: string;
    readonly ffprobePath: string;
  };
  readonly limits: DurationLimits;
  readonly provider: { readonly name: ProviderName };
  /** Reserved for Phase 8. Nothing reads these yet. */
  readonly supabase: {
    readonly url: string | undefined;
    readonly serviceRoleKey: string | undefined;
  };
}

type EnvSource = Record<string, string | undefined>;

/** Pure: validates an environment object. Throws EngineError("CONFIG_INVALID") with one line per problem. */
export function parseConfig(env: EnvSource, cwd: string = process.cwd()): EngineConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const details = formatZodIssues(result.error);
    throw new EngineError(
      "CONFIG_INVALID",
      `Invalid configuration. Fix these settings in your .env file:\n${details.map((line) => ` - ${line}`).join("\n")}`,
      details,
    );
  }
  const e = result.data;
  return {
    logLevel: e.LOG_LEVEL,
    dataDir: path.resolve(cwd, e.DATA_DIR),
    ollama: { baseUrl: e.OLLAMA_BASE_URL, model: e.OLLAMA_MODEL, timeoutMs: e.OLLAMA_TIMEOUT_MS },
    ffmpeg: { ffmpegPath: e.FFMPEG_PATH, ffprobePath: e.FFPROBE_PATH },
    limits: { minSeconds: e.MIN_VIDEO_SECONDS, maxSeconds: e.MAX_VIDEO_SECONDS },
    provider: { name: e.VIDEO_PROVIDER },
    supabase: { url: e.SUPABASE_URL, serviceRoleKey: e.SUPABASE_SERVICE_ROLE_KEY },
  };
}

export interface LoadConfigOptions {
  /** Defaults to ".env" in `cwd`. Ignored when `env` is supplied. */
  readonly envFile?: string;
  /** Supply an environment explicitly (used by tests). Skips reading any .env file. */
  readonly env?: EnvSource;
  readonly cwd?: string;
}

/** Loads ".env" (if present) into process.env, then validates. Existing real environment variables win. */
export function loadConfig(options: LoadConfigOptions = {}): EngineConfig {
  const cwd = options.cwd ?? process.cwd();
  if (options.env !== undefined) return parseConfig(options.env, cwd);

  const envFile = path.resolve(cwd, options.envFile ?? ".env");
  if (existsSync(envFile)) {
    try {
      process.loadEnvFile(envFile);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new EngineError("CONFIG_INVALID", `Could not read ${envFile}: ${reason}`);
    }
  }
  return parseConfig(process.env, cwd);
}

/** A copy of the config that is safe to print or log: credentials are masked. */
export function redactConfig(config: EngineConfig): Record<string, unknown> {
  return {
    ...config,
    supabase: {
      url: config.supabase.url,
      serviceRoleKey: config.supabase.serviceRoleKey === undefined ? "(not set)" : "[redacted]",
    },
  };
}
