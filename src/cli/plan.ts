import { loadConfig } from "../config/load.js";
import { parseVideoRequest } from "../domain/video-request.js";
import { createOllamaClient } from "../planner/ollama-client.js";
import { createVideoPlan } from "../planner/video-planner.batched.js";

async function main(): Promise<void> {
  const config = loadConfig();

  if (!config.ollama.model) {
    throw new Error("OLLAMA_MODEL is not set. Add your installed model name (for example qwen2.5:3b) to .env.");
  }

  const durationValue = process.env.VIDEO_DURATION_SECONDS;
  const durationSeconds = durationValue === undefined ? 30 : Number(durationValue);

  if (!Number.isInteger(durationSeconds)) {
    throw new Error("VIDEO_DURATION_SECONDS must be a whole number.");
  }

  const request = parseVideoRequest({
    title: "The Light Beyond the Hills",
    prompt: "A young explorer discovers a hidden valley where glowing flowers guide a lost village home.",
    durationSeconds,
    language: "en",
    aspectRatio: "16:9",
    style: "cinematic_fantasy",
  }, config.limits);

  const client = createOllamaClient({
    baseUrl: config.ollama.baseUrl,
    model: config.ollama.model,
    timeoutMs: config.ollama.timeoutMs,
  });

  console.log(`Planning ${request.durationSeconds}s video with ${config.ollama.model}...`);

  const plan = await createVideoPlan(request, { client, repairAttempts: 2 });

  console.log(JSON.stringify(plan, null, 2));

  const total = plan.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0);

  console.log(`\nValidated: ${plan.scenes.length} scenes, ${total}/${request.durationSeconds} seconds.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
