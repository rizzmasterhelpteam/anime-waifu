import WebSocketClient from "npm:ws@8.18.3";
import { decode, encode } from "npm:@msgpack/msgpack@3.1.2";
import { Buffer } from "node:buffer";

const voices = new Set([
  "35bbb5005e8f48b48ebc116fc8862992",
  "8f2c6629d09b4fbb8fde16b2aee5274c",
  "da05ae30d8c0428eb47498df524e448c",
]);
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
  let fish: WebSocketClient | undefined;
  let style = "";
  let speaking = false;
  let ready = false;
  let ended = false;
  let replyId = "";
  let pending: AbortController | undefined;
  let sampleTimer: number | undefined;
  const history: { role: string; content: string }[] = [];
  const deadline = setTimeout(stop, 300000);
  function stop() {
    if (ended) return;
    ended = true;
    clearTimeout(deadline);
    clearInterval(sampleTimer);
    pending?.abort();
    fish?.close();
    socket.close();
    busy = false;
  }
  function send(type: string, data = {}) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, ...data }));
  }
  function fail(stage: string) {
    send("error", { stage });
    stop();
  }
  function interrupt() {
    pending?.abort();
    if (replyId) fish?.send(encode({ type: "reply.cancel", reply_id: replyId }));
    replyId = "";
    speaking = false;
    send("response.cancelled");
  }
  async function answer(text: string, turn?: string) {
    if (pending) interrupt();
    const request = new AbortController();
    pending = request;
    send("response.created");
    history.push({ role: "user", content: text.slice(0, 2000) });
    try {
      const result = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: "Bearer " + routerKey, "Content-Type": "application/json" },
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(12000)]),
        body: JSON.stringify({
          model: "deepseek/deepseek-v4.1-flash-1214",
          provider: { only: ["morph/fp8"], allow_fallbacks: false },
          reasoning: { enabled: false }, max_tokens: 120,
          messages: [{ role: "system", content: style }, ...history.slice(-12)],
        }),
      });
      if (!result.ok) return fail("DeepSeek HTTP " + result.status);
      const line = (await result.json()).choices?.[0]?.message?.content?.trim();
      if (request.signal.aborted) return;
      if (!line) return fail("DeepSeek empty reply");
      replyId = crypto.randomUUID();
      fish!.send(encode({ type: "reply.text", reply_id: replyId, text: line, for: turn, last: true }, { ignoreUndefined: true }));
      send("response.output_audio_transcript.delta", { delta: line });
    } catch {
      if (!request.signal.aborted) fail("DeepSeek connection");
    }
  }
  function connect(voice: string) {
    const stream = new WebSocketClient("wss://api.fish.audio/v1/duplex/converse", {
      headers: { Authorization: "Bearer " + fishKey },
    });
    fish = stream;
    stream.binaryType = "arraybuffer";
    stream.onopen = () => stream.send(encode({
      type: "session.start", audio: { encoding: "pcm_s16le", sample_rate: 24000 },
      voice: { reference_id: voice }, turns: { transcription: true, speech_started: true },
      own_speech: "quiet",
    }));
    stream.onclose = (event) => { if (!ended) fail("Fish connection " + event.code); };
    stream.onerror = (event) => fail("Fish " + (event.message.match(/\b[1-5]\d\d\b/)?.[0] ?? "connection"));
    stream.onmessage = (message) => {
      try {
        const event = decode(new Uint8Array(message.data as ArrayBuffer)) as Record<string, any>;
        if (event.type === "session.started") {
          ready = true;
          send("session.updated");
        } else if (event.type === "error") {
          fail("Fish " + event.code);
        } else if (event.type === "turn.committed" && event.kind === "turn" && event.text) {
          send("conversation.item.input_audio_transcription.completed", { transcript: event.text });
          send("input_audio_buffer.speech_stopped");
          void answer(event.text, event.turn_id);
        } else if (event.type === "audio" && speaking) {
          send("response.output_audio.delta", { delta: Buffer.from(event.data).toString("base64") });
        } else if (event.reply_id && event.reply_id === replyId) {
          if (event.type === "reply.started") speaking = true;
          if (event.type === "reply.interrupted") {
            speaking = false;
            send("response.cancelled");
          }
          if (event.type === "reply.done") {
            if (event.heard_text) history.push({ role: "assistant", content: event.heard_text });
            if (speaking) send("response.done");
            speaking = false;
            replyId = "";
            clearInterval(sampleTimer);
          }
        }
      } catch { fail("Fish response"); }
    };
  }
  socket.onclose = stop;
  socket.onerror = stop;
  socket.onmessage = (message) => {
    try {
      if (typeof message.data !== "string" || message.data.length > 8192) return stop();
      const event = JSON.parse(message.data);
      if (event.type === "session.update" && !fish) {
        const voice = event.session.audio.output.voice;
        if (!voices.has(voice)) return stop();
        style = event.session.instructions.slice(0, 1500);
        connect(voice);
      } else if (ready && event.type === "input_audio_buffer.append") {
        fish!.send(encode({ type: "audio", data: new Uint8Array(Buffer.from(event.audio, "base64")) }));
      } else if (ready && event.type === "response.create" && !pending) {
        sampleTimer = setInterval(() => fish!.send(encode({ type: "audio", data: new Uint8Array(2400) })), 50);
        void answer("I just beat the final boss with one health point left!");
      }
    } catch { fail("Lab protocol"); }
  };
  return response;
}
