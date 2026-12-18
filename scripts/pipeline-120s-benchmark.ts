import path from "node:path";
import { performance } from "node:perf_hooks";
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
    "New perspectives help us discover unexpected opportunities.",
    "Knowledge becomes powerful when we put it into practice.",
    "Creative thinking helps us solve meaningful problems.",
    "Every experiment teaches us something valuable.",
    "Progress comes from learning, improving and trying again.",
    "Great ideas become stronger when people work together.",
    "Technology can connect imagination with real-world solutions.",
    "Our decisions today can shape a brighter tomorrow.",
    "Innovation grows through curiosity and continuous learning.",
    "There is always another possibility waiting to be explored.",
    "The future belongs to those who dare to create.",
    "And every extraordinary achievement begins with imagination.",
  ];

  const plan: VideoPlan = {
    title: "Ignite the Extraordinary",
    synopsis: "A two-minute journey through curiosity, learning, creativity and innovation.",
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

  let peakRss = process.memoryUsage().rss;
  const monitor = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
  }, 250);

  const start = performance.now();

  try {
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
      narrationOutputPath: path.resolve("data/pipeline-120s/narration.wav"),
      outputPath: path.resolve("data/pipeline-120s/final-video.mp4"),
      fps: 24,
      timeoutMs: 600000,
    });

    const elapsedSeconds = (performance.now() - start) / 1000;
    peakRss = Math.max(peakRss, process.memoryUsage().rss);

    console.log("\n===== TWO-MINUTE PIPELINE RESULT =====");
    console.log(JSON.stringify(result, null, 2));

    console.log("\n===== PERFORMANCE REPORT =====");
    console.log(JSON.stringify({
      elapsedSeconds: Number(elapsedSeconds.toFixed(2)),
      peakNodeRssMB: Number((peakRss / 1024 / 1024).toFixed(2)),
      sceneCount: result.sceneCount,
      targetDurationSeconds: 120,
      actualVideoDurationSeconds: result.video.durationSeconds,
      narrationDurationSeconds: result.narration.durationSeconds,
      narratedScenes: result.narration.narratedSceneCount,
      silentScenes: result.narration.silentSceneCount,
      videoCodec: result.video.codec,
      audioCodec: result.video.audioCodec,
      resolution: `${result.video.width}x${result.video.height}`,
    }, null, 2));
  } finally {
    clearInterval(monitor);
  }
}

main().catch((error) => {
  console.error("\n120-SECOND BENCHMARK FAILED:");
  console.error(error);
  process.exitCode = 1;
});
