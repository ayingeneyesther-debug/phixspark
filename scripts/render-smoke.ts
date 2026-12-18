import { renderStillVideo } from "../src/render/still-video-renderer.js";

const result = await renderStillVideo({
  scenes: [
    { imagePath: "data/render-smoke/scene-01.png", durationSeconds: 3 },
    { imagePath: "data/render-smoke/scene-02.png", durationSeconds: 4 },
  ],
  audioPath: "data/render-smoke/narration-test.wav",
  outputPath: "data/render-smoke/two-scene-with-audio.mp4",
  aspectRatio: "16:9",
  fps: 24,
});

console.log("\n===== AUDIO RENDER RESULT =====");
console.log(JSON.stringify(result, null, 2));
