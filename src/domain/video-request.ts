import { z } from "zod";
import { EngineError, formatZodIssues } from "../util/errors.js";
import { formatDuration, type DurationLimits } from "./duration.js";

/** Languages offered by the PHIXSPARK Illustrations page: English, French, Kinyarwanda, Swahili. */
export const LANGUAGES = ["en", "fr", "rw", "sw"] as const;
export const ASPECT_RATIOS = ["16:9", "9:16", "1:1"] as const;
/** Animation styles offered by the PHIXSPARK Illustrations page. */
export const ANIMATION_STYLES = [
  "african_animation",
  "3d_animation",
  "2d_cartoon",
  "anime",
  "watercolor",
  "classic_storybook",
  "cinematic_fantasy",
  "comic_animation",
] as const;

export type Language = (typeof LANGUAGES)[number];
export type AspectRatio = (typeof ASPECT_RATIOS)[number];
export type AnimationStyle = (typeof ANIMATION_STYLES)[number];

export const PROMPT_MIN_CHARS = 20;
export const PROMPT_MAX_CHARS = 5000;
export const STORY_TEXT_MAX_CHARS = 50_000;

const baseRequestSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  /** The user's idea or story description (what the Illustrations page calls "Story Description"). */
  prompt: z.string().trim().min(PROMPT_MIN_CHARS).max(PROMPT_MAX_CHARS),
  /** Optional full story text, for example an existing PHIXSPARK story. */
  storyText: z.string().trim().min(1).max(STORY_TEXT_MAX_CHARS).optional(),
  durationSeconds: z.number().int(),
  language: z.enum(LANGUAGES).default("en"),
  aspectRatio: z.enum(ASPECT_RATIOS).default("16:9"),
  style: z.enum(ANIMATION_STYLES).optional(),
});

export type VideoRequest = z.infer<typeof baseRequestSchema>;

/** Builds the request schema with the configured duration limits. */
export function createVideoRequestSchema(limits: DurationLimits) {
  const range = `${formatDuration(limits.minSeconds)} to ${formatDuration(limits.maxSeconds)}`;
  return baseRequestSchema.extend({
    durationSeconds: z
      .number({
        required_error: `durationSeconds is required (${range})`,
        invalid_type_error: "durationSeconds must be a number of seconds",
      })
      .int("durationSeconds must be a whole number of seconds")
      .min(limits.minSeconds, `Duration must be between ${range}`)
      .max(limits.maxSeconds, `Duration must be between ${range}`),
  });
}

/** Validates untrusted input. Throws EngineError("REQUEST_INVALID") with one line per problem. */
export function parseVideoRequest(input: unknown, limits: DurationLimits): VideoRequest {
  const result = createVideoRequestSchema(limits).safeParse(input);
  if (!result.success) {
    const details = formatZodIssues(result.error);
    throw new EngineError("REQUEST_INVALID", `Invalid video request: ${details.join("; ")}`, details);
  }
  return result.data;
}
