import { z } from "zod";
import { DEFAULT_MIN_VIDEO_SECONDS, HARD_MAX_VIDEO_SECONDS } from "../domain/duration.js";

/** Providers the engine knows how to talk to. A real provider is added only after approval. */
export const SUPPORTED_PROVIDERS = ["mock"] as const;
export type ProviderName = (typeof SUPPORTED_PROVIDERS)[number];

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

/** Treats "KEY=" (empty) in a .env file as "not set", so defaults apply. */
const fromEnv = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(emptyToUndefined, schema);

const httpUrl = () =>
  z
    .string()
    .trim()
    .url("must be a valid URL")
    .refine((value) => /^https?:\/\//i.test(value), "must start with http:// or https://");

export const envSchema = z
  .object({
    LOG_LEVEL: fromEnv(z.enum(LOG_LEVELS).default("info")),
    DATA_DIR: fromEnv(z.string().trim().min(1).default("./data")),

    OLLAMA_BASE_URL: fromEnv(
      httpUrl()
        .default("http://127.0.0.1:11434")
        .transform((value) => value.replace(/\/+$/, "")),
    ),
    OLLAMA_MODEL: fromEnv(z.string().trim().min(1).optional()),
    OLLAMA_TIMEOUT_MS: fromEnv(z.coerce.number().int().min(1000).max(3_600_000).default(300_000)),

    FFMPEG_PATH: fromEnv(z.string().trim().min(1).default("ffmpeg")),
    FFPROBE_PATH: fromEnv(z.string().trim().min(1).default("ffprobe")),

    MIN_VIDEO_SECONDS: fromEnv(z.coerce.number().int().min(1).default(DEFAULT_MIN_VIDEO_SECONDS)),
    MAX_VIDEO_SECONDS: fromEnv(
      z.coerce
        .number()
        .int()
        .max(HARD_MAX_VIDEO_SECONDS, `cannot exceed ${HARD_MAX_VIDEO_SECONDS} (5 minutes)`)
        .default(HARD_MAX_VIDEO_SECONDS),
    ),

    VIDEO_PROVIDER: fromEnv(
      z
        .enum(SUPPORTED_PROVIDERS, {
          errorMap: () => ({
            message: `must be one of: ${SUPPORTED_PROVIDERS.join(", ")}. Real providers are added only after their docs, pricing and clip limits are verified and approved.`,
          }),
        })
        .default("mock"),
    ),

    SUPABASE_URL: fromEnv(httpUrl().optional()),
    SUPABASE_SERVICE_ROLE_KEY: fromEnv(z.string().trim().min(1).optional()),
  })
  .superRefine((env, ctx) => {
    if (env.MIN_VIDEO_SECONDS > env.MAX_VIDEO_SECONDS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["MIN_VIDEO_SECONDS"],
        message: `(${env.MIN_VIDEO_SECONDS}) cannot be greater than MAX_VIDEO_SECONDS (${env.MAX_VIDEO_SECONDS})`,
      });
    }
  });

export type ParsedEnv = z.infer<typeof envSchema>;
