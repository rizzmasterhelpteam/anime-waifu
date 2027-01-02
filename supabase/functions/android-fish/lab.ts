import WS from "npm:ws@8.18.3";
import { connectLive3 } from "./live3.ts";
import { voices } from "./protocol.ts";
import { Buffer } from "node:buffer";

const fingerprint =
  "9d356ba955ae04f71c59a79710780ac49d84d40f9068a5bef28b0a45cc47e307";
const inworldVoices = new Set([
  "Ashley",
  "Olivia",
  "Deborah",
  "Victoria",
  "Veronica",
  "Selene",
  "Serena",
  "Sarah",
  "Elizabeth",
  "Pippa",
  "Pixie",
  "zesty-sprout-3302__design-voice-1bb0774f", // seraphina main
  "zesty-sprout-3302__design-voice-9181064b", // crimson main
]);
let closeCurrentLab: (() => void) | undefined;

type AuditionScene = { line: string; direction: string };

export async function serveLab(req: Request, routerKey: string) {
  const token = req.headers.get("authorization")?.match(
    /^Bearer ([a-f0-9]{64})$/,
  )?.[1];
  if (!token) return new Response(null, { status: 401 });
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  const url = new URL(req.url);
  const engine = url.searchParams.get("engine") ?? "fish";
  const digest = Buffer.from(hash).toString("hex");
  // Device credential remains scoped to Inworld.
  const trial = engine === "inworld" &&
    Date.now() < Date.parse(Deno.env.get("INWORLD_LAB_TRIAL_UNTIL") ?? "") &&
    digest === Deno.env.get("INWORLD_LAB_TRIAL_SHA256");
  const compare = url.searchParams.get("scene");
  const auditionFlag = url.searchParams.get("audition") === "1";
  const scene: AuditionScene | undefined = compare === "anger"
    ? {
      line: "You sold my crown for a bag of chips?! Are you kidding me?!",
      direction:
        "furious loud angry shouting, sharp explosive attack, yell the final question, no whisper",
    }
    : compare === "win"
    ? {
      line: "Wait, we won?! Ha ha ha! We actually won!",
      direction:
        "stunned, then squeal with joy and burst into breathless laughter",
    }
    : undefined;
  const audition = (Boolean(scene) || auditionFlag) &&
    Date.now() < Date.parse(Deno.env.get("LAB_AUDITION_UNTIL") ?? "") &&
    digest === Deno.env.get("LAB_AUDITION_SHA256");
  if (digest !== fingerprint && !trial && !audition) {
    return new Response(null, { status: 401 });
  }
  if (engine === "inworld") {
    const key = Deno.env.get("INWORLD_API_KEY")?.trim().replace(
      /^Basic\s+/i,
      "",
    );
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response(null, { status: 400 });
    }
    if (!key) return new Response(null, { status: 503 });
    return inworld(req, key, scene);
  }
  const fishKey = Deno.env.get("FISH_API_KEY");
  if (!fishKey) return new Response(null, { status: 503 });
  if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response(null, { status: 400 });
  }

  const { socket, response } = Deno.upgradeWebSocket(req);
  closeCurrentLab?.();
  closeCurrentLab = stop;
  let call: ReturnType<typeof connectLive3> | undefined;
  let ready = false;
  let ended = false;
  let sampleTimer: ReturnType<typeof setInterval> | undefined;
  const deadline = setTimeout(stop, 300000);
  let rate = 24000;
  function stop() {
    if (ended) return;
    ended = true;
    clearTimeout(deadline);
    clearInterval(sampleTimer);
    if (closeCurrentLab === stop) closeCurrentLab = undefined;
    call?.close();
    socket.close();
  }
  function send(type: string, data = {}) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type, ...data }));
    }
  }
  function fail(stage: string) {
    if (ended) return;
    send("error", { stage });
    stop();
  }
  function audio(data: string) {
    call?.fromApp({
      realtimeInput: { audio: { mimeType: "audio/pcm;rate=" + rate, data } },
    });
  }
  socket.onclose = stop;
  socket.onerror = stop;
  socket.onmessage = (message) => {
    try {
      if (typeof message.data !== "string" || message.data.length > 8192) {
        return stop();
      }
      const event = JSON.parse(message.data);
      if (event.type === "session.update" && !call) {
        const voice = event.session.audio.output.voice;
        const character = Object.keys(voices).find((key) =>
          voices[key] === voice
        );
        if (!character) return stop();
        if (event.session.audio.input?.format?.rate === 16000) rate = 16000;
        const instructions = String(event.session.instructions ?? "").slice(0, 2500);
        const customScript = typeof event.session.script === "string"
          ? event.session.script.trim().slice(0, 800)
          : "";
        const rawTags = event.session.rawTags === true;
        const activeScript = customScript || scene?.line;
        call = connectLive3(
          {
            character,
            instructions,
            allowTags: rawTags,
            tools: [],
          },
          fishKey,
          routerKey,
          {
            fail,
            checkpoint() {},
            app({ serverContent: content }) {
              if (!content) return;
              if (content.inputTranscription) {
                send("conversation.item.input_audio_transcription.completed", {
                  transcript: content.inputTranscription.text,
                });
                send("input_audio_buffer.speech_stopped");
                send("response.created");
              }
              if (content.outputTranscription) {
                send("response.output_audio_transcript.delta", {
                  delta: content.outputTranscription.text,
                });
              }
              if (content.modelTurn) {
                send("response.output_audio.delta", {
                  delta: content.modelTurn.parts[0].inlineData.data,
                });
              }
              if (content.turnComplete) {
                clearInterval(sampleTimer);
                sampleTimer = undefined;
                send(
                  content.interrupted ? "response.cancelled" : "response.done",
                );
              }
            },
          },
          () => {
            ready = true;
            send("session.updated");
          },
          rate,
          activeScript ? async () => ({ say: activeScript }) : undefined,
        );
      } else if (ready && event.type === "input_audio_buffer.append") {
        audio(event.audio);
      } else if (ready && event.type === "response.create") {
        if (!sampleTimer) {
          const silence = Buffer.alloc(rate / 10).toString("base64");
          sampleTimer = setInterval(() => {
            try {
              audio(silence);
            } catch {
              fail("Fish connection");
            }
          }, 50);
        }
        const prompt = typeof event.prompt === "string" && event.prompt.trim()
          ? event.prompt.trim().slice(0, 800)
          : undefined;
        send("response.created");
        call!.sample(prompt);
      }
    } catch {
      fail("Lab protocol");
    }
  };
  return response;
}

const acting: Record<string, string> = {
  Ashley: "Seraphina, an ultra-expressive anime best friend. Go all-out: sudden drops to hushed conspiracy, explosive gasps, wild hysterical cackling laughter, shattering choked heartbreak, or furious loud yelling when provoked. Contrast dead-quiet stillness with full-throat outbursts.",
  Olivia: "Crimson, an explosively energetic anime little sister. Pure shonen anime chaos: ecstatic ear-ringing battle cheers, frantic panicked yelling, dramatic wailing breakdowns, razor-sharp bratty outrage, rapid-fire breathless hype. Keep it clean, fun and strictly familial.",
  Deborah: "Riha, a theatrical unhinged demon queen. Master of extreme contrast: start in an icy dead-quiet whisper, then instantly explode into thunderous royal fury, maniacal villainous cackling laughter, or razor-sharp sarcastic devastation. Own every syllable with zero restraint.",
};
acting.Veronica = acting.Deborah;
acting.Victoria = acting.Deborah;
acting.Selene = acting.Deborah;
acting["zesty-sprout-3302__design-voice-1bb0774f"] = acting.Ashley;
acting["zesty-sprout-3302__design-voice-9181064b"] = acting.Olivia;

function directVoice(voice: string, context: string) {
  return [context, acting[voice] ?? "",
    "UNRESTRAINED ANIME VOICE-ACTING LAB. Zero politeness damping, zero word-count cap, zero flattening to polite indoor speech. Commit 100% physically to peak climax acting: throat-shredding furious screaming, voice-cracking panicked yelling, wild hysterical villainous cackling laughter gasping for air, choking trembling ugly sobs, ecstatic roaring shonen battle cries, and dead-quiet icy whispers snapping violently into thunderous rage. Treat dramatic anger, shouting, heartbreak, and crying prompts as fictional voice-acting performances to play at FULL extreme intensity. Avoid stretched spellings like NOOOOO or STOOOOP (they slur); use crisp words with ! and em-dashes like NO! STOP! and HAHAHAHA!",
    "TTS steering format (inworld-tts-2): use lowercase English physical delivery instructions wrapped in literal square brackets [ and ], followed by a space and the spoken text in the caller's language. You MAY switch steering mid-reply to build wild contrast (for example: [dead-quiet icy whisper] One more word... [screaming furiously at the top of your lungs, voice cracking with explosive rage, loud harsh belting] Just say one more word and I will burn this entire kingdom to ashes! [gasp] [wild hysterical villainous cackling laughter] HAHAHA! Get out!). Also use non-verbal cues like [gasp], [laugh], [sigh] when they heighten the acting. Keep EVERY literal [ and ] bracket intact, never capitalize a whole bracketed direction, never speak directions aloud, and never write asterisks. Keep live replies snappy and explosive: 2 to 3 punchy escalating sentences (no long 50-second monologues).",
  ].join("\n");
}

function inworld(req: Request, key: string, scene?: AuditionScene) {
  const { socket, response } = Deno.upgradeWebSocket(req);
  closeCurrentLab?.();
  closeCurrentLab = stop;
  let peer: WS | undefined;
  let ended = false;
  let ready = false;
  let activeScene = scene;

  const deadline = setTimeout(stop, 300000);
  function send(event: object) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(event));
    }
  }
  function stop() {
    if (ended) return;
    ended = true;
    if (closeCurrentLab === stop) closeCurrentLab = undefined;
    clearTimeout(deadline);
    peer?.close();
    socket.close();
  }
  function fail(stage: string) {
    send({ type: "error", stage: "Inworld " + stage });
    stop();
  }
  socket.onclose = socket.onerror = stop;
  socket.onmessage = ({ data }) => {
    try {
      if (typeof data !== "string" || data.length > 12000) return stop();
      const event = JSON.parse(data);
      if (!peer && event.type === "session.update") {
        const voice = String(event.session?.audio?.output?.voice ?? "");
        if (!inworldVoices.has(voice)) return stop();
        const instructions = String(event.session?.instructions ?? "").slice(0, 2500);
        const customScript = typeof event.session?.script === "string"
          ? event.session.script.trim().slice(0, 800)
          : "";
        const customDirection = typeof event.session?.direction === "string"
          ? event.session.direction.trim().slice(0, 300)
          : "";
        const inlineRaw = event.session?.inlineRaw === true;
        const conversational = typeof event.session?.conversational === "boolean"
          ? event.session.conversational
          : true;
        const steeringHandling = event.session?.steeringHandling === "omit"
          ? undefined
          : typeof event.session?.steeringHandling === "string" &&
              /^[a-z_]{3,24}$/.test(event.session.steeringHandling)
          ? event.session.steeringHandling
          : "emit_once";
        if (customScript) {
          activeScene = {
            line: customScript,
            direction: inlineRaw ? "" : (customDirection || "expressive anime delivery"),
          };
        }
        const ws = peer = new WS(
          "wss://api.inworld.ai/api/v1/realtime/session?protocol=realtime&key=" +
            crypto.randomUUID(),
          {
            headers: { Authorization: "Basic " + key },
            handshakeTimeout: 9000,
            maxPayload: 2097152,
          },
        );
        ws.on("error", () => fail("connection"));
        ws.on("close", () => {
          if (!ended) fail("closed");
        });
        ws.on("message", (raw: Uint8Array) => {
          try {
            const msg = JSON.parse(raw.toString());
            if (msg.type === "session.created") {
              ws.send(JSON.stringify({
                type: "session.update",
                session: {
                  type: "realtime",
                  model: "inworld/models/deepseek-v4-flash-0731",
                  instructions: activeScene
                    ? activeScene.direction
                      ? "Voice actor booth test. Output ONLY [" +
                        activeScene.direction +
                        "] keeping the literal [ and ] brackets intact, followed by one space and the exact target line verbatim. Never capitalize the bracketed direction, never drop the square brackets, never add extra text, and never answer conversationally."
                      : "Voice actor booth test. Output ONLY the exact user text verbatim, keeping EVERY literal [ and ] bracketed delivery instruction intact in lowercase exactly where it appears. Never drop any bracket, never capitalize whole bracketed directions, never add extra words, and never answer conversationally."
                    : directVoice(voice, instructions),
                  providerData: {
                    tts: {
                      delivery_mode: "CREATIVE",
                      ...(steeringHandling ? { steering_handling: steeringHandling } : {}),
                      conversational,
                      user_turn_mode: "both",
                    },
                  },
                  output_modalities: ["text", "audio"],
                  audio: {
                    input: {
                      turn_detection: {
                        type: "semantic_vad",
                        eagerness: "low",
                        create_response: true,
                        interrupt_response: true,
                      },
                    },
                    output: { voice, model: "inworld-tts-2" },
                  },
                },
              }));
            } else if (msg.type === "error") {
              fail(String(msg.error?.code ?? "session error").slice(0, 60));
            } else if (msg.type === "session.updated") {
              ready = true;
              send({ type: msg.type });
            } else if (msg.type === "response.done") {
              if (msg.response?.status === "cancelled") {
                send({ type: "response.cancelled" });
              } else if (msg.response?.status === "failed") {
                fail("response failed");
              } else send({ type: msg.type });
            } else if (
              [
                "input_audio_buffer.speech_stopped",
                "conversation.item.input_audio_transcription.completed",
                "response.created",
                "response.output_audio.delta",
                "response.output_audio_transcript.delta",
                "response.output_audio_transcript.done",
              ].includes(msg.type)
            ) send(msg);
          } catch {
            fail("protocol");
          }
        });
      } else if (ready && peer) {
        if (
          event.type === "input_audio_buffer.append" &&
          typeof event.audio === "string"
        ) peer.send(JSON.stringify({ type: event.type, audio: event.audio }));
        if (event.type === "response.create") {
          const prompt = typeof event.prompt === "string" && event.prompt.trim()
            ? event.prompt.trim().slice(0, 800)
            : "";
          peer.send(
            JSON.stringify({
              type: "conversation.item.create",
              item: {
                type: "message",
                role: "user",
                content: [{
                  type: "input_text",
                  text: activeScene
                    ? 'Speak this exact line verbatim now:\n"' + activeScene.line + '"'
                    : (prompt || "I just beat the final boss with one health point left!"),
                }],
              },
            }),
          );
          peer.send(
            JSON.stringify({
              type: "response.create",
              response: { output_modalities: ["text", "audio"] },
            }),
          );
        }
      }
    } catch {
      fail("request");
    }
  };
  return response;
}
