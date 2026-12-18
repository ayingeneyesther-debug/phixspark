import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getOutputDimensions,
  renderStillVideo,
} from "../src/render/still-video-renderer.js";

describe("getOutputDimensions", () => {
  it("returns landscape dimensions for 16:9", () => {
    assert.deepEqual(getOutputDimensions("16:9"), {
      width: 1280,
      height: 720,
    });
  });

  it("returns portrait dimensions for 9:16", () => {
    assert.deepEqual(getOutputDimensions("9:16"), {
      width: 720,
      height: 1280,
    });
  });

  it("returns square dimensions for 1:1", () => {
    assert.deepEqual(getOutputDimensions("1:1"), {
      width: 1080,
      height: 1080,
    });
  });
});

describe("renderStillVideo validation", () => {
  const base = {
    scenes: [{ imagePath: "unused.png", durationSeconds: 5 }],
    outputPath: "output.mp4",
    aspectRatio: "16:9" as const,
  };

  it("rejects an empty scene list", async () => {
    await assert.rejects(
      renderStillVideo({ ...base, scenes: [] }),
      /Scene count/,
    );
  });

  it("rejects a scene with zero duration", async () => {
    await assert.rejects(
      renderStillVideo({
        ...base,
        scenes: [{ imagePath: "unused.png", durationSeconds: 0 }],
      }),
      /positive whole number/,
    );
  });

  it("rejects a total duration above five minutes", async () => {
    await assert.rejects(
      renderStillVideo({
        ...base,
        scenes: [
          { imagePath: "one.png", durationSeconds: 200 },
          { imagePath: "two.png", durationSeconds: 101 },
        ],
      }),
      /cannot exceed 300 seconds/,
    );
  });

  it("requires an MP4 output path", async () => {
    await assert.rejects(
      renderStillVideo({ ...base, outputPath: "output.avi" }),
      /must end in .mp4/,
    );
  });

  it("rejects an unsupported frame rate", async () => {
    await assert.rejects(
      renderStillVideo({ ...base, fps: 120 }),
      /between 1 and 60/,
    );
  });
});

describe("renderStillVideo audio validation", () => {
  const base = {
    scenes: [{ imagePath: "unused.png", durationSeconds: 5 }],
    outputPath: "output.mp4",
    aspectRatio: "16:9" as const,
  };

  it("rejects an empty audio path", async () => {
    await assert.rejects(
      renderStillVideo({ ...base, audioPath: "   " }),
      /Audio path must not be empty/,
    );
  });
});
