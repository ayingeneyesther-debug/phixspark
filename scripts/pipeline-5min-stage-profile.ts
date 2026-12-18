import path from "node:path";
import { mkdir } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { createSceneNarration } from "../src/tts/scene-narration.js";
import { renderStillVideo } from "../src/render/still-video-renderer.js";
import type { VideoPlan } from "../src/planner/video-planner.js";
import {
  ANIMATION_STYLES,
  ASPECT_RATIOS,
  LANGUAGES,
} from "../src/domain/video-request.js";

const TARGET_DURATION_SECONDS = 300;
const SCENE_DURATION_SECONDS = 5;
const SCENE_COUNT = TARGET_DURATION_SECONDS / SCENE_DURATION_SECONDS;

const narrationSamples = [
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

async function main() {
  const outputDirectory = path.resolve("data/pipeline-5min-profile");
  await mkdir(outputDirectory, { recursive: true });

  const scenes = Array.from({ length: SCENE_COUNT }, (_, index) => {
    const sample = narrationSamples[index % narrationSamples.length]!;
    const narration = sample;

    return {
      sceneNumber: index + 1,
      durationSeconds: SCENE_DURATION_SECONDS,
      visualPrompt:
        `Cinematic storytelling benchmark scene ${index + 1}, ` +
        "visually expressive and beautifully illuminated.",
      narration,
    };
  });

  const plan: VideoPlan = {
    title: "PHIXSPARK Five-Minute Performance Profile",
    synopsis: "A five-minute profiling test for narration and video assembly.",
    language: LANGUAGES[0],
    aspectRatio: ASPECT_RATIOS[0],
    style: ANIMATION_STYLES[0],
    visualStyle:
      "Polished cinematic storytelling with warm lighting and smooth camera movement.",
    scenes,
  };

  const expectedDuration = plan.scenes.reduce(
    (sum, scene) => sum + scene.durationSeconds,
    0,
  );

  if (
    plan.scenes.length !== SCENE_COUNT ||
    expectedDuration !== TARGET_DURATION_SECONDS
  ) {
    throw new Error("Five-minute benchmark plan validation failed.");
  }

  let peakRss = process.memoryUsage().rss;
  const monitor = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
  }, 100);

  const totalStart = performance.now();

  try {
    console.log("\n===== FIVE-MINUTE BENCHMARK =====");
    console.log(`Scenes: ${plan.scenes.length}`);
    console.log(`Target duration: ${expectedDuration} seconds`);

    console.log("\n===== PROFILING PIPER =====");
    const ttsStart = performance.now();

    const narration = await createSceneNarration({
      scenes: plan.scenes,
      modelPath: path.resolve(
        "models/tts/piper/en_US-libritts-high/en_US-libritts-high.onnx",
      ),
      piperExecutablePath: path.resolve(".venv/Scripts/piper.exe"),
      outputPath: path.join(outputDirectory, "narration.wav"),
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
            : "data/render-smoke/scene-02.png",
        ),
        durationSeconds: scene.durationSeconds,
      })),
      outputPath: path.join(outputDirectory, "final-video.mp4"),
      audioPath: narration.outputPath,
      aspectRatio: plan.aspectRatio,
      fps: 24,
      timeoutMs: 600000,
    });

    const renderSeconds = (performance.now() - renderStart) / 1000;
    const totalSeconds = (performance.now() - totalStart) / 1000;

    peakRss = Math.max(peakRss, process.memoryUsage().rss);

    const report = {
      targetDurationSeconds: TARGET_DURATION_SECONDS,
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
      outputPath: video.outputPath,
    };

    console.log("\n===== FIVE-MINUTE PERFORMANCE REPORT =====");
    console.log(JSON.stringify(report, null, 2));
  } finally {
    clearInterval(monitor);
  }
}

main().catch((error) => {
  console.error("\nFIVE-MINUTE PROFILING FAILED:");
  console.error(error);
  process.exitCode = 1;
});