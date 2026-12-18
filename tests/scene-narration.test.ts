import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  validateSceneNarrationOptions,
  type SceneNarrationOptions,
} from "../src/tts/scene-narration.js";

const validOptions: SceneNarrationOptions = {
  scenes: [
    { sceneNumber: 1, durationSeconds: 5, visualPrompt: "A wide landscape at sunrise.", narration: "The day begins." },
    { sceneNumber: 2, durationSeconds: 5, visualPrompt: "A village waking up.", narration: "The village comes alive." },
  ],
  modelPath: "models/voice.onnx",
  outputPath: "data/narration.wav",
};

describe("validateSceneNarrationOptions", () => {
  it("accepts a valid scene narration request", () => {
    assert.doesNotThrow(() => validateSceneNarrationOptions(validOptions));
  });

  it("rejects fewer than two scenes", () => {
    assert.throws(
      () => validateSceneNarrationOptions({ ...validOptions, scenes: [validOptions.scenes[0]!] }),
      /between 2 and 100 scenes/,
    );
  });

  it("rejects more than 100 scenes", () => {
    const scenes = Array.from({ length: 101 }, (_, index) => ({
      sceneNumber: index + 1,
      durationSeconds: 5,
      visualPrompt: "A sufficiently descriptive visual prompt.",
      narration: "A line of narration.",
    }));
    assert.throws(
      () => validateSceneNarrationOptions({ ...validOptions, scenes }),
      /between 2 and 100 scenes/,
    );
  });

  it("rejects a blank model path", () => {
    assert.throws(
      () => validateSceneNarrationOptions({ ...validOptions, modelPath: " " }),
      /model path must not be empty/,
    );
  });

  it("requires a WAV output path", () => {
    assert.throws(
      () => validateSceneNarrationOptions({ ...validOptions, outputPath: "data/narration.mp3" }),
      /\.wav path/,
    );
  });

  it("rejects duplicate scene numbers", () => {
    const scenes = [
      validOptions.scenes[0]!,
      { ...validOptions.scenes[1]!, sceneNumber: 1 },
    ];
    assert.throws(
      () => validateSceneNarrationOptions({ ...validOptions, scenes }),
      /Duplicate scene number/,
    );
  });

  it("rejects a non-positive scene duration", () => {
    const scenes = [
      validOptions.scenes[0]!,
      { ...validOptions.scenes[1]!, durationSeconds: 0 },
    ];
    assert.throws(
      () => validateSceneNarrationOptions({ ...validOptions, scenes }),
      /positive integer duration/,
    );
  });

  it("rejects timeouts outside the supported range", () => {
    assert.throws(
      () => validateSceneNarrationOptions({ ...validOptions, timeoutMs: 999 }),
      /between 1000 and 600000 ms/,
    );
  });
});
