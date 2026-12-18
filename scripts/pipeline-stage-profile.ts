import path from "node:path";
import { performance } from "node:perf_hooks";
import { createSceneNarration } from "../src/tts/scene-narration.js";
import { renderStillVideo } from "../src/render/still-video-renderer.js";
import type { VideoPlan } from "../src/planner/video-planner.js";
import {
  ANIMATION_STYLES,
  ASPECT_RATIOS,
  LANGUAGES,
} from "../src/domain/video-request.js";

async function main() {
  const narrationTexts = [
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
    title: "PHIXSPARK Performance Profile",
    synopsis: "A two-minute profiling test for narration and video assembly.",
    language: LANGUAGES[0],
    aspectRatio: ASPECT_RATIOS[0],
    style: ANIMATION_STYLES[0],
    visualStyle: "Polished cinematic storytelling with warm lighting and smooth camera movement.",
    scenes: narrationTexts.map((text, index) => ({
      sceneNumber: index + 1,
      durationSeconds: 5,
      visualPrompt: `Cinematic storytelling scene ${index + 1}, visually expressive and beautifully illuminated.`,
      narration: text,
    })),
  };

  let peakRss = process.memoryUsage().rss;
  const monitor = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
  }, 100);

  const totalStart = performance.now();

  try {
    console.log("\n===== PROFILING PIPER =====");
    const ttsStart = performance.now();

    const narration = await createSceneNarration({
      scenes: plan.scenes,
      modelPath: path.resolve(
        "models/tts/piper/en_US-libritts-high/en_US-libritts-high.onnx"
      ),
      piperExecutablePath: path.resolve(".venv/Scripts/piper.exe"),
      outputPath: path.resolve("data/pipeline-stage-profile/narration.wav"),
      timeoutMs: 600000,
    });

    const ttsSeconds = (performance.now() - ttsStart) / 1000;
    console.log(`Piper completed in ${ttsSeconds.toFixed(2)} seconds.`);

    console.log("\n===== PROFILING FFMPEG =====");
    const renderStart = performance.now();

    const video = await renderStillVideo({
      scenes: plan.scenes.map((scene, index) => ({
        imagePath: path.resolve(
          index % 2 === 0
            ? "data/render-smoke/scene-01.png"
            : "data/render-smoke/scene-02.png"
        ),
        durationSeconds: scene.durationSeconds,
      })),
      outputPath: path.resolve("data/pipeline-stage-profile/final-video.mp4"),
      audioPath: narration.outputPath,
      aspectRatio: plan.aspectRatio,
      fps: 24,
      timeoutMs: 600000,
    });

    const renderSeconds = (performance.now() - renderStart) / 1000;
    const totalSeconds = (performance.now() - totalStart) / 1000;

    peakRss = Math.max(peakRss, process.memoryUsage().rss);

    console.log("\n===== STAGE PERFORMANCE REPORT =====");
    console.log(JSON.stringify({
      piperSeconds: Number(ttsSeconds.toFixed(2)),
      ffmpegSeconds: Number(renderSeconds.toFixed(2)),
      totalSeconds: Number(totalSeconds.toFixed(2)),
      peakNodeRssMB: Number((peakRss / 1024 / 1024).toFixed(2)),
      sceneCount: plan.scenes.length,
      narrationSeconds: narration.durationSeconds,
      videoSeconds: video.durationSeconds,
      videoCodec: video.codec,
      audioCodec: video.audioCodec,
      resolution: `${video.width}x${video.height}`,
    }, null, 2));
  } finally {
    clearInterval(monitor);
  }
}

main().catch((error) => {
  console.error("\nSTAGE PROFILING FAILED:");
  console.error(error);
  process.exitCode = 1;
});
