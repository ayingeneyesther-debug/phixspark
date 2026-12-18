import assert from "node:assert/strict";
import test from "node:test";
import {
  createOllamaClient,
  type OllamaClientOptions,
} from "../src/planner/ollama-client.js";

function createTestOptions(capture: (body: Record<string, unknown>) => void): OllamaClientOptions {
  return {
    baseUrl: "http://127.0.0.1:11434/",
    model: "qwen2.5:3b",
    timeoutMs: 5000,
    fetchImpl: async (input, init) => {
      assert.equal(String(input), "http://127.0.0.1:11434/api/chat");
      assert.equal(init?.method, "POST");

      assert.equal(typeof init?.body, "string");
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      capture(body);

      return new Response(
        JSON.stringify({ message: { content: "Test response" } }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        }
      );
    },
  };
}

test("Ollama client defaults to JSON response format", async () => {
  let capturedBody: Record<string, unknown> | undefined;

  const client = createOllamaClient(
    createTestOptions((body) => {
      capturedBody = body;
    })
  );

  const response = await client.chat([
    { role: "user", content: "Return JSON." },
  ]);

  assert.equal(response, "Test response");
  assert.equal(capturedBody?.format, "json");
});

test("Ollama client omits JSON format in plain-text mode", async () => {
  let capturedBody: Record<string, unknown> | undefined;

  const client = createOllamaClient(
    createTestOptions((body) => {
      capturedBody = body;
    })
  );

  const response = await client.chat(
    [{ role: "user", content: "Return plain text." }],
    undefined,
    "text"
  );

  assert.equal(response, "Test response");
  assert.equal(
    Object.prototype.hasOwnProperty.call(capturedBody, "format"),
    false
  );
});
