import path from "node:path";
import { createVideoPipeline, type VideoPlan } from "../src/index.js";
import {
  ANIMATION_STYLES,
  ASPECT_RATIOS,
  LANGUAGES,
} from "../src/domain/video-request.js";

async function main() {
  const narration = [
    "Every extraordinary journey begins with a simple idea.",
    "An idea grows when curiosity gives it room to explore.",
    "Every challenge becomes another opportunity to learn.",
    "Creativity transforms possibilities into meaningful experiences.",
    "With patience and courage, imagination becomes innovation.",
    "And every new creation inspires another extraordinary beginning.",
  ];

  const plan: VideoPlan = {
    title: "Ignite the Extraordinary",
    synopsis: "A short journey exploring imagination, curiosity, creativity and innovation.",
    language: LANGUAGES[0],
    aspectRatio: ASPECT_RATIOS[0],
    style: ANIMATION_STYLES[0],
    visualStyle: "Polished cinematic storytelling, warm lighting and smooth camera movement.",
    scenes: narration.map((text, index) => ({
      sceneNumber: index + 1,
      durationSeconds: 5,
      visualPrompt: `Cinematic imaginative storytelling scene ${index + 1}, visually expressive and beautifully illuminated.`,
      narration: text,
    })),
  };

  const result = await createVideoPipeline({
    plan,
    sceneImages: narration.map((_, index) => ({
      sceneNumber: index + 1,
      imagePath: path.resolve(
        index % 2 === 0
          ? "data/render-smoke/scene-01.png"
          : "data/render-smoke/scene-02.png"
      ),
    })),
    modelPath: path.resolve(
      "models/tts/piper/en_US-libritts-high/en_US-libritts-high.onnx"
    ),
    piperExecutablePath: path.resolve(".venv/Scripts/piper.exe"),
    narrationOutputPath: path.resolve("data/pipeline-30s/narration.wav"),
    outputPath: path.resolve("data/pipeline-30s/final-video.mp4"),
    fps: 24,
    timeoutMs: 600000,
  });

  console.log("\n===== 30-SECOND PIPELINE RESULT =====");
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error("\n30-SECOND PIPELINE FAILED:");
  console.error(error);
  process.exitCode = 1;
});
