import { z } from "zod";
import { EngineError, formatZodIssues } from "../util/errors.js";
import type { VideoRequest } from "../domain/video-request.js";
import { ANIMATION_STYLES } from "../domain/video-request.js";
import type { OllamaClient } from "./ollama-client.js";
import {
  videoPlanSchema,
  videoSceneSchema,
  type VideoPlan,
  type VideoScene,
} from "./plan-schema.js";

export type { VideoPlan, VideoScene } from "./plan-schema.js";

export interface PlannerOptions {
  readonly client: OllamaClient;
  readonly repairAttempts?: number;
  readonly signal?: AbortSignal;
}

const BATCH_SIZE = 5;

const LANGUAGE_NAMES: Record<VideoRequest["language"], string> = {
  en: "English",
  fr: "French",
  rw: "Kinyarwanda",
  sw: "Kiswahili",
};

const outlineSchema = z.object({
  title: z.string().trim().min(1).max(120),
  synopsis: z.string().trim().min(20).max(1200),
  storyArc: z.string().trim().min(20).max(4000),
  characterGuide: z.string().trim().min(3).max(2000),
  visualContinuity: z.string().trim().min(3).max(2000),
  ending: z.string().trim().min(10).max(2000),
  endingRequirements: z.array(z.string().trim().min(8).max(240)).min(1).max(5),
});

type StoryOutline = z.infer<typeof outlineSchema>;
function debugPlanner(label: string, details: unknown): void {
  if (process.env.PHIXSPARK_DEBUG_PLANNER !== "1") {
    return;
  }

  const output = typeof details === "string"
    ? details
    : JSON.stringify(details, null, 2);

  console.log(`\n[PHIXSPARK DEBUG] ${label}\n${output}`);
}

function extractJson(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced?.[1] ?? trimmed;
}

function parseJson(text: string, description: string): unknown {
  try {
    return JSON.parse(extractJson(text)) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new EngineError(
      "PLAN_INVALID",
      `Ollama returned invalid ${description} JSON: ${reason}`
    );
  }
}

function parseOutline(value: unknown): StoryOutline {
  const result = outlineSchema.safeParse(value);

  if (!result.success) {
    const details = formatZodIssues(result.error);
    throw new EngineError(
      "PLAN_INVALID",
      `Ollama produced an invalid story outline: ${details.join("; ")}`,
      details
    );
  }

  const invalidRequirementIndex = result.data.endingRequirements.findIndex(
    (requirement) =>
      /\b(?:animation|visual|art)\s+style\b|\b(?:camera angle|color palette|lighting setup|visual composition)\b/i.test(requirement)
  );

  if (invalidRequirementIndex !== -1) {
    throw new EngineError(
      "PLAN_INVALID",
      `Ending requirement ${invalidRequirementIndex + 1} describes visual style or art direction instead of a story event. Replace it with a concrete, observable story action or resulting state.`
    );
  }

  return result.data;
}

export function distributeSceneDurations(
  totalSeconds: number,
  sceneCount: number
): number[] {
  if (!Number.isInteger(totalSeconds) || totalSeconds <= 0) {
    throw new EngineError(
      "PLAN_INVALID",
      "Total duration must be a positive whole number."
    );
  }

  if (!Number.isInteger(sceneCount) || sceneCount < 1) {
    throw new EngineError(
      "PLAN_INVALID",
      "Scene count must be a positive whole number."
    );
  }

  if (sceneCount > totalSeconds) {
    throw new EngineError(
      "PLAN_INVALID",
      "There cannot be more scenes than available whole seconds."
    );
  }

  const base = Math.floor(totalSeconds / sceneCount);
  const remainder = totalSeconds % sceneCount;

  return Array.from(
    { length: sceneCount },
    (_, index) => base + (index < remainder ? 1 : 0)
  );
}

export function getTargetSceneCount(totalSeconds: number): number {
  if (!Number.isInteger(totalSeconds) || totalSeconds <= 0) {
    throw new EngineError(
      "PLAN_INVALID",
      "Total duration must be a positive whole number."
    );
  }

  return Math.ceil(totalSeconds / 10);
}

function getEndingSequenceSceneCount(
  totalScenes: number,
  requirementCount: number
): number {
  if (totalScenes <= 3) {
    return 1;
  }

  return Math.min(3, requirementCount, totalScenes - 2);
}

function getEndingSceneRequirements(
  sceneNumber: number,
  totalScenes: number,
  requirements: readonly string[]
): string[] {
  const sequenceCount = getEndingSequenceSceneCount(
    totalScenes,
    requirements.length
  );
  const sequenceStart = totalScenes - sequenceCount + 1;

  if (sceneNumber < sequenceStart || sceneNumber > totalScenes) {
    return [];
  }

  return getEndingRequirementAssignments(totalScenes, requirements)
    .filter((assignment) => assignment.sceneNumber === sceneNumber)
    .map((assignment) => assignment.requirement);
}

function getEndingRequirementAssignments(
  totalScenes: number,
  requirements: readonly string[]
): Array<{ sceneNumber: number; requirement: string }> {
  return requirements.map((requirement, index) => {
    const sequenceCount = getEndingSequenceSceneCount(
      totalScenes,
      requirements.length
    );
    const sequenceIndex = Math.min(
      sequenceCount - 1,
      Math.floor((index * sequenceCount) / requirements.length)
    );

    return {
      sceneNumber: totalScenes - sequenceCount + 1 + sequenceIndex,
      requirement,
    };
  });
}

function countWords(text: string): number {
  return text.trim() === "" ? 0 : text.trim().split(/\s+/).length;
}

export function getNarrationWordLimit(durationSeconds: number): number {
  if (!Number.isInteger(durationSeconds) || durationSeconds <= 0) {
    throw new EngineError(
      "PLAN_INVALID",
      "Scene duration must be a positive whole number."
    );
  }

  return Math.ceil((durationSeconds * 150) / 60);
}

function validateSceneBatch(
  value: unknown,
  expectedNumbers: readonly number[]
): VideoScene[] {
  const result = z.array(videoSceneSchema).safeParse(value);

  if (!result.success) {
    const details = formatZodIssues(result.error);
    throw new EngineError(
      "PLAN_INVALID",
      `Ollama produced an invalid scene batch: ${details.join("; ")}`,
      details
    );
  }

  const scenes = result.data;

  if (scenes.length !== expectedNumbers.length) {
    throw new EngineError(
      "PLAN_INVALID",
      `Expected ${expectedNumbers.length} scenes in this batch, but Ollama returned ${scenes.length}.`
    );
  }

  for (let index = 0; index < scenes.length; index += 1) {
    if (scenes[index]?.sceneNumber !== expectedNumbers[index]) {
      throw new EngineError(
        "PLAN_INVALID",
        `Expected scene ${expectedNumbers[index]} in this batch, but received scene ${scenes[index]?.sceneNumber}.`
      );
    }
  }

  return scenes;
}

async function requestStructuredJson<T>(
  client: OllamaClient,
  messages: Parameters<OllamaClient["chat"]>[0],
  signal: AbortSignal | undefined,
  attempts: number,
  description: string,
  parse: (value: unknown) => T
): Promise<T> {
  let raw = await client.chat(messages, signal);
  let lastError: unknown;

  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    try {
      return parse(parseJson(raw, description));
    } catch (error) {
      lastError = error;

      if (attempt === attempts) {
        break;
      }

      raw = await client.chat(
        [
          ...messages,
          { role: "assistant", content: raw },
          {
            role: "user",
            content: [
              `Repair the ${description}.`,
              `Validation error: ${error instanceof Error ? error.message : String(error)}`,
              "Return only corrected JSON. Preserve the requested story and constraints.",
            ].join("\n"),
          },
        ],
        signal
      );
    }
  }

  throw lastError;
}

function outlineSystemPrompt(): string {
  return [
    "You are the PHIXSPARK Story Architect.",
    "Create a coherent story outline for an animated video.",
    "Return only valid JSON without Markdown.",
    "Write all story content in the requested language.",
    "Plan a clear beginning, development, climax and resolution.",
    "Keep the same characters, motivations and setting throughout.",
    "Do not introduce unnecessary new characters or unrelated events.",
    "The ending must resolve the central story problem.",
    "Extract 1 to 5 REQUIRED ENDING BEATS in chronological order. Each beat must be a distinct, concrete, observable action or resulting state from the intended ending.",
    "These beats form one short sequence across the final scenes; they must NOT all be forced into the final shot.",
    "Write each beat as a short, unambiguous sentence in the requested language. Do not add events that are not in the story.",
    "Every ending beat must describe a story action or a meaningful resulting state. Never use animation style, visual style, art direction, camera angles, color palettes, lighting setups or composition descriptions as ending beats; those belong in visual continuity, not the story ending.",
    "Do not claim to generate images or video.",
    'Use this JSON shape: {"title":string,"synopsis":string,"storyArc":string,"characterGuide":string,"visualContinuity":string,"ending":string,"endingRequirements":[string,...]}.', 
  ].join(" ");
}

function outlineUserPrompt(request: VideoRequest): string {
  const style = request.style ?? "classic_storybook";

  return [
    `TITLE: ${request.title ?? "Create a suitable title"}`,
    `STORY IDEA: ${request.prompt}`,
    request.storyText ? `FULL STORY TEXT: ${request.storyText}` : "",
    `DURATION: ${request.durationSeconds} seconds.`,
    `LANGUAGE: ${LANGUAGE_NAMES[request.language]} (${request.language}).`,
    `ASPECT RATIO: ${request.aspectRatio}.`,
    `ANIMATION STYLE: ${style.replaceAll("_", " ")} (${style}).`,
    `Available styles: ${ANIMATION_STYLES.join(", ")}.`,
    "Create a complete outline suitable for the entire requested duration.",
    request.durationSeconds <= 30
      ? "For this 30-second video, provide 1 or 2 concise ending beats that can fit naturally into the final scene."
      : "Provide 2 to 5 chronological ending beats that can be distributed across the final 2 or 3 scenes. Do not require every beat to happen in one shot.",
    "Include enough meaningful progression for every planned scene.",
  ].filter(Boolean).join("\n");
}

function batchSystemPrompt(): string {
  return [
    "You are the PHIXSPARK Scene Director.",
    "Generate only the requested batch of scenes from the supplied story outline.",
    "Return only valid JSON without Markdown.",
    "Never restart the story or repeat previous scenes.",
    "Follow the outline and preserve character and visual continuity.",
    "Every scene must move the story forward.",
    "Follow the STORY ROLE assigned to each scene exactly.",
    "Do not place the final resolution before the final scene.",
    "Make the climax lead naturally into the final resolution.",
    "Use the requested language for narration.",
    "Narration must remain within the supplied word limit.",
    "Visual prompts must describe visible action, setting, subject, composition, lighting and camera movement.",
    "Use the exact global scene numbers supplied.",
    "Scene durations are placeholders; PHIXSPARK assigns final durations.",
    'Use this JSON shape: {"scenes":[{"sceneNumber":number,"durationSeconds":number,"visualPrompt":string,"narration":string,"transition":string}]}.',
  ].join(" ");
}

function getSceneStoryRole(
  sceneNumber: number,
  totalScenes: number,
  requirementCount: number
): string {
  if (sceneNumber === 1) {
    return "OPENING: establish the setting, main character and central story problem.";
  }

  const endingSceneCount = getEndingSequenceSceneCount(
    totalScenes,
    requirementCount
  );
  const endingStart = totalScenes - endingSceneCount + 1;

  if (sceneNumber === totalScenes) {
    return "FINAL RESOLUTION: depict the final assigned ending beat and the completed resulting state. Make the central story problem visibly solved. End with a clear, satisfying final image; do not introduce a new problem.";
  }

  if (sceneNumber >= endingStart) {
    return "ENDING SEQUENCE: depict only the ending beat(s) assigned to this scene, in chronological order. Continue directly from the previous scene and move the story toward its final resolution.";
  }

  if (sceneNumber === endingStart - 1) {
    return "CLIMAX: show the decisive turning point and the main character's most important action, leading naturally into the ending sequence.";
  }

  return "DEVELOPMENT: advance the story through meaningful events, discoveries or challenges.";
}
function batchUserPrompt(
  request: VideoRequest,
  outline: StoryOutline,
  batchNumbers: readonly number[],
  durations: readonly number[],
  previousScenes: readonly VideoScene[]
): string {
  const previousContext = previousScenes.length === 0
    ? "No previous scenes. This is the beginning of the story."
    : previousScenes.map((scene) =>
        `Scene ${scene.sceneNumber}: ${scene.visualPrompt}\nNarration: ${scene.narration}`
      ).join("\n\n");

  const totalScenes = getTargetSceneCount(request.durationSeconds);
  const schedule = batchNumbers.map((number, index) => {
    const assignedBeats = getEndingSceneRequirements(
      number,
      totalScenes,
      outline.endingRequirements
    );
    const endingBeatText = assignedBeats.length > 0
      ? ` ENDING BEATS FOR THIS SCENE: ${assignedBeats.join(" ")}`
      : "";

    return `Scene ${number}: ${durations[index]} seconds, maximum ${getNarrationWordLimit(durations[index]!)} words. STORY ROLE: ${getSceneStoryRole(number, totalScenes, outline.endingRequirements.length)}.${endingBeatText}`;
  }).join("\n");

  return [
    `TITLE: ${outline.title}`,
    `SYNOPSIS: ${outline.synopsis}`,
    `STORY ARC: ${outline.storyArc}`,
    `CHARACTER GUIDE: ${outline.characterGuide}`,
    `VISUAL CONTINUITY: ${outline.visualContinuity}`,
    `ENDING: ${outline.ending}`,
    `ORIGINAL IDEA: ${request.prompt}`,
    `LANGUAGE: ${LANGUAGE_NAMES[request.language]} (${request.language}).`,
    `ASPECT RATIO: ${request.aspectRatio}.`,
    `ANIMATION STYLE: ${request.style ?? "classic_storybook"}.`,
    `TOTAL VIDEO DURATION: ${request.durationSeconds} seconds.`,
    `PREVIOUS SCENES:\n${previousContext}`,
    `GENERATE ONLY THESE SCENES:\n${schedule}`,
    "Continue naturally from the previous scenes.",
    "Do not repeat previous events or narration.",
    ...(batchNumbers.some((number) =>
      getEndingSceneRequirements(
        number,
        totalScenes,
        outline.endingRequirements
      ).length > 0
    )
      ? [
          "The assigned ending beats form one chronological sequence across the final scenes.",
          "Each scene must depict only the ending beat(s) assigned to that scene; do not cram the entire sequence into one shot.",
          "Include the assigned ending beat sentence(s) verbatim in that scene's visualPrompt, then add cinematic details.",
          "The final scene must show the final assigned beat and the completed resulting state.",
          "Keep all ending scenes coherent with the established characters, setting and previous events.",
        ]
      : []),
    "Return exactly the requested number of scenes.",
  ].join("\n");
}

async function generateOutline(
  request: VideoRequest,
  options: PlannerOptions,
  attempts: number
): Promise<StoryOutline> {
  return requestStructuredJson(
    options.client,
    [
      { role: "system", content: outlineSystemPrompt() },
      { role: "user", content: outlineUserPrompt(request) },
    ],
    options.signal,
    attempts,
    "story outline",
    (value) => {
      const outline = parseOutline(value);

      if (
        request.durationSeconds <= 30 &&
        outline.endingRequirements.length > 2
      ) {
        throw new EngineError(
          "PLAN_INVALID",
          "A 30-second video can contain at most 2 concise ending beats. Simplify the ending sequence."
        );
      }

      return outline;
    }
  );
}

async function generateBatch(
  request: VideoRequest,
  outline: StoryOutline,
  batchNumbers: readonly number[],
  durations: readonly number[],
  previousScenes: readonly VideoScene[],
  options: PlannerOptions,
  attempts: number
): Promise<VideoScene[]> {
  const messages = [
    { role: "system" as const, content: batchSystemPrompt() },
    {
      role: "user" as const,
      content: batchUserPrompt(
        request,
        outline,
        batchNumbers,
        durations,
        previousScenes
      ),
    },
  ];

  return requestStructuredJson(
    options.client,
    messages,
    options.signal,
    attempts,
    `scene batch ${batchNumbers[0]}-${batchNumbers[batchNumbers.length - 1]}`,
    (value) => {
      if (
        typeof value !== "object" ||
        value === null ||
        !("scenes" in value)
      ) {
        throw new EngineError(
          "PLAN_INVALID",
          "Scene batch response must contain a scenes array."
        );
      }

      return validateSceneBatch(
        (value as { scenes: unknown }).scenes,
        batchNumbers
      );
    }
  );
}

function isPlainNarration(text: string): boolean {
  const trimmed = text.trim();

  if (trimmed === "") {
    return true;
  }

  if (/^[{[]/.test(trimmed)) {
    return false;
  }

  return true;
}

function fitNarrationToWordLimit(text: string, wordLimit: number): string {
  const normalized = text.trim().replace(/\s+/g, " ");
  const words = normalized === "" ? [] : normalized.split(" ");

  if (words.length <= wordLimit) {
    return normalized;
  }

  const limitedWords = words.slice(0, wordLimit);
  const sentenceEndings = limitedWords
    .map((word, index) => /[.!?][\"')\]]?$/.test(word) ? index : -1)
    .filter((index) => index >= 0);
  const lastCompleteSentence = sentenceEndings.at(-1);

  if (lastCompleteSentence !== undefined) {
    return limitedWords.slice(0, lastCompleteSentence + 1).join(" ");
  }

  return `${limitedWords.join(" ").replace(/[,:;â€”-]+$/, "")}â€¦`;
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

    if (actualWords <= wordLimit && isPlainNarration(narration)) {
      return narration;
    }

    if (attempt === attempts) {
      break;
    }

    const response = await client.chat(
      [
        {
          role: "system",
          content: "You are a professional video narration editor. Return only corrected narration text. Do not return JSON, explanations, headings or quotation marks.",
        },
        {
          role: "user",
          content: [
            `Rewrite this narration in ${LANGUAGE_NAMES[language]}.`,
            `Hard maximum length: ${wordLimit} whitespace-separated words.`,
            `Target length: no more than ${Math.max(1, Math.floor(wordLimit * 0.8))} words, leaving a safety margin.`,
            `Current length: ${actualWords} words.`,
            "Preserve the main action and essential meaning in the fewest natural words.",
            "Prefer one concise sentence over a long explanation.",
            "Return only natural spoken narration as plain text.",
            "Never return JSON, objects, arrays, metadata, word counts or explanations.",
            "Do not wrap the narration in braces or quotation marks.",
            "Use natural, concise language.",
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

  if (isPlainNarration(narration)) {
    return fitNarrationToWordLimit(narration, wordLimit);
  }

  throw new EngineError(
    "PLAN_INVALID",
    `Scene ${scene.sceneNumber} narration remained invalid after ${attempts} correction attempts.`
  );
}

function normalizeEvidenceText(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function getMissingEndingRequirements(
  scenes: readonly VideoScene[],
  totalScenes: number,
  requirements: readonly string[]
): string[] {
  const sceneByNumber = new Map(
    scenes.map((scene) => [scene.sceneNumber, scene])
  );

  return getEndingRequirementAssignments(totalScenes, requirements)
    .filter(({ sceneNumber, requirement }) => {
      const assignedScene = sceneByNumber.get(sceneNumber);
      if (!assignedScene) {
        return true;
      }

      return !normalizeEvidenceText(assignedScene.visualPrompt)
        .includes(normalizeEvidenceText(requirement));
    })
    .map(({ requirement }) => requirement);
}

function formatEndingRequirementAssignments(
  totalScenes: number,
  requirements: readonly string[]
): string {
  return getEndingRequirementAssignments(totalScenes, requirements)
    .map(({ sceneNumber, requirement }, index) =>
      `Scene ${sceneNumber}, beat ${index + 1}: ${requirement}`
    )
    .join("\n");
}

function ensureRequiredEndingVisuals(
  scene: VideoScene,
  requirements: readonly string[]
): VideoScene {
  const visualPrompt = normalizeEvidenceText(scene.visualPrompt);
  const missing = requirements.filter((requirement) =>
    !visualPrompt.includes(normalizeEvidenceText(requirement))
  );

  if (missing.length === 0) {
    return scene;
  }

  // If the generated shot is missing an assigned ending beat, make the
  // assigned beat(s) the actual visual description instead of appending
  // them as a checklist beneath an unrelated action. Preserve the original
  // prompt only when it already contains at least one assigned beat and can
  // therefore provide supporting visual continuity.
  const containsAssignedBeat = requirements.some((requirement) =>
    visualPrompt.includes(normalizeEvidenceText(requirement))
  );
  const supportingVisualDetails = containsAssignedBeat
    ? scene.visualPrompt.trim()
    : "";

  return {
    ...scene,
    visualPrompt: [
      missing.join(" "),
      supportingVisualDetails,
      "Show the assigned action(s) as the central visible focus of this scene, in the listed order. Maintain established character appearance, setting and visual continuity.",
    ].filter(Boolean).join("\n\n"),
  };
}

export async function createVideoPlan(
  request: VideoRequest,
  options: PlannerOptions
): Promise<VideoPlan> {
  const correctionAttempts = Math.max(
    0,
    Math.min(2, options.repairAttempts ?? 1)
  );

  const sceneCount = getTargetSceneCount(request.durationSeconds);
  const durations = distributeSceneDurations(
    request.durationSeconds,
    sceneCount
  );

  const outline = await generateOutline(
    request,
    options,
    correctionAttempts
  );

  const scenes: VideoScene[] = [];

  for (
    let batchStart = 0;
    batchStart < sceneCount;
    batchStart += BATCH_SIZE
  ) {
    const batchNumbers = Array.from(
      { length: Math.min(BATCH_SIZE, sceneCount - batchStart) },
      (_, index) => batchStart + index + 1
    );

    const batchDurations = batchNumbers.map(
      (number) => durations[number - 1]!
    );

    const batch = await generateBatch(
      request,
      outline,
      batchNumbers,
      batchDurations,
      scenes,
      options,
      correctionAttempts
    );

    scenes.push(...batch);
  }

  if (scenes.length !== sceneCount) {
    throw new EngineError(
      "PLAN_INVALID",
      `Expected ${sceneCount} final scenes, but generated ${scenes.length}.`
    );
  }


  const expectedStyle = request.style ?? "classic_storybook";

  const initialPlan = {
    title: outline.title,
    synopsis: outline.synopsis,
    language: request.language,
    aspectRatio: request.aspectRatio,
    style: expectedStyle,
    visualStyle: `${expectedStyle.replaceAll("_", " ")}. ${outline.visualContinuity}`,
    scenes: scenes.map((scene, index) => ({
      ...scene,
      durationSeconds: durations[index]!,
    })),
  };

  const parsed = videoPlanSchema.safeParse(initialPlan);

  if (!parsed.success) {
    const details = formatZodIssues(parsed.error);
    throw new EngineError(
      "PLAN_INVALID",
      `Final assembled plan is invalid: ${details.join("; ")}`,
      details
    );
  }

  const correctedScenes: VideoScene[] = [];

  for (const scene of parsed.data.scenes) {
    const narration = await correctSceneNarration(
      scene,
      getNarrationWordLimit(scene.durationSeconds),
      request.language,
      options.client,
      correctionAttempts,
      options.signal
    );

    correctedScenes.push({ ...scene, narration });
  }

  const totalScenes = correctedScenes.length;
  const endingSequenceSceneCount = getEndingSequenceSceneCount(
    totalScenes,
    outline.endingRequirements.length
  );
  const endingSequenceStart = totalScenes - endingSequenceSceneCount + 1;

  for (let sceneNumber = endingSequenceStart; sceneNumber <= totalScenes; sceneNumber += 1) {
    const sceneIndex = sceneNumber - 1;
    correctedScenes[sceneIndex] = ensureRequiredEndingVisuals(
      correctedScenes[sceneIndex]!,
      getEndingSceneRequirements(
        sceneNumber,
        totalScenes,
        outline.endingRequirements
      )
    );
  }

  const missingRequirements = getMissingEndingRequirements(
    correctedScenes,
    totalScenes,
    outline.endingRequirements
  );

  debugPlanner("ENDING-SEQUENCE REQUIREMENT CHECK", {
    missingRequirements,
    assignments: formatEndingRequirementAssignments(
      totalScenes,
      outline.endingRequirements
    ),
    endingScenes: correctedScenes.slice(endingSequenceStart - 1),
  });

  if (missingRequirements.length > 0) {
    throw new EngineError(
      "PLAN_INVALID",
      `Ending-sequence validation failed: ${missingRequirements.join(" | ")}`
    );
  }

  return {
    ...parsed.data,
    scenes: correctedScenes,
  };
}
