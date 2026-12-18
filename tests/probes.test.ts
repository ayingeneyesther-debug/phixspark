import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasEncoder, meetsMinimumNode, ollamaHasModel, parseOllamaModelNames, parseToolVersion, runCommand } from "../src/env-check/probes.js";

const ENCODERS = [
  " V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (codec h264)",
  " V....D libx264rgb           libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 RGB (codec h264)",
  " A....D aac                  AAC (Advanced Audio Coding)",
].join("\n");

describe("meetsMinimumNode", () => {
  it("compares versions numerically", () => {
    assert.equal(meetsMinimumNode("v22.1.0", "20.12.0"), true);
    assert.equal(meetsMinimumNode("20.12.0", "20.12.0"), true);
    assert.equal(meetsMinimumNode("v20.11.9", "20.12.0"), false);
    assert.equal(meetsMinimumNode("v18.19.0", "20.12.0"), false);
    assert.equal(meetsMinimumNode("v100.0.0", "20.12.0"), true);
  });
});

describe("parseToolVersion", () => {
  it("reads ffmpeg and ffprobe banners", () => {
    assert.equal(parseToolVersion("ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023"), "6.1.1-3ubuntu5");
    assert.equal(parseToolVersion("ffprobe version 7.0.2-essentials_build-www.gyan.dev Copyright"), "7.0.2-essentials_build-www.gyan.dev");
  });
  it("returns undefined for unrelated output", () => {
    assert.equal(parseToolVersion("command not found"), undefined);
  });
});

describe("hasEncoder", () => {
  it("matches whole encoder names only", () => {
    assert.equal(hasEncoder(ENCODERS, "libx264"), true);
    assert.equal(hasEncoder(ENCODERS, "aac"), true);
    assert.equal(hasEncoder(ENCODERS, "libx265"), false);
    assert.equal(hasEncoder(" V....D libx264rgb  x", "libx264"), false);
  });
});

describe("Ollama helpers", () => {
  it("parses /api/tags responses", () => {
    assert.deepEqual(parseOllamaModelNames({ models: [{ name: "a:1b" }, { name: "b:latest", size: 5 }] }), ["a:1b", "b:latest"]);
    assert.equal(parseOllamaModelNames({ nope: true }), undefined);
    assert.equal(parseOllamaModelNames(null), undefined);
  });
  it("matches model names with and without :latest", () => {
    assert.equal(ollamaHasModel(["a:1b", "b:latest"], "a:1b"), true);
    assert.equal(ollamaHasModel(["a:1b", "b:latest"], "b"), true);
    assert.equal(ollamaHasModel(["a:1b"], "a"), false);
    assert.equal(ollamaHasModel(["a:1b"], "a:3b"), false);
  });
});

describe("runCommand", () => {
  it("captures output of a real process", async () => {
    const run = await runCommand(process.execPath, ["-e", "console.log('hello')"]);
    assert.equal(run.ok, true);
    assert.match(run.stdout, /hello/);
  });
  it("reports a missing program instead of throwing", async () => {
    const run = await runCommand("definitely-not-a-real-program-xyz", ["-version"]);
    assert.equal(run.ok, false);
    assert.ok(run.error);
  });
  it("reports a non-zero exit code", async () => {
    const run = await runCommand(process.execPath, ["-e", "process.exit(3)"]);
    assert.equal(run.ok, false);
    assert.match(run.error ?? "", /exit code 3/);
  });
  it("kills a command that exceeds the timeout", async () => {
    const run = await runCommand(process.execPath, ["-e", "setTimeout(()=>{}, 10000)"], 300);
    assert.equal(run.ok, false);
    assert.match(run.error ?? "", /timed out/);
  });
});
