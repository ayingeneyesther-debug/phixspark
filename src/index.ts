export * from "./config/index.js";
export * from "./domain/index.js";
export { EngineError, formatZodIssues, type EngineErrorCode } from "./util/errors.js";
export { createLogger, redactMeta, type Logger, type LogLevel, type LogMeta, type LogSink } from "./util/logger.js";
export { runDoctor, summarize, formatReport, type CheckResult, type CheckStatus } from "./env-check/doctor.js";

export { createVideoPlan, type VideoPlan, type VideoScene, type PlannerOptions } from "./planner/video-planner.js";
export { createOllamaClient, type OllamaClient, type OllamaChatMessage } from "./planner/ollama-client.js";

export { synthesizeWithPiper, validatePiperTtsOptions, type PiperTtsOptions, type PiperTtsResult } from "./tts/piper-tts.js";

export { createSceneNarration, validateSceneNarrationOptions, type SceneNarrationOptions, type SceneNarrationResult } from "./tts/scene-narration.js";

export { createVideoPipeline, validateVideoPipelineOptions, type SceneImage, type VideoPipelineOptions, type VideoPipelineResult } from "./pipeline/video-pipeline.js";
