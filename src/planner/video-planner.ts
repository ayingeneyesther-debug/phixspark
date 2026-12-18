import { EngineError, formatZodIssues } from "../util/errors.js";
import type { VideoRequest } from "../domain/video-request.js";
import { ANIMATION_STYLES } from "../domain/video-request.js";
import type { OllamaClient } from "./ollama-client.js";
import { videoPlanSchema, type VideoPlan, type VideoScene } from "./plan-schema.js";

export type { VideoPlan, VideoScene } from "./plan-schema.js";

export interface PlannerOptions {
  readonly client: OllamaClient;
  readonly repairAttempts?: number;
  readonly signal?: AbortSignal;
}

const LANGUAGE_NAMES: Record<VideoRequest["language"], string> = {
  en: "English",
  fr: "French",
  rw: "Kinyarwanda",
  sw: "Kiswahili",
};

function extractJson(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced?.[1] ?? trimmed;
}

export function distributeSceneDurations(totalSeconds: number, sceneCount: number): number[] {
  if (!Number.isInteger(totalSeconds) || totalSeconds <= 0) {
    throw new EngineError("PLAN_INVALID", "Total duration must be a positive whole number.");
  }

  if (!Number.isInteger(sceneCount) || sceneCount < 1) {
    throw new EngineError("PLAN_INVALID", "Scene count must be a positive whole number.");
  }

  if (sceneCount > totalSeconds) {
    throw new EngineError("PLAN_INVALID", "There cannot be more scenes than available whole seconds.");
  }

  const baseDuration = Math.floor(totalSeconds / sceneCount);
  const remainder = totalSeconds % sceneCount;

  return Array.from(
    { length: sceneCount },
    (_, index) => baseDuration + (index < remainder ? 1 : 0)
  );
}

export function getTargetSceneCount(totalSeconds: number): number {
  if (!Number.isInteger(totalSeconds) || totalSeconds <= 0) {
    throw new EngineError("PLAN_INVALID", "Total duration must be a positive whole number.");
  }

  return Math.ceil(totalSeconds / 10);
}

function countWords(text: string): number {
  return text.trim() === "" ? 0 : text.trim().split(/\s+/).length;
}

export function getNarrationWordLimit(durationSeconds: number): number {
  if (!Number.isInteger(durationSeconds) || durationSeconds <= 0) {
    throw new EngineError("PLAN_INVALID", "Scene duration must be a positive whole number.");
  }

  return Math.ceil((durationSeconds * 150) / 60);
}

function validatePlanStructure(value: unknown, request: VideoRequest): VideoPlan {
  const parsed = videoPlanSchema.safeParse(value);

  if (!parsed.success) {
    const details = formatZodIssues(parsed.error);
    throw new EngineError(
      "PLAN_INVALID",
      `Ollama produced an invalid video plan: ${details.join("; ")}`,
      details
    );
  }

  const plan = parsed.data;

  if (!plan.scenes.every((scene, index) => scene.sceneNumber === index + 1)) {
    throw new EngineError("PLAN_INVALID", "Scene numbers must be consecutive and start at 1.");
  }

  const expectedSceneCount = getTargetSceneCount(request.durationSeconds);

  if (plan.scenes.length !== expectedSceneCount) {
    throw new EngineError(
      "PLAN_INVALID",
      `Expected ${expectedSceneCount} scenes for ${request.durationSeconds} seconds, but Ollama returned ${plan.scenes.length}.`
    );
  }

  if (plan.language !== request.language) {
    throw new EngineError("PLAN_INVALID", `Plan language must match the requested language (${request.language}).`);
  }

  if (plan.aspectRatio !== request.aspectRatio) {
    throw new EngineError("PLAN_INVALID", `Plan aspect ratio must match the requested aspect ratio (${request.aspectRatio}).`);
  }

  const expectedStyle = request.style ?? "classic_storybook";

  if (plan.style !== expectedStyle) {
    throw new EngineError("PLAN_INVALID", `Plan animation style must match the requested style (${expectedStyle}).`);
  }

  const durations = distributeSceneDurations(request.durationSeconds, plan.scenes.length);

  return {
    ...plan,
    scenes: plan.scenes.map((scene, index) => ({
      ...scene,
      durationSeconds: durations[index]!,
    })),
  };
}

function systemPrompt(): string {
  return [
    "You are the PHIXSPARK Video Planner. Return only valid JSON, with no Markdown.",
    "Create a coherent, production-ready plan for a short animated video.",
    "Do not claim to create images or video. You only write the plan, scene prompts and narration.",
    "Use this exact JSON shape: {\"title\":string,\"synopsis\":string,\"language\":\"en|fr|rw|sw\",\"aspectRatio\":\"16:9|9:16|1:1\",\"style\":string,\"visualStyle\":string,\"scenes\":[{\"sceneNumber\":number,\"durationSeconds\":number,\"visualPrompt\":string,\"narration\":string,\"transition\":string}]}",
    "Scene numbers must start at 1 and increase by 1.",
    "Create exactly the number of scenes requested by PHIXSPARK.",
    "Scene durations are temporary placeholders. PHIXSPARK calculates final durations.",
    "Keep narration proportional to each scene duration and allow natural pauses.",
    "The final scene must resolve the main story problem.",
    "Ensure the story progresses logically from beginning to resolution.",
    "Every visualPrompt must describe visible action, setting, subject, composition, lighting and camera movement.",
    "Write narration in the requested language. Empty narration is allowed for visual-only scenes.",
    "Keep character appearance and visual continuity consistent.",
  ].join(" ");
}

function userPrompt(request: VideoRequest): string {
  const style = request.style ?? "classic_storybook";
  const sceneCount = getTargetSceneCount(request.durationSeconds);
  const durations = distributeSceneDurations(request.durationSeconds, sceneCount);

  const schedule = durations
    .map((seconds, index) =>
      `Scene ${index + 1}: ${seconds} seconds, maximum ${getNarrationWordLimit(seconds)} words`
    )
    .join("; ");

  return [
    `VIDEO TITLE: ${request.title ?? "Create a suitable title"}`,
    `STORY IDEA: ${request.prompt}`,
    request.storyText ? `FULL STORY TEXT: ${request.storyText}` : "",
    `TARGET DURATION: exactly ${request.durationSeconds} seconds.`,
    `LANGUAGE: ${LANGUAGE_NAMES[request.language]} (${request.language}).`,
    `ASPECT RATIO: ${request.aspectRatio}.`,
    `ANIMATION STYLE: ${style.replaceAll("_", " ")} (${style}).`,
    `Available PHIXSPARK styles: ${ANIMATION_STYLES.join(", ")}.`,
    `Create exactly ${sceneCount} scenes.`,
    `Scene schedule: ${schedule}.`,
    "Keep narration concise and within each scene's word limit.",
    "Return only the required JSON object.",
  ].filter(Boolean).join("\n");
}

async function correctSceneNarration(
  scene: VideoScene,
  wordLimit: number,
  language: VideoRequest["language"],
  client: OllamaClient,
  attempts: number,
  signal?: AbortSignal
): Promise<string> {
  let narration = scene.narration;

  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    const actualWords = countWords(narration);

    if (actualWords <= wordLimit) {
      return narration;
    }

    if (attempt === attempts) {
      break;
    }

    const response = await client.chat(
      [
        {
          role: "system",
          content: "You are a professional video narration editor. Return only the corrected narration text. Do not return JSON, explanations, headings or quotation marks.",
        },
        {
          role: "user",
          content: [
            `Rewrite this narration in ${LANGUAGE_NAMES[language]}.`,
            `Maximum length: ${wordLimit} whitespace-separated words.`,
            `Current length: ${actualWords} words.`,
            "Preserve the essential meaning, important story facts and emotional purpose.",
            "Use natural, concise language. Never exceed the word limit.",
            "Do not add new story events.",
            `Narration: ${narration}`,
          ].join("\n"),
        },
      ],
      signal,
      "text"
    );

    narration = response.trim().replace(/^["']|["']$/g, "");
  }

  throw new EngineError(
    "PLAN_INVALID",
    `Scene ${scene.sceneNumber} narration could not be shortened to ${wordLimit} words after ${attempts} correction attempts.`
  );
}

export async function createVideoPlan(
  request: VideoRequest,
  options: PlannerOptions
): Promise<VideoPlan> {
  const correctionAttempts = Math.max(0, Math.min(2, options.repairAttempts ?? 1));

  const messages = [
    { role: "system" as const, content: systemPrompt() },
    { role: "user" as const, content: userPrompt(request) },
  ];

  let raw = await options.client.chat(messages, options.signal);
  let plan: VideoPlan;

  try {
    plan = validatePlanStructure(JSON.parse(extractJson(raw)) as unknown, request);
  } catch (error) {
    const planError =
      error instanceof EngineError && error.code === "PLAN_INVALID"
        ? error
        : error instanceof SyntaxError
          ? new EngineError("PLAN_INVALID", `Ollama did not return valid JSON: ${error.message}`)
          : undefined;

    if (!planError || correctionAttempts === 0) {
      throw planError ?? error;
    }

    raw = await options.client.chat(
      [
        ...messages,
        { role: "assistant", content: raw },
        {
          role: "user",
          content: `Repair the complete JSON plan. Fix this error: ${planError.message}. Return only corrected JSON.`,
        },
      ],
      options.signal
    );

    try {
      plan = validatePlanStructure(JSON.parse(extractJson(raw)) as unknown, request);
    } catch (repairError) {
      if (repairError instanceof SyntaxError) {
        throw new EngineError("PLAN_INVALID", `Ollama returned invalid JSON after repair: ${repairError.message}`);
      }
      throw repairError;
    }
  }

  const correctedScenes: VideoScene[] = [];

  for (const scene of plan.scenes) {
    const wordLimit = getNarrationWordLimit(scene.durationSeconds);

    const narration = await correctSceneNarration(
      scene,
      wordLimit,
      request.language,
      options.client,
      correctionAttempts,
      options.signal
    );

    correctedScenes.push({
      ...scene,
      narration,
    });
  }

  return {
    ...plan,
    scenes: correctedScenes,
  };
}

