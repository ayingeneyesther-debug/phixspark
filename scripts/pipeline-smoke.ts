import path from "node:path";
import { createVideoPipeline, type VideoPlan } from "../src/index.js";
import {
  ANIMATION_STYLES,
  ASPECT_RATIOS,
  LANGUAGES,
} from "../src/domain/video-request.js";

async function main() {
  const plan: VideoPlan = {
    title: "The Power of Imagination",
    synopsis: "A short demonstration of how a single spark of imagination can inspire something extraordinary.",
    language: LANGUAGES[0],
    aspectRatio: ASPECT_RATIOS[0],
    style: ANIMATION_STYLES[0],
    visualStyle: "Polished cinematic storytelling with warm lighting and smooth visual transitions.",
    scenes: [
      {
        sceneNumber: 1,
        durationSeconds: 5,
        visualPrompt: "A glowing spark appears in a dark, imaginative environment.",
        narration: "Every great story begins with a spark.",
      },
      {
        sceneNumber: 2,
        durationSeconds: 5,
        visualPrompt: "The glowing spark expands into a beautiful imaginative world.",
        narration: "Let imagination turn that spark into something extraordinary.",
      },
    ],
  };

  const result = await createVideoPipeline({
    plan,
    sceneImages: [
      {
        sceneNumber: 1,
        imagePath: path.resolve("data/render-smoke/scene-01.png"),
      },
      {
        sceneNumber: 2,
        imagePath: path.resolve("data/render-smoke/scene-02.png"),
      },
    ],
    modelPath: path.resolve(
      "models/tts/piper/en_US-libritts-high/en_US-libritts-high.onnx"
    ),
    piperExecutablePath: path.resolve(".venv/Scripts/piper.exe"),
    narrationOutputPath: path.resolve("data/pipeline-smoke/narration.wav"),
    outputPath: path.resolve("data/pipeline-smoke/final-video.mp4"),
    fps: 24,
    timeoutMs: 600000,
  });

  console.log("\n===== PIPELINE RESULT =====");
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error("\nPIPELINE INTEGRATION FAILED:");
  console.error(error);
  process.exitCode = 1;
});
