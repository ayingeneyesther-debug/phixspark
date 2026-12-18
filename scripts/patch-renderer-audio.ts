import { readFile, writeFile } from "node:fs/promises";

const file = "src/render/still-video-renderer.ts";
let source = await readFile(file, "utf8");

function replaceOnce(oldText: string, newText: string, label: string) {
  const count = source.split(oldText).length - 1;

  if (count !== 1) {
    throw new Error(
      `${label}: expected exactly one matching section, found ${count}. No further edits made.`,
    );
  }

  source = source.replace(oldText, newText);
  console.log(`[PATCHED] ${label}`);
}

replaceOnce(
`export interface StillVideoOptions {
  readonly scenes: readonly StillScene[];
  readonly outputPath: string;
  readonly aspectRatio: RenderAspectRatio;`,
`export interface StillVideoOptions {
  readonly scenes: readonly StillScene[];
  readonly outputPath: string;
  readonly audioPath?: string;
  readonly aspectRatio: RenderAspectRatio;`,
"Optional audio path",
);

replaceOnce(
`  if (!options.outputPath.toLowerCase().endsWith(".mp4")) {
    throw new Error("Output path must end in .mp4.");
  }

  if (`,
`  if (!options.outputPath.toLowerCase().endsWith(".mp4")) {
    throw new Error("Output path must end in .mp4.");
  }

  if (options.audioPath !== undefined && !options.audioPath.trim()) {
    throw new Error("Audio path must not be empty.");
  }

  if (`,
"Audio path validation",
);

replaceOnce(
`  for (const scene of options.scenes) {
    await access(path.resolve(scene.imagePath));
  }

  await mkdir(path.dirname(outputPath), { recursive: true });`,
`  for (const scene of options.scenes) {
    await access(path.resolve(scene.imagePath));
  }

  if (options.audioPath !== undefined) {
    await access(path.resolve(options.audioPath));
  }

  const totalDurationSeconds = options.scenes.reduce(
    (sum, scene) => sum + scene.durationSeconds,
    0,
  );

  await mkdir(path.dirname(outputPath), { recursive: true });`,
"Audio file check and total duration",
);

replaceOnce(
`    await runProcess(
      ffmpeg,
      [
        "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", concatPath,
        "-an",
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "23",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        outputPath,
      ],
      timeoutMs,
    );`,
`    const assemblyArgs = [
      "-y",
      "-f", "concat",
      "-safe", "0",
      "-i", concatPath,
    ];

    if (options.audioPath !== undefined) {
      assemblyArgs.push(
        "-i", path.resolve(options.audioPath),
        "-map", "0:v:0",
        "-map", "1:a:0",
      );
    }

    assemblyArgs.push(
      "-c:v", "libx264",
      "-preset", "veryfast",
      "-crf", "23",
      "-pix_fmt", "yuv420p",
    );

    if (options.audioPath !== undefined) {
      assemblyArgs.push(
        "-af", "apad",
        "-c:a", "aac",
        "-b:a", "192k",
      );
    } else {
      assemblyArgs.push("-an");
    }

    assemblyArgs.push(
      "-t", String(totalDurationSeconds),
      "-movflags", "+faststart",
      outputPath,
    );

    await runProcess(ffmpeg, assemblyArgs, timeoutMs);`,
"Audio-enabled MP4 assembly",
);

replaceOnce(
`        "-show_entries", "format=duration:stream=codec_name,width,height",`,
`        "-show_entries", "format=duration:stream=codec_type,codec_name,width,height",`,
"Audio stream inspection",
);

replaceOnce(
`      streams?: Array<{
        codec_name?: string;
        width?: number;
        height?: number;
      }>;`,
`      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
      }>;`,
"Stream metadata types",
);

replaceOnce(
`    const videoStream = metadata.streams?.find(
      (stream) => stream.codec_name !== undefined,
    );`,
`    const videoStream = metadata.streams?.find(
      (stream) => stream.codec_type === "video",
    );
    const audioStream = metadata.streams?.find(
      (stream) => stream.codec_type === "audio",
    );`,
"Separate video and audio stream detection",
);

replaceOnce(
`    return {
      outputPath,
      durationSeconds,
      width: videoStream.width ?? dimensions.width,
      height: videoStream.height ?? dimensions.height,
      codec: videoStream.codec_name ?? "unknown",
    };`,
`    if (options.audioPath !== undefined && !audioStream) {
      throw new Error("FFprobe could not verify the generated audio track.");
    }

    return {
      outputPath,
      durationSeconds,
      width: videoStream.width ?? dimensions.width,
      height: videoStream.height ?? dimensions.height,
      codec: videoStream.codec_name ?? "unknown",
      ...(audioStream?.codec_name
        ? { audioCodec: audioStream.codec_name }
        : {}),
    };`,
"Audio verification in render result",
);

replaceOnce(
`  readonly codec: string;
}`,
`  readonly codec: string;
  readonly audioCodec?: string;
}`,
"Optional audio codec result",
);

await writeFile(file, source, "utf8");
console.log("\\nAudio patch applied successfully.");
