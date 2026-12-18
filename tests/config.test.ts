import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { EngineError } from "../src/util/errors.js";
import { parseConfig, redactConfig } from "../src/config/load.js";

const CWD = path.resolve("/tmp/engine-test");

describe("parseConfig", () => {
  it("applies safe defaults when nothing is set", () => {
    const config = parseConfig({}, CWD);
    assert.equal(config.logLevel, "info");
    assert.equal(config.ollama.baseUrl, "http://127.0.0.1:11434");
    assert.equal(config.ollama.model, undefined);
    assert.equal(config.ollama.timeoutMs, 300_000);
    assert.equal(config.ffmpeg.ffmpegPath, "ffmpeg");
    assert.equal(config.ffmpeg.ffprobePath, "ffprobe");
    assert.deepEqual(config.limits, { minSeconds: 30, maxSeconds: 300 });
    assert.equal(config.provider.name, "mock");
  });

  it("treats empty values (KEY=) as not set", () => {
    const config = parseConfig({ OLLAMA_MODEL: "", MAX_VIDEO_SECONDS: "", SUPABASE_URL: "  " }, CWD);
    assert.equal(config.ollama.model, undefined);
    assert.equal(config.limits.maxSeconds, 300);
    assert.equal(config.supabase.url, undefined);
  });

  it("reads overrides and converts numbers", () => {
    const config = parseConfig(
      { MIN_VIDEO_SECONDS: "30", MAX_VIDEO_SECONDS: "120", OLLAMA_MODEL: "my-model:tag", LOG_LEVEL: "debug" },
      CWD,
    );
    assert.deepEqual(config.limits, { minSeconds: 30, maxSeconds: 120 });
    assert.equal(config.ollama.model, "my-model:tag");
    assert.equal(config.logLevel, "debug");
  });

  it("strips trailing slashes from the Ollama URL", () => {
    assert.equal(parseConfig({ OLLAMA_BASE_URL: "http://localhost:11434///" }, CWD).ollama.baseUrl, "http://localhost:11434");
  });

  it("resolves a relative DATA_DIR against the working directory", () => {
    assert.equal(parseConfig({ DATA_DIR: "./out" }, CWD).dataDir, path.resolve(CWD, "out"));
  });

  it("never allows more than five minutes", () => {
    assert.throws(() => parseConfig({ MAX_VIDEO_SECONDS: "301" }, CWD), (error: unknown) => {
      assert.ok(error instanceof EngineError);
      assert.equal(error.code, "CONFIG_INVALID");
      assert.match(error.message, /cannot exceed 300/);
      return true;
    });
  });

  it("rejects a minimum above the maximum", () => {
    assert.throws(() => parseConfig({ MIN_VIDEO_SECONDS: "200", MAX_VIDEO_SECONDS: "100" }, CWD), /cannot be greater than/);
  });

  it("rejects non-numeric durations", () => {
    assert.throws(() => parseConfig({ MAX_VIDEO_SECONDS: "five" }, CWD), EngineError);
  });

  it("rejects an invalid Ollama URL", () => {
    assert.throws(() => parseConfig({ OLLAMA_BASE_URL: "not a url" }, CWD), /OLLAMA_BASE_URL/);
    assert.throws(() => parseConfig({ OLLAMA_BASE_URL: "ftp://host" }, CWD), /http:\/\/ or https:\/\//);
  });

  it("only accepts the mock provider until a real one is approved", () => {
    assert.throws(() => parseConfig({ VIDEO_PROVIDER: "some-real-provider" }, CWD), /verified and approved/);
  });

  it("reports every problem at once", () => {
    try {
      parseConfig({ LOG_LEVEL: "loud", MAX_VIDEO_SECONDS: "999" }, CWD);
      assert.fail("expected an error");
    } catch (error) {
      assert.ok(error instanceof EngineError);
      assert.equal(error.details.length, 2);
    }
  });
});

describe("redactConfig", () => {
  it("never reveals the Supabase service key", () => {
    const secret = "super-secret-service-key";
    const config = parseConfig({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: secret }, CWD);
    const printed = JSON.stringify(redactConfig(config));
    assert.ok(!printed.includes(secret));
    assert.match(printed, /\[redacted\]/);
  });

  it("says when no key is set", () => {
    assert.match(JSON.stringify(redactConfig(parseConfig({}, CWD))), /\(not set\)/);
  });
});
