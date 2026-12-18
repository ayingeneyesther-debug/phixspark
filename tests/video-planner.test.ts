import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseVideoRequest } from "../src/domain/video-request.js";
import type { OllamaClient, OllamaChatMessage } from "../src/planner/ollama-client.js";
import {
  createVideoPlan,
  getTargetSceneCount,
  getNarrationWordLimit,
} from "../src/planner/video-planner.js";

const request = parseVideoRequest({
  title: "Valley of Light",
  prompt: "A young explorer discovers a hidden valley where glowing flowers guide a lost village home.",
  durationSeconds: 30,
  language: "rw",
  aspectRatio: "9:16",
  style: "african_animation",
}, { minSeconds: 30, maxSeconds: 300 });

function goodPlan() {
  return JSON.stringify({
    title: "Ikibaya cy'Urumuri",
    synopsis: "Umwana w'umushakashatsi abona ikibaya cy'indabo zimurika kandi agafasha abaturage.",
    language: "rw",
    aspectRatio: "9:16",
    style: "african_animation",
    visualStyle: "African animation with warm expressive shapes and rich painted textures",
    scenes: [
      { sceneNumber: 1, durationSeconds: 10, visualPrompt: "A young explorer walks along a mountain path at sunset, wide vertical composition, warm light.", narration: "Umushakashatsi agenda mu nzira yo ku musozi." },
      { sceneNumber: 2, durationSeconds: 10, visualPrompt: "Glowing flowers illuminate a hidden green valley, the explorer looks amazed, gentle camera push in.", narration: "Abona indabo zimurika mu kibaya cyihishe." },
      { sceneNumber: 3, durationSeconds: 10, visualPrompt: "The village gathers as the glowing flowers light their way home, hopeful sunrise, vertical frame.", narration: "Umucyo uyobora abaturage basubira mu rugo." },
    ],
  });
}

function fakeClient(responses: string[]): OllamaClient & { calls: OllamaChatMessage[][] } {
  const calls: OllamaChatMessage[][] = [];

  return {
    calls,
    async chat(messages) {
      calls.push([...messages]);
      const next = responses.shift();

      if (next === undefined) {
        throw new Error("No fake response remaining");
      }

      return next;
    },
  };
}

describe("PHIXSPARK scene-count controller", () => {
  it("calculates the expected number of scenes", () => {
    assert.deepEqual(
      [30, 60, 120, 300, 31].map(getTargetSceneCount),
      [3, 6, 12, 30, 4]
    );
  });

  it("rejects plans with an incorrect scene count", async () => {
    const bad = JSON.parse(goodPlan());
    bad.scenes.pop();

    const client = fakeClient([JSON.stringify(bad)]);

    await assert.rejects(
      createVideoPlan(request, { client, repairAttempts: 0 }),
      /Expected 3 scenes/
    );
  });
});

describe("PHIXSPARK narration controller", () => {
  it("calculates word limits from actual scene durations", () => {
    assert.deepEqual(
      [10, 8, 7, 30].map(getNarrationWordLimit),
      [25, 20, 18, 75]
    );
  });

  it("rejects invalid scene durations", () => {
    assert.throws(
      () => getNarrationWordLimit(0),
      /positive whole number/
    );
  });

  it("corrects only the narration of an overlong scene", async () => {
    const bad = JSON.parse(goodPlan());
    bad.scenes[0].narration = Array(26).fill("word").join(" ");

    const client = fakeClient([
      JSON.stringify(bad),
      "Umushakashatsi agenda mu nzira y'umusozi.",
    ]);

    const plan = await createVideoPlan(request, { client });

    assert.equal(plan.scenes[0]?.narration, "Umushakashatsi agenda mu nzira y'umusozi.");
    assert.equal(plan.scenes[1]?.narration, "Abona indabo zimurika mu kibaya cyihishe.");
    assert.equal(client.calls.length, 2);
    assert.match(client.calls[1]?.[1]?.content ?? "", /Maximum length: 25/);
  });

  it("corrects multiple overlong scenes independently", async () => {
    const bad = JSON.parse(goodPlan());
    bad.scenes[0].narration = Array(26).fill("word").join(" ");
    bad.scenes[1].narration = Array(27).fill("word").join(" ");

    const client = fakeClient([
      JSON.stringify(bad),
      "Umushakashatsi agenda ku musozi.",
      "Indabo zimurika mu kibaya.",
    ]);

    const plan = await createVideoPlan(request, { client });

    assert.equal(client.calls.length, 3);
    assert.ok(plan.scenes.every(
      scene => scene.narration.trim().split(/\s+/).length <= 25
    ));
  });

  it("rejects narration that remains too long after correction", async () => {
    const bad = JSON.parse(goodPlan());
    bad.scenes[0].narration = Array(26).fill("word").join(" ");

    const stillTooLong = Array(26).fill("word").join(" ");
    const client = fakeClient([JSON.stringify(bad), stillTooLong]);

    await assert.rejects(
      createVideoPlan(request, { client }),
      /could not be shortened to 25 words/
    );
  });

  it("accepts empty narration for visual-only scenes", async () => {
    const good = JSON.parse(goodPlan());
    good.scenes[0].narration = "";

    const client = fakeClient([JSON.stringify(good)]);
    const plan = await createVideoPlan(request, { client });

    assert.equal(plan.scenes[0]?.narration, "");
  });
});

describe("createVideoPlan", () => {
  it("returns a validated plan with exact duration and requested language", async () => {
    const client = fakeClient([goodPlan()]);
    const plan = await createVideoPlan(request, { client });

    assert.equal(plan.scenes.length, 3);
    assert.equal(plan.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0), 30);
    assert.equal(plan.language, "rw");
    assert.match(client.calls[0]?.[1]?.content ?? "", /african animation/);
  });

  it("repairs malformed or invalid plan structure once", async () => {
    const wrong = JSON.stringify({
      ...JSON.parse(goodPlan()),
      scenes: [{ ...JSON.parse(goodPlan()).scenes[0], durationSeconds: 8 }],
    });

    const client = fakeClient([wrong, goodPlan()]);
    const plan = await createVideoPlan(request, { client });

    assert.equal(plan.scenes.length, 3);
    assert.equal(client.calls.length, 2);
  });

  it("repairs malformed JSON once", async () => {
    const client = fakeClient(["not json", goodPlan()]);
    const plan = await createVideoPlan(request, { client });

    assert.equal(plan.scenes.length, 3);
    assert.equal(client.calls.length, 2);
  });

  it("corrects incorrect scene durations automatically", async () => {
    const bad = JSON.parse(goodPlan());
    bad.scenes[0].durationSeconds = 9;

    const client = fakeClient([JSON.stringify(bad)]);
    const plan = await createVideoPlan(request, {
      client,
      repairAttempts: 0,
    });

    assert.deepEqual(
      plan.scenes.map(scene => scene.durationSeconds),
      [10, 10, 10]
    );

    assert.equal(client.calls.length, 1);
  });

  it("rejects a plan in the wrong language", async () => {
    const bad = JSON.parse(goodPlan());
    bad.language = "en";

    const client = fakeClient([JSON.stringify(bad)]);

    await assert.rejects(
      createVideoPlan(request, { client, repairAttempts: 0 }),
      /language must match/
    );
  });

  it("accepts JSON wrapped in a Markdown fence", async () => {
    const client = fakeClient([`\`\`\`json\n${goodPlan()}\n\`\`\``]);
    const plan = await createVideoPlan(request, { client });

    assert.equal(plan.scenes.length, 3);
  });
});
