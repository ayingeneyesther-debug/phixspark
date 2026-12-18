import assert from "node:assert/strict";
import test from "node:test";
import type { VideoRequest } from "../src/domain/video-request.js";
import type { OllamaChatMessage, OllamaClient } from "../src/planner/ollama-client.js";
import {
  createVideoPlan,
  distributeSceneDurations,
  getTargetSceneCount,
} from "../src/planner/video-planner.batched.js";

const outline = {
  title: "The Light Beyond the Hills",
  synopsis: "A young inventor helps a village solve a difficult problem.",
  storyArc: "The village faces a challenge, and a young inventor discovers a way to help.",
  characterGuide: "One young inventor, with consistent clothing and appearance.",
  visualContinuity: "A peaceful hillside village at sunrise, with warm natural lighting.",
  ending: "The village works together and celebrates a hopeful new beginning.",
  endingRequirements: [
    "The village problem is fully solved.",
    "The villagers celebrate together in their restored village.",
  ],
};

function makeRequest(durationSeconds: number): VideoRequest {
  return {
    prompt: "A hopeful story about a young inventor helping a village.",
    durationSeconds,
    language: "en",
    aspectRatio: "16:9",
    style: "3d_animation",
  };
}

function makeScene(sceneNumber: number, durationSeconds: number) {
  return {
    sceneNumber,
    durationSeconds,
    visualPrompt: `A detailed cinematic view of the village during story moment ${sceneNumber}, with clear character action and warm lighting.`,
    narration: `The story moves forward in scene ${sceneNumber}.`,
    transition: "A gentle cinematic transition.",
  };
}

function makeOutlineResponse(): string {
  return JSON.stringify(outline);
}

function makeBatchResponse(
  numbers: number[],
  durations: number[],
  includeEndingRequirements = true
): string {
  const scenes = numbers.map((number, index) => makeScene(number, durations[index]!));
  const lastScene = scenes.at(-1);

  if (includeEndingRequirements && lastScene) {
    lastScene.visualPrompt += ` ${outline.endingRequirements.join(" ")}`;
  }

  return JSON.stringify({ scenes });
}

function createFakeClient(
  responder: (messages: readonly OllamaChatMessage[], callNumber: number) => string
): { client: OllamaClient; calls: OllamaChatMessage[][] } {
  const calls: OllamaChatMessage[][] = [];
  const client: OllamaClient = {
    async chat(messages) {
      calls.push([...messages]);
      return responder(messages, calls.length);
    },
  };
  return { client, calls };
}

function scheduledScenes(messages: readonly OllamaChatMessage[]) {
  const userMessage = messages.find((message) =>
    message.content.includes("GENERATE ONLY THESE SCENES:")
  );
  assert.ok(userMessage, "Expected a scene-generation prompt.");
  const schedule = userMessage.content.split("GENERATE ONLY THESE SCENES:")[1] ?? "";
  const matches = [...schedule.matchAll(/^Scene (\d+): (\d+) seconds/mg)];
  return {
    numbers: matches.map((match) => Number(match[1])),
    durations: matches.map((match) => Number(match[2])),
  };
}

test("outline repairs visual-style descriptions used as ending beats", async () => {
  const invalidOutline = {
    ...outline,
    endingRequirements: [
      "The village problem is fully solved.",
      "The animation style is cinematic fantasy, with vibrant colors and detailed landscapes.",
    ],
  };

  const fake = createFakeClient((messages, callNumber) => {
    if (callNumber === 1) {
      return JSON.stringify(invalidOutline);
    }

    if (callNumber === 2) {
      return makeOutlineResponse();
    }

    const { numbers, durations } = scheduledScenes(messages);
    return makeBatchResponse(numbers, durations);
  });

  const plan = await createVideoPlan(makeRequest(30), {
    client: fake.client,
    repairAttempts: 1,
  });

  assert.equal(plan.scenes.length, 3);
  assert.equal(fake.calls.length, 3);
  assert.match(
    fake.calls[1]!.at(-1)!.content,
    /describes visual style or art direction instead of a story event/i
  );
  assert.deepEqual(plan.scenes.map((scene) => scene.sceneNumber), [1, 2, 3]);
});
test("batched planner distributes durations exactly", () => {
  assert.deepEqual(distributeSceneDurations(31, 4), [8, 8, 8, 7]);
  assert.equal(getTargetSceneCount(30), 3);
  assert.equal(getTargetSceneCount(300), 30);
});

test("30-second story assigns opening, climax and resolution roles", async () => {
  const fake = createFakeClient((messages, callNumber) => {
    if (messages.some((message) => message.content.includes("REVIEW THE COMPLETE ENDING SEQUENCE."))) {
      return JSON.stringify({
        resolved: true,
        reason: "The final scene completes the story.",
        evidence: "clear character action and warm lighting",
      });
    }
    if (callNumber === 1) return makeOutlineResponse();
    const { numbers, durations } = scheduledScenes(messages);
    return makeBatchResponse(numbers, durations);
  });

  await createVideoPlan(makeRequest(30), {
    client: fake.client,
    repairAttempts: 1,
  });

  const prompt = fake.calls[1]![1]!.content;

  assert.match(prompt, /Scene 1: .*STORY ROLE: OPENING/);
  assert.match(prompt, /Scene 2: .*STORY ROLE: CLIMAX/);
  assert.match(prompt, /Scene 3: .*STORY ROLE: FINAL RESOLUTION/);
  assert.match(prompt, /ENDING BEATS FOR THIS SCENE:/);
  assert.match(prompt, /The assigned ending beats form one chronological sequence/);
  assert.match(prompt, /Include the assigned ending beat sentence\(s\) verbatim/i);
  assert.match(prompt, /The villagers celebrate together in their restored village\./);
});

test("five-minute story reserves the final scenes for climax and resolution", async () => {
  const fake = createFakeClient((messages, callNumber) => {
    if (messages.some((message) => message.content.includes("REVIEW THE COMPLETE ENDING SEQUENCE."))) {
      return JSON.stringify({
        resolved: true,
        reason: "The final scene completes the story.",
        evidence: "clear character action and warm lighting",
      });
    }
    if (callNumber === 1) return makeOutlineResponse();
    const { numbers, durations } = scheduledScenes(messages);
    return makeBatchResponse(numbers, durations);
  });

  await createVideoPlan(makeRequest(300), {
    client: fake.client,
    repairAttempts: 1,
  });

  const finalBatch = fake.calls[6]![1]!.content;

  assert.match(finalBatch, /Scene 29: .*STORY ROLE: ENDING SEQUENCE/);
  assert.match(finalBatch, /Scene 30: .*STORY ROLE: FINAL RESOLUTION/);
});
test("60-second story distributes five ending beats across the final three scenes", async () => {
  const multiBeatOutline = {
    ...outline,
    endingRequirements: [
      "The village leader explains the safe route to Eli.",
      "Eli and the leader enter the hidden valley together.",
      "They discover the glowing flowers guiding the villagers.",
      "The villagers follow the glowing path toward their homes.",
      "The villagers arrive safely in the restored village.",
    ],
  };

  const fake = createFakeClient((messages, callNumber) => {
    if (messages.some((message) =>
      message.content.includes("REVIEW THE COMPLETE ENDING SEQUENCE.")
    )) {
      return JSON.stringify({
        resolved: true,
        reason: "The ending sequence shows the journey and completed return home.",
        evidence: "The villagers arrive safely in the restored village.",
      });
    }

    if (callNumber === 1) return JSON.stringify(multiBeatOutline);

    const { numbers, durations } = scheduledScenes(messages);
    return makeBatchResponse(numbers, durations);
  });

  const plan = await createVideoPlan(makeRequest(60), {
    client: fake.client,
    repairAttempts: 1,
  });

  assert.equal(plan.scenes.length, 6);
  assert.match(fake.calls[1]![1]!.content, /Scene 4: .*STORY ROLE: ENDING SEQUENCE/);
  assert.match(fake.calls[1]![1]!.content, /Scene 5: .*STORY ROLE: ENDING SEQUENCE/);
  assert.match(fake.calls[2]![1]!.content, /Scene 6: .*STORY ROLE: FINAL RESOLUTION/);

  assert.ok(plan.scenes[3]!.visualPrompt.includes(multiBeatOutline.endingRequirements[0]!));
  assert.ok(plan.scenes[3]!.visualPrompt.includes(multiBeatOutline.endingRequirements[1]!));
  assert.ok(plan.scenes[4]!.visualPrompt.includes(multiBeatOutline.endingRequirements[2]!));
  assert.ok(plan.scenes[4]!.visualPrompt.includes(multiBeatOutline.endingRequirements[3]!));
  assert.ok(plan.scenes[5]!.visualPrompt.includes(multiBeatOutline.endingRequirements[4]!));
  assert.ok(plan.scenes[5]!.visualPrompt.startsWith(multiBeatOutline.endingRequirements[4]!));
  assert.doesNotMatch(plan.scenes[5]!.visualPrompt, /story moment 6/);

  assert.equal(fake.calls.length, 3);
});

test("batched planner preserves the complete long visual style description", async () => {
  const longVisualContinuity = "A".repeat(2000);

  const fake = createFakeClient((messages, callNumber) => {
    if (callNumber === 1) {
      return JSON.stringify({
        ...outline,
        visualContinuity: longVisualContinuity,
      });
    }

    if (messages.some((message) =>
      message.content.includes("REVIEW THE COMPLETE ENDING SEQUENCE.")
    )) {
      return JSON.stringify({
        resolved: true,
        reason: "The final scene completes the story.",
        evidence: "clear character action and warm lighting",
      });
    }

    const { numbers, durations } = scheduledScenes(messages);
    return makeBatchResponse(numbers, durations);
  });

  const plan = await createVideoPlan(makeRequest(30), {
    client: fake.client,
    repairAttempts: 1,
  });

  assert.equal(
    plan.visualStyle,
    `3d animation. ${longVisualContinuity}`
  );

  assert.equal(plan.visualStyle.length, 2014);
});
test("30-second plan uses one scene batch after the outline", async () => {
  const fake = createFakeClient((_messages, callNumber) => {
    if (callNumber === 1) return makeOutlineResponse();
    if (callNumber === 2) return makeBatchResponse([1, 2, 3], [10, 10, 10]);
    return JSON.stringify({
      resolved: true,
      reason: "The final scene completes the story.",
        evidence: "clear character action and warm lighting",
    });
  });

  const plan = await createVideoPlan(makeRequest(30), {
    client: fake.client,
    repairAttempts: 1,
  });

  assert.equal(fake.calls.length, 2);
  assert.equal(plan.scenes.length, 3);
  assert.deepEqual(plan.scenes.map((scene) => scene.sceneNumber), [1, 2, 3]);
  assert.equal(plan.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0), 30);
});

test("five-minute plan uses six sequential batches of five scenes", async () => {
  const fake = createFakeClient((messages, callNumber) => {
    if (messages.some((message) => message.content.includes("REVIEW THE COMPLETE ENDING SEQUENCE."))) {
      return JSON.stringify({
        resolved: true,
        reason: "The final scene completes the story.",
        evidence: "clear character action and warm lighting",
      });
    }
    if (callNumber === 1) return makeOutlineResponse();
    const { numbers, durations } = scheduledScenes(messages);
    assert.ok(numbers.length <= 5, "A batch must contain no more than five scenes.");
    return makeBatchResponse(numbers, durations);
  });

  const plan = await createVideoPlan(makeRequest(300), {
    client: fake.client,
    repairAttempts: 1,
  });

  assert.equal(fake.calls.length, 7, "One outline call and six scene batches.");
  assert.equal(plan.scenes.length, 30);
  assert.deepEqual(
    plan.scenes.map((scene) => scene.sceneNumber),
    Array.from({ length: 30 }, (_, index) => index + 1)
  );
  assert.equal(plan.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0), 300);
});

test("later batches receive context from earlier scenes", async () => {
  const fake = createFakeClient((messages, callNumber) => {
    if (messages.some((message) => message.content.includes("REVIEW THE COMPLETE ENDING SEQUENCE."))) {
      return JSON.stringify({
        resolved: true,
        reason: "The final scene completes the story.",
        evidence: "clear character action and warm lighting",
      });
    }
    if (callNumber === 1) return makeOutlineResponse();
    const { numbers, durations } = scheduledScenes(messages);
    return makeBatchResponse(numbers, durations);
  });

  await createVideoPlan(makeRequest(60), {
    client: fake.client,
    repairAttempts: 1,
  });

  assert.equal(fake.calls.length, 3);
  const secondBatchPrompt = fake.calls[2]!.find((message) =>
    message.content.includes("GENERATE ONLY THESE SCENES:")
  )!.content;
  assert.match(secondBatchPrompt, /Scene 1:/);
  assert.match(secondBatchPrompt, /Scene 5:/);
  assert.match(secondBatchPrompt, /Scene 6: 10 seconds/);
});

test("planner repairs an invalid scene batch once", async () => {
  const fake = createFakeClient((_messages, callNumber) => {
    if (callNumber === 1) return makeOutlineResponse();
    if (callNumber === 2) return JSON.stringify({ scenes: [makeScene(1, 10)] });
    if (callNumber === 3) return makeBatchResponse([1, 2, 3], [10, 10, 10]);
    return JSON.stringify({
      resolved: true,
      reason: "The final scene completes the story.",
        evidence: "clear character action and warm lighting",
    });
  });

  const plan = await createVideoPlan(makeRequest(30), {
    client: fake.client,
    repairAttempts: 1,
  });

  assert.equal(fake.calls.length, 3);
  assert.equal(plan.scenes.length, 3);
});

test("planner inserts and validates assigned ending visuals without an LLM reviewer", async () => {
  const fake = createFakeClient((messages, callNumber) => {
    if (messages.some((message) =>
      message.content.includes("REVIEW THE COMPLETE ENDING SEQUENCE.")
    )) {
      throw new Error("The obsolete LLM ending reviewer must not be called.");
    }

    if (callNumber === 1) return makeOutlineResponse();
    if (callNumber === 2) return makeBatchResponse([1, 2, 3], [10, 10, 10], false);

    throw new Error("Unexpected Ollama call.");
  });

  const plan = await createVideoPlan(makeRequest(30), {
    client: fake.client,
    repairAttempts: 1,
  });

  assert.equal(fake.calls.length, 2);
  assert.equal(plan.scenes.length, 3);

  for (const requirement of outline.endingRequirements) {
    assert.ok(plan.scenes[2]!.visualPrompt.includes(requirement));
  }

  assert.ok(
    plan.scenes[2]!.visualPrompt.startsWith(
      outline.endingRequirements.join(" ")
    )
  );

  assert.match(
    plan.scenes[2]!.visualPrompt,
    /central visible focus of this scene/
  );
});
test("batched planner corrects JSON-formatted narration", async () => {
  const correctedNarration = "Eli discovers glowing flowers in the valley.";

  const fake = createFakeClient((messages, callNumber) => {
    if (messages.some((message) =>
      message.content.includes("REVIEW THE COMPLETE ENDING SEQUENCE.")
    )) {
      return JSON.stringify({
        resolved: true,
        reason: "The final scene completes the story.",
        evidence: "clear character action and warm lighting",
      });
    }

    if (callNumber === 1) {
      return makeOutlineResponse();
    }

    if (callNumber === 2) {
      const scenes = [
        makeScene(1, 10),
        makeScene(2, 10),
        makeScene(3, 10),
      ];
      scenes[2]!.visualPrompt += ` ${outline.endingRequirements.join(" ")}`;

      scenes[0]!.narration = '{"spoken": "Eli discovers glowing flowers."}';

      return JSON.stringify({ scenes });
    }

    return correctedNarration;
  });

  const plan = await createVideoPlan(makeRequest(30), {
    client: fake.client,
    repairAttempts: 1,
  });

  assert.equal(plan.scenes[0]!.narration, correctedNarration);
  assert.equal(fake.calls.length, 3);
});


test("planner safely caps narration when the model ignores the word limit", async () => {
  const longNarration = Array.from(
    { length: 40 },
    (_, index) => `word${index + 1}`
  ).join(" ");

  const fake = createFakeClient((messages, callNumber) => {
    if (messages.some((message) => message.content.includes("REVIEW THE COMPLETE ENDING SEQUENCE."))) {
      return JSON.stringify({
        resolved: true,
        reason: "The final scene completes the story.",
        evidence: "clear character action and warm lighting",
      });
    }

    if (callNumber === 1) return makeOutlineResponse();
    if (callNumber === 2) {
      const scenes = [makeScene(1, 10), makeScene(2, 10), makeScene(3, 10)];
      scenes[2]!.visualPrompt += ` ${outline.endingRequirements.join(" ")}`;
      scenes[0]!.narration = longNarration;
      return JSON.stringify({ scenes });
    }

    if (callNumber === 3 || callNumber === 4) return longNarration;
    throw new Error(`Unexpected model call: ${callNumber}`);
  });

  const plan = await createVideoPlan(makeRequest(30), {
    client: fake.client,
    repairAttempts: 2,
  });

  const narration = plan.scenes[0]!.narration;
  assert.ok(narration.trim().split(/\s+/).length <= 25);
  assert.ok(narration.endsWith("â€¦") || /[.!?]$/.test(narration));
  assert.equal(fake.calls.length, 4);
});
