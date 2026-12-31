import { connectLive3 } from "./live3.ts";
import { voices } from "./protocol.ts";
import { Buffer } from "node:buffer";

const fingerprint = "5bb45bbc1cf07583297749411c1bc19eed4cc71afb50a16b14578747d26a7c80";
let busy = false;

export async function serveLab(req: Request, routerKey: string) {
  const token = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) return new Response(null, { status: 401 });
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  if (Buffer.from(hash).toString("hex") !== fingerprint) return new Response(null, { status: 401 });
  const fishKey = Deno.env.get("FISH_API_KEY");
  if (!fishKey || busy) return new Response(null, { status: 503 });
  if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 400 });
  const { socket, response } = Deno.upgradeWebSocket(req);
  busy = true;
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
    busy = false;
    call?.close();
    socket.close();
  }
  function send(type: string, data = {}) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, ...data }));
  }
  function fail(stage: string) {
    if (ended) return;
    send("error", { stage });
    stop();
  }
  function audio(data: string) {
    call?.fromApp({ realtimeInput: { audio: { mimeType: "audio/pcm;rate=" + rate, data } } });
  }
  socket.onclose = stop;
  socket.onerror = stop;
  socket.onmessage = (message) => {
    try {
      if (typeof message.data !== "string" || message.data.length > 8192) return stop();
      const event = JSON.parse(message.data);
      if (event.type === "session.update" && !call) {
        const voice = event.session.audio.output.voice;
        const character = Object.keys(voices).find((key) => voices[key] === voice);
        if (!character) return stop();
        if (event.session.audio.input?.format?.rate === 16000) rate = 16000;
        const instructions = event.session.instructions.slice(0, 1500);
        call = connectLive3({ character, instructions, tools: [] }, fishKey, routerKey, {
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
              send("response.output_audio_transcript.delta", { delta: content.outputTranscription.text });
            }
            if (content.modelTurn) {
              send("response.output_audio.delta", { delta: content.modelTurn.parts[0].inlineData.data });
            }
            if (content.turnComplete) {
              clearInterval(sampleTimer);
              send(content.interrupted ? "response.cancelled" : "response.done");
            }
          },
        }, () => {
          ready = true;
          send("session.updated");
        }, rate);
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
