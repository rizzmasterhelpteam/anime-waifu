import WS from "npm:ws@8.18.3";
import { connectLive3 } from "./live3.ts";
import { voices } from "./protocol.ts";
import { Buffer } from "node:buffer";

const fingerprint =
  "9d356ba955ae04f71c59a79710780ac49d84d40f9068a5bef28b0a45cc47e307";
let closeCurrentLab: (() => void) | undefined;

export async function serveLab(req: Request, routerKey: string) {
  const token = req.headers.get("authorization")?.match(
    /^Bearer ([a-f0-9]{64})$/,
  )?.[1];
  if (!token) return new Response(null, { status: 401 });
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  const inworldLab = new URL(req.url).searchParams.get("engine") === "inworld";
  const digest = Buffer.from(hash).toString("hex");
  // Device credential remains scoped to Inworld.
  const trial = inworldLab &&
    Date.now() < Date.parse(Deno.env.get("INWORLD_LAB_TRIAL_UNTIL") ?? "") &&
    digest === Deno.env.get("INWORLD_LAB_TRIAL_SHA256");
  const compare = new URL(req.url).searchParams.get("scene");
  const scene = compare === "anger" ? {
    line:"You sold my crown for a bag of chips?! Are you kidding me?!",
    direction:"furious loud angry shouting, sharp explosive attack, yell the final question, no whisper",
  } : compare === "win" ? {
    line:"Wait, we won?! Ha ha ha! We actually won!",
    direction:"stunned, then squeal with joy and burst into breathless laughter",
  } : undefined;
  const audition = scene && Date.now() < Date.parse(Deno.env.get("LAB_AUDITION_UNTIL") ?? "") &&
    digest === Deno.env.get("LAB_AUDITION_SHA256");
  if (digest !== fingerprint && !trial && !audition) {
    return new Response(null, { status: 401 });
  }
  if (inworldLab) {
    const key = Deno.env.get("INWORLD_API_KEY")?.trim().replace(
      /^Basic\s+/i,
      "",
    );
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response(null, { status: 400 });
    }
    if (!key) return new Response(null, { status: 503 });
    return inworld(req, key,scene);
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
        const instructions = event.session.instructions.slice(0, 1500);
        call = connectLive3(
          { character, instructions, tools: [] },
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
          scene ? async () => ({say:scene.line}) : undefined,
        );
      } else if (ready && event.type === "input_audio_buffer.append") {
        audio(event.audio);
      } else if (ready && event.type === "response.create" && !sampleTimer) {
        const silence = Buffer.alloc(rate / 10).toString("base64");
        sampleTimer = setInterval(() => {
          try {
            audio(silence);
          } catch {
            fail("Fish connection");
          }
        }, 50);
        send("response.created");
        call!.sample();
      }
    } catch {
      fail("Lab protocol");
    }
  };
  return response;
}

const acting: Record<string, string> = {
  Ashley: "Seraphina, a mischievous best friend. Pull them close with a conspiratorial low aside, jump into bright disbelief, then let warm laughter color the payoff. On tender turns slow down and let the last word soften. Surprise yourself with your own jokes.",
  Olivia: "Crimson, the irrepressible little sister. Burst in high and bright, accelerate in delighted disbelief, catch your breath, then punch the funniest word. Let mock outrage wobble into a pout before bouncing back. Keep it sweet, clean and strictly familial.",
  Deborah: "Riha, a brilliantly sarcastic demon queen. Start low and dangerously calm, let one word leap in outraged disbelief, hold a beat, then deliver the verdict in a dry downward snap. Enjoy the absurdity. Roast the boast, never the person's worth. Drop the joke immediately for real distress.",
};

function directVoice(voice: string, context: string) {
  return [context, acting[voice],
    "Perform every turn like an expressive anime dub, including greetings and ordinary replies. React to one actual detail. Carry the previous feeling into the next beat. Choose a fresh emotional arc each time. Give the stressed word a big pitch change, vary pace, then land the final phrase with intention. Contrast breathless excitement with near-silence. Never shout continuously. For genuine pain, use quiet conviction. Respect requests for calmer speech.",
    "TTS format: start each reply with exactly one short English delivery instruction in square brackets followed by a space and the dialogue in the caller's language. Tailor the direction to the feeling, pitch and pace, e.g. [start low and incredulous, then burst into laughing excitement] or [softly with trembling relief, slowing to a whisper]. This leading instruction is the only markup. Never say stage directions, write asterisks, or narrate a pause or gesture. Use punctuation for real pauses. Keep most replies to one or two vivid sentences. No formulaic follow-up question.",
  ].join("\n");
}

function inworld(req: Request, key: string,scene?:{line:string;direction:string}) {
  const { socket, response } = Deno.upgradeWebSocket(req);
  closeCurrentLab?.();
  closeCurrentLab = stop;
  let peer: WS | undefined;
  let ended = false;
  let ready = false;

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
        const voice = event.session.audio.output.voice;
        if (!["Ashley", "Olivia", "Deborah"].includes(voice)) return stop();
        const instructions = event.session.instructions.slice(0, 1500);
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
                  instructions: scene ? "Act the supplied script verbatim. Start with ["+scene.direction+"] then the exact script. No other words." : directVoice(voice, instructions),
                  providerData: {
                    tts: {
                      delivery_mode: "CREATIVE",
                      steering_handling: "emit_once",
                      conversational: true,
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
          peer.send(
            JSON.stringify({
              type: "conversation.item.create",
              item: {
                type: "message",
                role: "user",
                content: [{
                  type: "input_text",
                  text:
                    scene?.line ?? "I just beat the final boss with one health point left!",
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
