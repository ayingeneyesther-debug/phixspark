import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ANIMATION_STYLES, LANGUAGES, ASPECT_RATIOS } from "../src/domain/video-request.js";
import {
  validateVideoPipelineOptions,
  type VideoPipelineOptions,
} from "../src/pipeline/video-pipeline.js";

const validOptions: VideoPipelineOptions = {
  plan: {
    title: "A small beginning",
    synopsis: "A short story about a village welcoming a new day.",
    language: LANGUAGES[0],
    aspectRatio: ASPECT_RATIOS[0],
    style: ANIMATION_STYLES[0],
    visualStyle: "Warm cinematic 3D animation with natural lighting.",
    scenes: [
      { sceneNumber: 1, durationSeconds: 5, visualPrompt: "A wide landscape at sunrise.", narration: "The day begins." },
      { sceneNumber: 2, durationSeconds: 5, visualPrompt: "A village waking up.", narration: "The village comes alive." },
    ],
  },
  sceneImages: [
    { sceneNumber: 1, imagePath: "data/scene-01.png" },
    { sceneNumber: 2, imagePath: "data/scene-02.png" },
  ],
  modelPath: "models/voice.onnx",
  narrationOutputPath: "data/narration.wav",
  outputPath: "data/video.mp4",
};

describe("validateVideoPipelineOptions", () => {
  it("accepts a valid plan and one image per scene", () => {
    assert.doesNotThrow(() => validateVideoPipelineOptions(validOptions));
  });

  it("rejects a missing scene image", () => {
    assert.throws(
      () => validateVideoPipelineOptions({ ...validOptions, sceneImages: [validOptions.sceneImages[0]!] }),
      /Scene image count mismatch/,
    );
  });

  it("rejects duplicate image scene numbers", () => {
    assert.throws(
      () => validateVideoPipelineOptions({
        ...validOptions,
        sceneImages: [{ sceneNumber: 1, imagePath: "data/scene-01.png" }, { sceneNumber: 1, imagePath: "data/duplicate.png" }],
      }),
      /Duplicate scene image/,
    );
  });

  it("rejects an image assigned to an unknown scene", () => {
    assert.throws(
      () => validateVideoPipelineOptions({
        ...validOptions,
        sceneImages: [validOptions.sceneImages[0]!, { sceneNumber: 3, imagePath: "data/scene-03.png" }],
      }),
      /unknown scene 3/,
    );
  });

  it("rejects a blank image path", () => {
    assert.throws(
      () => validateVideoPipelineOptions({
        ...validOptions,
        sceneImages: [validOptions.sceneImages[0]!, { sceneNumber: 2, imagePath: " " }],
      }),
      /non-empty image path/,
    );
  });

  it("requires separate WAV and MP4 output paths", () => {
    assert.throws(
      () => validateVideoPipelineOptions({ ...validOptions, narrationOutputPath: "data/video.mp4" }),
      /different output paths/,
    );
  });

  it("rejects videos longer than five minutes before rendering", () => {
    const scenes = validOptions.plan.scenes.map((scene) => ({ ...scene, durationSeconds: 151 }));
    assert.throws(
      () => validateVideoPipelineOptions({ ...validOptions, plan: { ...validOptions.plan, scenes } }),
      /cannot exceed 300 seconds/,
    );
  });

  it("rejects invalid frame rates", () => {
    assert.throws(
      () => validateVideoPipelineOptions({ ...validOptions, fps: 61 }),
      /FPS must be a whole number/,
    );
  });

  it("rejects an invalid video plan", () => {
    assert.throws(
      () => validateVideoPipelineOptions({
        ...validOptions,
        plan: { ...validOptions.plan, title: "" },
      }),
      /Invalid video plan/,
    );
  });
});
