import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  validatePiperTtsOptions,
  type PiperTtsOptions,
} from "../src/tts/piper-tts.js";

const base: PiperTtsOptions = {
  text: "Welcome to PHIXSPARK.",
  modelPath: "models/voice.onnx",
  outputPath: "data/narration.wav",
};

describe("Piper TTS validation", () => {
  it("accepts valid options", () => {
    assert.doesNotThrow(() => validatePiperTtsOptions(base));
  });

  it("rejects empty narration", () => {
    assert.throws(
      () => validatePiperTtsOptions({ ...base, text: "   " }),
      /text must not be empty/,
    );
  });

  it("rejects an empty model path", () => {
    assert.throws(
      () => validatePiperTtsOptions({ ...base, modelPath: " " }),
      /model path must not be empty/,
    );
  });

  it("requires a WAV output path", () => {
    assert.throws(
      () => validatePiperTtsOptions({ ...base, outputPath: "audio.mp3" }),
      /must end in .wav/,
    );
  });

  it("rejects an empty config path", () => {
    assert.throws(
      () => validatePiperTtsOptions({ ...base, configPath: " " }),
      /config path must not be empty/,
    );
  });

  it("rejects an empty executable path", () => {
    assert.throws(
      () => validatePiperTtsOptions({ ...base, executablePath: " " }),
      /executable path must not be empty/,
    );
  });

  it("rejects a timeout below one second", () => {
    assert.throws(
      () => validatePiperTtsOptions({ ...base, timeoutMs: 500 }),
      /between 1000 and 600000/,
    );
  });

  it("rejects a timeout above ten minutes", () => {
    assert.throws(
      () => validatePiperTtsOptions({ ...base, timeoutMs: 700_000 }),
      /between 1000 and 600000/,
    );
  });
});
