import assert from "node:assert/strict";
import {
  cleanInworldTranscript,
  createInworldAdapter,
  createTagStripper,
  inferEmotionFromTag,
  inworldInstructions,
  inworldVoices,
} from "./inworld.ts";
import type { Fields } from "./dialogue.ts";
import { actingDirection } from "../_shared/character-dialogue.ts";

Deno.test("Inworld voice mapping uses approved champion voices", () => {
  assert.equal(inworldVoices.seraphina, "Ashley");
  assert.equal(inworldVoices.gothic_red, "Olivia");
  assert.equal(inworldVoices.demon_queen, "Veronica");
});

Deno.test("Streaming tag stripper removes bracketed directions across split chunks", () => {
  const tags: string[] = [];
  const stripper = createTagStripper((tag) => tags.push(tag));
  const out =
    stripper.push("[dead-quiet icy ") +
    stripper.push("whisper] One more ") +
    stripper.push("word... [screaming ") +
    stripper.push("furiously] Get out! *sighs*") +
    stripper.flush();
  assert.equal(out.replace(/\s+/g, " ").trim(), "One more word... Get out!");
  assert.deepEqual(tags, ["dead-quiet icy whisper", "screaming furiously"]);
  assert.equal(inferEmotionFromTag(tags[0]), "thinking");
  assert.equal(inferEmotionFromTag(tags[1]), "mad");
  assert.equal(
    cleanInworldTranscript("[lose all control in wild laughing cackling] Hahaha! [unclosed"),
    "Hahaha!",
  );
});

Deno.test("Inworld instructions keep Crimson clean and preserve Theater defaults", () => {
  const cri = inworldInstructions({
    character: "gothic_red",
    languageStyle: "aggressive",
    instructions: actingDirection("gothic_red", "aggressive"),
    tools: [],
  });
  assert.match(cri, /strictly sibling-like/);
  assert.ok(!cri.includes("Aggressive mode."));

  const riha = inworldInstructions({
    character: "demon_queen",
    languageStyle: "aggressive",
    instructions: actingDirection("demon_queen", "aggressive"),
    tools: [],
  });
  assert.ok(riha.includes("Aggressive mode."));
  assert.match(riha, /lowercase English physical delivery direction/);
});

Deno.test("Inworld adapter strips tags, checkpoints memory privately, and maps cues", () => {
  const app: Fields[] = [], peer: Fields[] = [], saved: Fields[] = [];
  const adapter = createInworldAdapter(
    {
      character: "demon_queen",
      instructions: "Test",
      continuity: true,
      tools: [
        {
          name: "perform_companion_cue",
          parametersJsonSchema: {
            properties: {
              expression: { type: "string", enum: ["mad", "laugh", "thinking", "smirk"] },
              action: { type: "string", enum: ["staff_slam"] },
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
    (ev) => peer.push(ev),
    {
      app: (f) => app.push(f),
      checkpoint: (d) => saved.push(d),
      fail: (stage) => assert.fail(stage),
    },
  );
  assert.equal(adapter.setupEvent.session.providerData.tts.conversational, false);
  assert.equal(adapter.setupEvent.session.providerData.tts.steering_handling, "emit_once");
  assert.equal(adapter.setupEvent.session.audio.output.voice, "Veronica");

  // Streaming direction tag infers face cue without leaking brackets into subtitles.
  adapter.fromProvider({
    type: "response.output_audio_transcript.delta",
    delta: "[screaming furiously] Burn ",
  });
  adapter.fromProvider({
    type: "response.output_audio_transcript.delta",
    delta: "it!",
  });
  assert.equal(app[0].toolCall.functionCalls[0].args.expression, "mad");
  assert.equal(app[1].serverContent.outputTranscription.text, "Burn ");
  assert.ok(!JSON.stringify(app).includes("screaming furiously"));

  // Private memory fields in perform_companion_cue are stripped before reaching the app.
  adapter.fromProvider({
    type: "response.function_call_arguments.done",
    call_id: "c1",
    name: "perform_companion_cue",
    arguments: JSON.stringify({ expression: "smirk", summary: "private", mood: "proud" }),
  });
  assert.equal(saved[0].summary, "private");
  assert.equal(app.at(-1)?.toolCall.functionCalls[0].args.expression, "smirk");
  assert.ok(!JSON.stringify(app.at(-1)).includes("private"));

  // Non-cue tool triggers continuation after app responds.
  adapter.fromProvider({
    type: "response.function_call_arguments.done",
    call_id: "m1",
    name: "request_avatar_motion",
    arguments: JSON.stringify({ movement: "jump" }),
  });
  adapter.fromProvider({ type: "response.done", response: { status: "completed" } });
  const peerBefore = peer.length;
  adapter.fromApp({
    toolResponse: { functionResponses: [{ id: "m1", name: "request_avatar_motion", response: { played: true } }] },
  });
  assert.equal(peer.length, peerBefore + 2);
  assert.equal(peer.at(-1)?.type, "response.create");
});
