import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createLogger, redactMeta, type LogLevel } from "../src/util/logger.js";

function capture(minLevel: LogLevel) {
  const lines: Array<{ level: LogLevel; line: string }> = [];
  const logger = createLogger(minLevel, (level, line) => lines.push({ level, line }));
  return { logger, lines };
}

describe("logger", () => {
  it("filters messages below the minimum level", () => {
    const { logger, lines } = capture("warn");
    logger.debug("d");
    logger.info("i");
    logger.warn("w");
    logger.error("e");
    assert.deepEqual(lines.map((l) => l.level), ["warn", "error"]);
  });

  it("includes metadata and child context", () => {
    const { logger, lines } = capture("info");
    logger.child({ jobId: "job-1" }).info("started", { scene: 2 });
    assert.match(lines[0]!.line, /started \{"jobId":"job-1","scene":2\}/);
  });

  it("redacts credential-like metadata", () => {
    const { logger, lines } = capture("info");
    logger.info("calling provider", { apiKey: "abc123", serviceRoleKey: "xyz", note: "visible" });
    assert.ok(!lines[0]!.line.includes("abc123"));
    assert.ok(!lines[0]!.line.includes("xyz"));
    assert.match(lines[0]!.line, /visible/);
    assert.deepEqual(redactMeta({ token: "t", other: 1 }), { token: "[redacted]", other: 1 });
  });

  it("survives metadata that cannot be serialised", () => {
    const { logger, lines } = capture("info");
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    logger.info("odd", circular);
    assert.match(lines[0]!.line, /unserializable/);
  });
});
