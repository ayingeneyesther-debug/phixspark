import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatDuration } from "../src/domain/duration.js";
import { parseVideoRequest } from "../src/domain/video-request.js";
import { EngineError } from "../src/util/errors.js";

const limits = { minSeconds: 30, maxSeconds: 300 };
const prompt = "A young explorer discovers a glowing ancient city hidden in the mountains.";

function problems(input: unknown, lim = limits): readonly string[] {
  try {
    parseVideoRequest(input, lim);
  } catch (error) {
    assert.ok(error instanceof EngineError);
    assert.equal(error.code, "REQUEST_INVALID");
    return error.details;
  }
  assert.fail("expected the request to be rejected");
}

describe("parseVideoRequest", () => {
  it("accepts a valid request and applies defaults", () => {
    const request = parseVideoRequest({ prompt, durationSeconds: 120 }, limits);
    assert.equal(request.language, "en");
    assert.equal(request.aspectRatio, "16:9");
    assert.equal(request.style, undefined);
    assert.equal(request.durationSeconds, 120);
  });

  it("accepts the exact boundaries (0:30 and 5:00)", () => {
    assert.equal(parseVideoRequest({ prompt, durationSeconds: 30 }, limits).durationSeconds, 30);
    assert.equal(parseVideoRequest({ prompt, durationSeconds: 300 }, limits).durationSeconds, 300);
  });

  it("rejects durations outside the configured range", () => {
    assert.match(problems({ prompt, durationSeconds: 29 }).join(), /between 0:30 to 5:00/);
    assert.match(problems({ prompt, durationSeconds: 301 }).join(), /between 0:30 to 5:00/);
  });

  it("honours custom limits (for example enabling 30-second videos)", () => {
    assert.equal(parseVideoRequest({ prompt, durationSeconds: 30 }, { minSeconds: 30, maxSeconds: 300 }).durationSeconds, 30);
  });

  it("rejects fractional, missing and non-numeric durations", () => {
    assert.match(problems({ prompt, durationSeconds: 90.5 }).join(), /whole number/);
    assert.match(problems({ prompt }).join(), /durationSeconds is required/);
    assert.match(problems({ prompt, durationSeconds: "120" }).join(), /must be a number/);
  });

  it("enforces prompt length and trims whitespace", () => {
    assert.ok(problems({ prompt: "too short", durationSeconds: 30 }).some((p) => p.startsWith("prompt")));
    assert.ok(problems({ prompt: "x".repeat(5001), durationSeconds: 30 }).some((p) => p.startsWith("prompt")));
    assert.equal(parseVideoRequest({ prompt: `  ${prompt}  `, durationSeconds: 30 }, limits).prompt, prompt);
  });

  it("accepts the PHIXSPARK languages, ratios and styles, and rejects others", () => {
    const ok = parseVideoRequest(
      { prompt, durationSeconds: 30, language: "rw", aspectRatio: "9:16", style: "african_animation" },
      limits,
    );
    assert.equal(ok.language, "rw");
    assert.ok(problems({ prompt, durationSeconds: 30, language: "de" }).some((p) => p.startsWith("language")));
    assert.ok(problems({ prompt, durationSeconds: 30, aspectRatio: "4:3" }).some((p) => p.startsWith("aspectRatio")));
    assert.ok(problems({ prompt, durationSeconds: 30, style: "photoreal" }).some((p) => p.startsWith("style")));
  });

  it("accepts optional story text and title", () => {
    const request = parseVideoRequest({ prompt, durationSeconds: 30, storyText: "Chapter one...", title: "The Hidden City" }, limits);
    assert.equal(request.title, "The Hidden City");
    assert.equal(request.storyText, "Chapter one...");
  });

  it("rejects input that is not an object", () => {
    assert.ok(problems(null).length > 0);
    assert.ok(problems("a string").length > 0);
  });
});

describe("formatDuration", () => {
  it("formats seconds as m:ss", () => {
    assert.equal(formatDuration(300), "5:00");
    assert.equal(formatDuration(75), "1:15");
    assert.equal(formatDuration(0), "0:00");
    assert.equal(formatDuration(59.6), "1:00");
  });
});
