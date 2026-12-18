import type { ZodError } from "zod";

/** Stable machine-readable error codes. Later phases add more codes here. */
export type EngineErrorCode = "CONFIG_INVALID" | "REQUEST_INVALID" | "OLLAMA_REQUEST_FAILED" | "PLAN_INVALID";

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  readonly details: readonly string[];

  constructor(code: EngineErrorCode, message: string, details: readonly string[] = []) {
    super(message);
    this.name = "EngineError";
    this.code = code;
    this.details = details;
  }

  toJSON(): { code: EngineErrorCode; message: string; details: readonly string[] } {
    return { code: this.code, message: this.message, details: this.details };
  }
}

/** Turns zod issues into short human-readable lines such as "MAX_VIDEO_SECONDS: must be ...". */
export function formatZodIssues(error: ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.join(".");
    return path.length > 0 ? `${path}: ${issue.message}` : issue.message;
  });
}
