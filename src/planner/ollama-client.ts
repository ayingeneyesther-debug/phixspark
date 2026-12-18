import { EngineError } from "../util/errors.js";

export interface OllamaChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface OllamaClient {
  chat(messages: readonly OllamaChatMessage[], signal?: AbortSignal, responseFormat?: "json" | "text"): Promise<string>;
}

export interface OllamaClientOptions {
  readonly baseUrl: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly fetchImpl?: typeof fetch;
}

interface OllamaChatResponse {
  readonly message?: { readonly content?: unknown };
  readonly error?: unknown;
}

/** Small HTTP adapter for Ollama's /api/chat endpoint. */
export function createOllamaClient(options: OllamaClientOptions): OllamaClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    async chat(messages, externalSignal, responseFormat = "json") {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(new Error("Ollama request timed out")), options.timeoutMs);
      const abortFromCaller = () => controller.abort(externalSignal?.reason);
      externalSignal?.addEventListener("abort", abortFromCaller, { once: true });
      if (externalSignal?.aborted) abortFromCaller();
      try {
        const response = await fetchImpl(`${options.baseUrl.replace(/\/+$/, "")}/api/chat`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model: options.model,
            messages,
            stream: false,
            format: responseFormat === "json" ? "json" : undefined,
            options: { temperature: 0.2 },
          }),
          signal: controller.signal,
        });
        const body = (await response.json().catch(() => ({}))) as OllamaChatResponse;
        if (!response.ok) {
          throw new EngineError("OLLAMA_REQUEST_FAILED", `Ollama returned HTTP ${response.status}${typeof body.error === "string" ? `: ${body.error}` : ""}`);
        }
        if (typeof body.message?.content !== "string" || body.message.content.trim() === "") {
          throw new EngineError("OLLAMA_REQUEST_FAILED", "Ollama returned an empty or invalid chat response.");
        }
        return body.message.content;
      } catch (error) {
        if (error instanceof EngineError) throw error;
        const reason = error instanceof Error ? error.message : String(error);
        throw new EngineError("OLLAMA_REQUEST_FAILED", `Could not complete the Ollama request: ${reason}`);
      } finally {
        clearTimeout(timeout);
        externalSignal?.removeEventListener("abort", abortFromCaller);
      }
    },
  };
}
