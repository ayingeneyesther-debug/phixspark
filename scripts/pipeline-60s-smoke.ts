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
    "Curiosity encourages us to explore the world around us.",
    "Every discovery opens the door to new possibilities.",
    "Learning gives our imagination the power to grow.",
    "Challenges teach us to think differently and creatively.",
    "With determination, difficult goals become achievable.",
    "Technology gives creative ideas new ways to come alive.",
    "Innovation begins when imagination meets practical action.",
    "Collaboration brings different perspectives together.",
    "Every small improvement moves us closer to excellence.",
    "Our creativity can inspire positive change in the world.",
    "And every extraordinary achievement begins with a spark.",
  ];

  const plan: VideoPlan = {
    title: "Ignite the Extraordinary",
    synopsis: "A one-minute journey through curiosity, learning, creativity and innovation.",
    language: LANGUAGES[0],
    aspectRatio: ASPECT_RATIOS[0],
    style: ANIMATION_STYLES[0],
    visualStyle: "Polished cinematic storytelling with warm lighting and smooth camera movement.",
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
    narrationOutputPath: path.resolve("data/pipeline-60s/narration.wav"),
    outputPath: path.resolve("data/pipeline-60s/final-video.mp4"),
    fps: 24,
    timeoutMs: 600000,
  });

  console.log("\n===== 60-SECOND PIPELINE RESULT =====");
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error("\n60-SECOND PIPELINE FAILED:");
  console.error(error);
  process.exitCode = 1;
});
