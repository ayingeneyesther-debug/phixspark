import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { parseConfig } from "../src/config/load.js";
import { formatReport, runDoctor, summarize, type DoctorDeps } from "../src/env-check/doctor.js";

const ENCODERS = " V....D libx264  x\n A....D aac  y\n";

function deps(overrides: Partial<DoctorDeps> = {}): DoctorDeps {
  return {
    nodeVersion: "v22.1.0",
    runCommand: async (_command, args) =>
      args.includes("-encoders")
        ? { ok: true, stdout: ENCODERS, stderr: "" }
        : { ok: true, stdout: "ffmpeg version 6.1.1 Copyright", stderr: "" },
    fetchOllamaTags: async () => ({ ok: true, models: ["planner:8b"] }),
    checkWritableDir: async () => ({ ok: true }),
    ...overrides,
  };
}

const config = (env: Record<string, string> = {}) => parseConfig({ OLLAMA_MODEL: "planner:8b", ...env }, path.resolve("/tmp/engine-test"));
const byId = (results: Awaited<ReturnType<typeof runDoctor>>, id: string) => results.find((r) => r.id === id)!;

describe("runDoctor", () => {
  it("passes everything on a healthy machine", async () => {
    const results = await runDoctor(config(), deps());
    assert.deepEqual(summarize(results), { pass: results.length, warn: 0, fail: 0, ok: true });
  });

  it("labels the mock provider as test output", async () => {
    const results = await runDoctor(config(), deps());
    assert.match(byId(results, "config").detail, /TEST output only/);
  });

  it("fails when ffmpeg is missing and explains how to install it", async () => {
    const results = await runDoctor(
      config(),
      deps({ runCommand: async () => ({ ok: false, stdout: "", stderr: "", error: "spawn ffmpeg ENOENT" }) }),
    );
    assert.equal(byId(results, "ffmpeg").status, "fail");
    assert.equal(byId(results, "ffprobe").status, "fail");
    assert.match(byId(results, "ffmpeg").hint ?? "", /winget/);
    assert.equal(summarize(results).ok, false);
  });

  it("warns (not fails) when required encoders are missing", async () => {
    const results = await runDoctor(
      config(),
      deps({
        runCommand: async (_c, args) =>
          args.includes("-encoders")
            ? { ok: true, stdout: " A....D aac  y\n", stderr: "" }
            : { ok: true, stdout: "ffmpeg version 6.1.1", stderr: "" },
      }),
    );
    assert.equal(byId(results, "encoders").status, "warn");
    assert.match(byId(results, "encoders").detail, /libx264/);
  });

  it("fails on an old Node.js", async () => {
    const results = await runDoctor(config(), deps({ nodeVersion: "v18.0.0" }));
    assert.equal(byId(results, "node").status, "fail");
  });

  it("fails when the data folder is not writable", async () => {
    const results = await runDoctor(config(), deps({ checkWritableDir: async () => ({ ok: false, error: "EACCES" }) }));
    assert.equal(byId(results, "data-dir").status, "fail");
  });

  it("only warns when Ollama is unreachable (needed from Phase 2)", async () => {
    const results = await runDoctor(config(), deps({ fetchOllamaTags: async () => ({ ok: false, error: "ECONNREFUSED" }) }));
    assert.equal(byId(results, "ollama").status, "warn");
    assert.equal(summarize(results).ok, true);
  });

  it("warns when OLLAMA_MODEL is unset and lists installed models", async () => {
    const results = await runDoctor(parseConfig({}, "/tmp/engine-test"), deps());
    assert.equal(byId(results, "ollama").status, "warn");
    assert.match(byId(results, "ollama").detail, /planner:8b/);
  });

  it("warns when the configured model is not installed", async () => {
    const results = await runDoctor(config({ OLLAMA_MODEL: "other:1b" }), deps());
    assert.equal(byId(results, "ollama").status, "warn");
    assert.match(byId(results, "ollama").hint ?? "", /ollama pull other:1b/);
  });
});

describe("formatReport", () => {
  it("prints status markers, hints for problems, and a summary", async () => {
    const results = await runDoctor(config(), deps({ fetchOllamaTags: async () => ({ ok: false, error: "down" }) }));
    const report = formatReport(results);
    assert.match(report, /\[PASS\] Node\.js/);
    assert.match(report, /\[WARN\] Ollama/);
    assert.match(report, /-> Install and start Ollama/);
    assert.match(report, /0 failed/);
  });
});
