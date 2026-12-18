import { access } from "node:fs/promises";
import path from "node:path";
import type { VideoPlan } from "../planner/video-planner.js";
import { videoPlanSchema } from "../planner/plan-schema.js";
import {
  renderStillVideo,
  type RenderedVideo,
  type RenderAspectRatio,
} from "../render/still-video-renderer.js";
import {
  createSceneNarration,
  type SceneNarrationResult,
} from "../tts/scene-narration.js";

export interface SceneImage {
  readonly sceneNumber: number;
  readonly imagePath: string;
}

export interface VideoPipelineOptions {
  readonly plan: VideoPlan;
  readonly sceneImages: readonly SceneImage[];
  readonly modelPath: string;
  readonly narrationOutputPath: string;
  readonly outputPath: string;
  readonly configPath?: string;
  readonly piperExecutablePath?: string;
  readonly ffmpegPath?: string;
  readonly ffprobePath?: string;
  readonly fps?: number;
  readonly timeoutMs?: number;
}

export interface VideoPipelineResult {
  readonly outputPath: string;
  readonly narrationPath: string;
  readonly sceneCount: number;
  readonly totalDurationSeconds: number;
  readonly narration: SceneNarrationResult;
  readonly video: RenderedVideo;
}

const MAX_DURATION_SECONDS = 300;
const MAX_TIMEOUT_MS = 600_000;

function normalizedPath(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function validateVideoPipelineOptions(options: VideoPipelineOptions): void {
  const parsedPlan = videoPlanSchema.safeParse(options.plan);
  if (!parsedPlan.success) {
    throw new Error(`Invalid video plan: ${parsedPlan.error.issues.map((issue) => issue.message).join("; ")}`);
  }

  if (!Array.isArray(options.sceneImages)) {
    throw new Error("Scene images must be an array.");
  }
  if (options.sceneImages.length !== options.plan.scenes.length) {
    throw new Error(
      `Scene image count mismatch: expected ${options.plan.scenes.length}, received ${options.sceneImages.length}.`,
    );
  }
  if (!options.modelPath.trim()) throw new Error("Piper model path must not be empty.");
  // Check path collision before extension validation so identical paths get
  // the more useful collision error, regardless of their file extension.
  if (
    options.narrationOutputPath.trim() &&
    options.outputPath.trim() &&
    normalizedPath(options.narrationOutputPath) === normalizedPath(options.outputPath)
  ) {
    throw new Error("Narration WAV and video MP4 must use different output paths.");
  }
  if (!options.narrationOutputPath.trim() || !options.narrationOutputPath.toLowerCase().endsWith(".wav")) {
    throw new Error("Narration output path must be a non-empty .wav path.");
  }
  if (!options.outputPath.trim() || !options.outputPath.toLowerCase().endsWith(".mp4")) {
    throw new Error("Video output path must be a non-empty .mp4 path.");
  }
  if (options.configPath !== undefined && !options.configPath.trim()) {
    throw new Error("Piper config path must not be empty.");
  }
  if (options.piperExecutablePath !== undefined && !options.piperExecutablePath.trim()) {
    throw new Error("Piper executable path must not be empty.");
  }
  if (options.ffmpegPath !== undefined && !options.ffmpegPath.trim()) {
    throw new Error("FFmpeg path must not be empty.");
  }
  if (options.ffprobePath !== undefined && !options.ffprobePath.trim()) {
    throw new Error("FFprobe path must not be empty.");
  }
  if (options.fps !== undefined && (!Number.isInteger(options.fps) || options.fps < 1 || options.fps > 60)) {
    throw new Error("FPS must be a whole number between 1 and 60.");
  }
  if (options.timeoutMs !== undefined && (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 1_000 || options.timeoutMs > MAX_TIMEOUT_MS)) {
    throw new Error("Pipeline timeout must be between 1000 and 600000 ms.");
  }

  const sceneNumbers = new Set<number>();
  for (const image of options.sceneImages) {
    if (!Number.isInteger(image.sceneNumber) || image.sceneNumber < 1) {
      throw new Error("Every scene image must have a positive integer scene number.");
    }
    if (sceneNumbers.has(image.sceneNumber)) {
      throw new Error(`Duplicate scene image for scene ${image.sceneNumber}.`);
    }
    sceneNumbers.add(image.sceneNumber);
    if (typeof image.imagePath !== "string" || !image.imagePath.trim()) {
      throw new Error(`Scene ${image.sceneNumber} must have a non-empty image path.`);
    }
    const imagePath = normalizedPath(image.imagePath);
    if (
      imagePath === normalizedPath(options.narrationOutputPath) ||
      imagePath === normalizedPath(options.outputPath)
    ) {
      throw new Error(`Scene ${image.sceneNumber} image path must not match an output path.`);
    }
  }

  const expectedNumbers = options.plan.scenes.map((scene) => scene.sceneNumber);
  // Report unexpected image assignments before missing expected images.
  for (const sceneNumber of sceneNumbers) {
    if (!expectedNumbers.includes(sceneNumber)) {
      throw new Error(`Image supplied for unknown scene ${sceneNumber}.`);
    }
  }
  for (const sceneNumber of expectedNumbers) {
    if (!sceneNumbers.has(sceneNumber)) {
      throw new Error(`Missing image for scene ${sceneNumber}.`);
    }
  }

  const totalDuration = options.plan.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0);
  if (totalDuration > MAX_DURATION_SECONDS) {
    throw new Error(`Total video duration cannot exceed ${MAX_DURATION_SECONDS} seconds.`);
  }
}

export async function createVideoPipeline(
  options: VideoPipelineOptions,
): Promise<VideoPipelineResult> {
  validateVideoPipelineOptions(options);

  // Complete preflight before expensive TTS work begins.
  await access(path.resolve(options.modelPath));
  const imagesByScene = new Map(options.sceneImages.map((image) => [image.sceneNumber, image.imagePath]));
  for (const scene of options.plan.scenes) {
    await access(path.resolve(imagesByScene.get(scene.sceneNumber)!));
  }

  const narration = await createSceneNarration({
    scenes: options.plan.scenes,
    modelPath: options.modelPath,
    outputPath: options.narrationOutputPath,
    ...(options.configPath ? { configPath: options.configPath } : {}),
    ...(options.piperExecutablePath ? { piperExecutablePath: options.piperExecutablePath } : {}),
    ...(options.ffmpegPath ? { ffmpegPath: options.ffmpegPath } : {}),
    ...(options.ffprobePath ? { ffprobePath: options.ffprobePath } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });

  const scenes = options.plan.scenes.map((scene) => ({
    imagePath: imagesByScene.get(scene.sceneNumber)!,
    durationSeconds: scene.durationSeconds,
  }));

  const video = await renderStillVideo({
    scenes,
    outputPath: options.outputPath,
    audioPath: narration.outputPath,
    aspectRatio: options.plan.aspectRatio as RenderAspectRatio,
    ...(options.ffmpegPath ? { ffmpegPath: options.ffmpegPath } : {}),
    ...(options.ffprobePath ? { ffprobePath: options.ffprobePath } : {}),
    ...(options.fps !== undefined ? { fps: options.fps } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });

  return {
    outputPath: video.outputPath,
    narrationPath: narration.outputPath,
    sceneCount: options.plan.scenes.length,
    totalDurationSeconds: options.plan.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0),
    narration,
    video,
  };
}
