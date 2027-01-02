import assert from "node:assert/strict";
import { conversation } from "./live3.ts";
import type { Fields, Planner } from "./dialogue.ts";
const next = () => new Promise((resolve) => setTimeout(resolve, 0));
function setup(plan: Planner, continuity = true) {
  const app: Fields[] = [], fish: Fields[] = [], saved: Fields[] = [];
  const call = conversation(
    {
      character: "seraphina",
      instructions: "Example",
      continuity,
      tools: [
        {
          name: "perform_companion_cue",
          parametersJsonSchema: {
            properties: {
              expression: { type: "string", enum: ["smile"] },
              action: { type: "string", enum: ["wave"] },
            },
          },
        },
        {
          name: "request_avatar_motion",
          parametersJsonSchema: {
            properties: { movement: { type: "string", enum: ["jump"] } },
            required: ["movement"],
          },
        },
      ],
    },
    plan,
    (frame) => fish.push(frame),
    {
      app: (frame) => app.push(frame),
      checkpoint: (data) => saved.push(data),
      fail: (reason) => assert.fail(reason),
    },
  );
  const turn = (id: string) =>
    call.fromFish({ type: "turn.committed", kind: "turn", turn_id: id, text: "test " + id });
  return { call, app, fish, saved, turn };
}
Deno.test("Live 3 plays only dialogue, filters cues, and stores private recap separately", async () => {
  const { call, app, fish, saved, turn } = setup(async () => ({
    say: "*giggles* You won!",
    cue: { expression: "smile", action: "invented", summary: "private" },
    memory: { mood: "proud" },
  }));
  turn("a");
  turn("a");
  await next();
  assert.equal(fish.length, 1);
  assert.equal(fish[0].text, "You won!");
  assert.equal(fish[0].for, "a");
  assert.equal(saved[0].summary, "private");
  const reply_id = fish[0].reply_id;
  call.fromFish({ type: "audio", data: new Uint8Array(2) });
  assert.equal(app.length, 1);
  call.fromFish({ type: "reply.started", reply_id });
  assert.deepEqual(app[1].toolCall.functionCalls[0].args, { expression: "smile" });
  call.fromFish({ type: "audio", data: new Uint8Array([1, 2]) });
  assert.equal(app.at(-1)?.serverContent.modelTurn.parts[0].inlineData.mimeType, "audio/pcm;rate=24000");
  call.fromFish({ type: "reply.done", reply_id, status: "completed", heard_text: "You won!" });
  assert.ok(app.at(-1)?.serverContent.turnComplete);
  assert.ok(!JSON.stringify(app).includes("private"));
});
Deno.test("Live 3 waits for the matched motion acknowledgement, memory off", async () => {
  let rounds = 0;
  const { call, app, fish, saved, turn } = setup(
    async () =>
      ++rounds === 1
        ? { tool: "request_avatar_motion", args: { movement: "jump" } }
        : { say: "There!", memory: { summary: "private" } },
    false,
  );
  turn("1");
  await next();
  const request = app.at(-1)?.toolCall.functionCalls[0];
  const respond = (id: string) =>
    call.fromApp({
      toolResponse: { functionResponses: [{ name: request.name, id, response: { played: true } }] },
    });
  respond("wrong");
  await next();
  assert.equal(fish.length, 0);
  respond(request.id);
  await next();
  assert.equal(fish.length, 1);
  assert.equal(saved.length, 0);
});
Deno.test("Live 3 ignores stale generations, emits one opening, and keeps only heard text", async () => {
  let finish!: (value: Fields) => void;
  const messages: Fields[][] = [];
  const { call, fish, turn } = setup(async (input) => {
    messages.push(input);
    if (messages.length === 1) return await new Promise((resolve) => finish = resolve);
    return { say: "First. Second." };
  });
  const start = { clientContent: { turnComplete: true } };
  call.fromApp(start);
  call.fromApp(start);
  turn("2");
  finish({ say: "Stale" });
  await next();
  assert.equal(fish.length, 1);
  assert.equal(fish[0].for, "2");
  call.fromFish({ type: "reply.interrupted", reply_id: fish[0].reply_id, heard_text: "First." });
  turn("3");
  await next();
  assert.equal(messages[2].at(-2)?.content, "First.");
  call.close();
});

import { splitReply } from "./live3.ts";
import { instructions, spokenLine } from "./dialogue.ts";
import { actingDirection } from "../_shared/character-dialogue.ts";

Deno.test("Long Unicode speech retains every character in one logical reply", () => {
  const text = "Hello, こんにちは 🌙! ".repeat(180).trim();
  const parts = [
    ...splitReply({ type: "reply.text", reply_id: "r", for: "t", text: spokenLine(text) }, 1024),
  ];
  assert.ok(parts.length > 1);
  assert.equal(parts.map((p) => p.text).join(""), text);
  assert.ok(parts.every((p) => new TextEncoder().encode(p.text).length <= 1024 && p.reply_id === "r"));
  assert.deepEqual(parts.filter((p) => "last" in p && p.last), [parts.at(-1)]);
  assert.deepEqual(parts.filter((p) => p.for), [parts[0]]);
});

Deno.test("Language setting overrides recalled style, Crimson stays clean", () => {
  for (const character of ["seraphina", "demon_queen", "gothic_red"] as const) {
    for (const style of ["default", "aggressive"]) {
      const prompt = instructions({
        character,
        tools: [],
        instructions: "Memory: Aggressive language.\n\n" + actingDirection(character, style),
      });
      assert.equal(prompt.includes("Aggressive mode."), style === "aggressive" && character !== "gothic_red");
      if (character === "gothic_red") assert.match(prompt, /strictly sibling-like/);
    }
  }
});

Deno.test("Opening direction tracks Fish progress without leaking instructions", async () => {
  const { call, app, fish } = setup(async () => ({
    say: "Hey! You win.",
    cue: { expression: "smile" },
    beats: [{ at: "Hey", rate: 4, aggression: 99 }, { at: "fake", action: "wave" }, {
      at: "You",
      expression: "smile",
      action: "jump",
      pauseMs: 500,
    }],
  }));
  call.fromApp({ clientContent: { turnComplete: true } });
  await next();
  assert.equal(fish[0].text, "Hey! You win.");
  const reply_id = fish[0].reply_id;
  call.fromFish({ type: "reply.started", reply_id });
  const frame = () => {
    call.fromFish({ type: "audio", data: new Uint8Array(480) });
    return app.at(-1)?.serverContent.performanceBeat;
  };
  const start = frame();
  assert.equal(start.rate, 1.04);
  assert.equal(start.aggression, 25);
  assert.equal(frame(), undefined);
  call.fromFish({ type: "reply.progress", reply_id, spoken_chars: 5 });
  const second = frame();
  assert.equal(second.expression, "smile");
  assert.equal(second.action, undefined);
  assert.equal(second.pauseMs, 0);
  assert.equal(frame(), undefined);
});
import { performanceBeats } from "./dialogue.ts";
Deno.test("Preset, optional beats, clean sibling and timing bounds", () => {
  for (const character of ["gothic_red", "seraphina", "demon_queen"] as const) {
    const session = { character, tools: [], instructions: actingDirection(character, "aggressive") };
    assert.equal(performanceBeats({ ...session, languageStyle: "default" }, "Hello", [])[0].pitch, 1);
    assert.equal(
      performanceBeats({ ...session, instructions: "", languageStyle: "aggressive" }, "Hello", [])[0].pitch,
      character === "gothic_red" ? 1 : 1.07,
    );
    const fallback = performanceBeats(session, "Hello. WHAT?!", undefined);
    assert.equal(fallback[0].pitch, character === "gothic_red" ? 1 : 1.07);
    assert.ok(fallback[1].pitch > fallback[0].pitch);
    const list = performanceBeats(
      session,
      "a ".repeat(40),
      Array.from({ length: 40 }, () => ({ at: "a", aggression: 100, pitch: 4, pauseMs: 9000 })),
    );
    assert.equal(list.length, 30);
    assert.equal(list[0].aggression, character === "gothic_red" ? 0 : 100);
    assert.equal(list[0].pitch, character === "gothic_red" ? 1.03 : 1.1);
    assert.equal(list.reduce((s, b) => s + b.pauseMs, 0), 0);
  }
});

Deno.test("spokenLine strips stage tags by default and preserves them only when allowTags is enabled", async () => {
  const { spokenLine } = await import("./dialogue.ts");
  assert.equal(
    spokenLine("[angry][shouting] Put it down! <whisper>Please.</whisper> *sighs*"),
    "",
  );
  assert.equal(
    spokenLine("[angry][shouting] Put it down! *sighs* (quietly)"),
    "Put it down!",
  );
  assert.equal(
    spokenLine("[angry][shouting] Put it down! <whisper>Please.</whisper> *sighs* (quietly)", true),
    "[angry][shouting] Put it down! <whisper>Please.</whisper>",
  );
});
