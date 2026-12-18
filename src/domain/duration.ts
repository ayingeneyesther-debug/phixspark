/** The engine never promises more than five minutes, regardless of configuration. */
export const HARD_MAX_VIDEO_SECONDS = 300;
export const DEFAULT_MIN_VIDEO_SECONDS = 30;

export interface DurationLimits {
  readonly minSeconds: number;
  readonly maxSeconds: number;
}

/** 300 -> "5:00", 75 -> "1:15". */
export function formatDuration(totalSeconds: number): string {
  const rounded = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}
