import { connectInworld } from "./inworld.ts";
import { connectLive3 } from "./live3.ts";
import WebSocketClient from "npm:ws@8.18.3";
import { bridge, configure, fishModel, recapOnClose } from "./protocol.ts";

const endpoint = "wss://openrouter.ai/api/alpha/realtime?model=" + fishModel;

// The membership RPC exposes sessionId to other signed-in devices. Only the
// socket that owns the random proof can hand off its specific prior lease.
async function leaseId(proof: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("fish-lease:" + proof),
  );
  const hex = Array.from(
    new Uint8Array(hash, 0, 16),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

class Busy extends Error {}

// Only store pending write promises, never an independent transcript cache.
// A new socket can arrive while the final write of its predecessor is in flight.
const pendingWrites = new Map<string,Promise<void>>();

export interface VoiceBackend {
  authorize(request: Request): Promise<Response>;
  balanceRequest(user: string, id: string, action: string): Promise<Response>;
}

export function serveFish(
  req: Request,
  key: string,
  backend: VoiceBackend,
  fishKey?: string,
  inworldKey?: string,
) {
  if (Deno.env.get("ANDROID_FISH_ENABLED") === "false") {
    return new Response("Voice disabled", { status: 503 });
  }
  if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return key
      ? new Response("WebSocket required", { status: 426 })
      : new Response("Voice unavailable", { status: 503 });
  }
  const { socket, response } = Deno.upgradeWebSocket(req);
  // Keep the worker alive after the HTTP upgrade, including the final meter write.
  let finish!: () => void;
  const lifetime = new Promise<void>((resolve) => {
    finish = resolve;
  });
  (globalThis as any).EdgeRuntime?.waitUntil(lifetime);
  const draining = () => stop(4012);
  globalThis.addEventListener("beforeunload", draining);
  const proof = crypto.randomUUID();
  let call = "", lastInput = Date.now();
  const startedAt = Date.now();
  let user = "",
    started = false,
    closed = false,
    metering = false,
    ready = false;
  let audioOut = false, audioIn = false, cue = false;
  let stage = "auth", leaseAware = false, provider = "legacy";
  let duplex: ReturnType<typeof connectLive3> | ReturnType<typeof connectInworld> | undefined;
  let upstream: WebSocketClient | undefined;
  let adapter: ReturnType<typeof bridge> | undefined;
  let beat: ReturnType<typeof setTimeout> | undefined;
  let limit: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> | undefined;
  let saving = Promise.resolve();
  let recap: ReturnType<typeof recapOnClose> | undefined;
  let unresolved = false;
  let feelings: Record<string,number> | undefined;
  function track(write: Promise<void>) {
    pendingWrites.set(proof,write);
    void write.finally(() => {
      if (pendingWrites.get(proof) === write) pendingWrites.delete(proof);
    });
  }
  const handshake = setTimeout(() => stop(4010), 18000);

  async function balance(action: "check" | "meter" | "end", id = call) {
    const res = await backend.balanceRequest(user, id, action);
    if (!res.ok) {
      const issue = await res.json().catch(() => ({}));
      if (issue.message === "Voice is already connected on another device") {
        throw new Busy();
      }
      throw Error("Membership unavailable");
    }
    return res.json();
  }
  function stop(code = 1000) {
    if (closed) return;
    if (!leaseAware && code === 4009) code = 4003;
    // Hosted gateways can replace application close codes with 1005.
    if (code !== 1000) {
      try {
        send({ fishClose: code });
      } catch { /* disconnected */ }
    }
    console.info(
      JSON.stringify({
        event: "android_fish_close",
        provider,
        code,
        stage,
        elapsedMs: Date.now() - startedAt,
        ready,
        audioIn,
        audioOut,
        cue,
      }),
    );
    closed = true;
    const duplexFlush = duplex?.close();
    clearTimeout(handshake);
    clearTimeout(beat);
    clearTimeout(limit);
    globalThis.removeEventListener("beforeunload", draining);
    try {
      if (socket.readyState === WebSocket.OPEN) socket.close(code);
    } catch { /* already closed */ }
    // End customer metering immediately. Nothing from the private final
    // turn can reach the app. Never extend an exhausted or revoked lease.
    const end = Promise.resolve(inFlight).catch(() => {}).then(async () => {
      if (metering) await balance("end");
    }).catch(() => {});
    const flush = (async () => {
      try {
        if ((code === 1000 || stage === "client_timeout") && ready && upstream?.readyState === WebSocketClient.OPEN) {
          await recap?.close();
        }
      } finally {
        try { upstream?.close(); } catch { /* already closed */ }
      }
      await duplexFlush;
      await saving;
    })().catch(() => {});
    track(flush);
    void Promise.all([end,flush]).finally(finish);
  }
  function send(data: object) {
    if (!closed && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(data));
    }
  }
  function tick(journalOpening?: object, openingMood?: string) {
    if (ready && Date.now() - lastInput > 20000) {
      stage = "client_timeout";
      return stop(4012);
    }
    metering = true;
    inFlight = (async () => {
      const at = Date.now();
      const value = await balance("meter").catch(async (error) => {
        if (closed || error instanceof Busy || !ready) throw error;
        // One transient RPC failure must not end an otherwise healthy call.
        return await balance("meter");
      });
      if (closed) return;
      const ms = Math.min(
        value.remainingSeconds * 1000,
        Date.parse(value.expiresAt) - at,
      ) - (Date.now() - at);
      if (!value.active || !Number.isFinite(ms) || ms <= 0) return stop(4002);
      clearTimeout(limit);
      limit = setTimeout(() => stop(4002), ms);
      if (!ready) {
        stage = "ready";
        ready = true;
        clearTimeout(handshake);
        lastInput = Date.now();
        send({ setupComplete: {}, journalOpening, openingMood, unresolved, feelings, fishProof: proof });
      }
      send({
        buddyBalance: {
          monthlySeconds: value.remainingSeconds,
          purchasedSeconds: 0,
          authorizedMs: 0,
        },
      });
      if (ms > 15000) beat = setTimeout(() => tick(), 15000);
    })().catch((error) => {
      if (error instanceof Busy) {
        metering = false;
        stop(4009);
      } else {
        stage = "meter_unavailable";
        stop(4012);
      }
    });
  }
  async function open(frame: Record<string, any>) {
    if (typeof frame.authorization !== "string" || !frame.options) {
      return stop(4003);
    }
    leaseAware = frame.leaseVersion === 1;
    const request = new Request(req.url, {
      method: "POST",
      headers: { Authorization: frame.authorization },
      body: JSON.stringify(frame.options),
    });
    if (typeof frame.previousProof === "string") {
      const previous = pendingWrites.get(frame.previousProof);
      if (previous) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([previous,new Promise(resolve=>{timer=setTimeout(resolve,6000);})]);
        clearTimeout(timer);
      }
      if (closed) return;
    }
    const result = await backend.authorize(request);
    if (closed || !result.ok) {
      await result.body?.cancel();
      if (closed) return;
      return stop(
        result.status === 429 ? 4004 : result.status < 500 ? 4003 : 4010,
      );
    }
    if (!key) return stop(4010);
    const session = await result.json();
    user = session.userId;
    unresolved = session.unresolved === true;
    feelings = session.feelings;
    if (closed) return;
    // Route through the same authenticated endpoint as Gemini. Existing Fish clients
    // can participate without understanding new private fields on a gesture.
    const callId = typeof frame.options.callId === "string" &&
        /^[a-zA-Z0-9_-]{8,80}$/.test(frame.options.callId)
      ? frame.options.callId : crypto.randomUUID();
    const endpointUrl = Deno.env.get("SUPABASE_URL") + "/functions/v1/android-access";
    const authorization = frame.authorization;
    const character = session.character;
    let last = "";
    const checkpoint = (data: Record<string, unknown>, final = false) => {
      if (!ready || (closed && !final) || !session.continuity) return false;
      const summary = typeof data.summary === "string"
        ? Array.from(data.summary.trim().replace(/\s+/g," ")).slice(0,320).join("") : "";
      const mood = ["neutral","warm","excited","proud","annoyed","concerned","shy"].includes(String(data.mood)) ? data.mood : undefined;
      const note = final && typeof data.note === "string"
        ? Array.from(data.note.trim()).slice(0,160).join("") : undefined;
      const openingPattern = typeof data.openingPattern === "string" ? data.openingPattern.slice(0,84) : undefined;
      const takeaway = summary && typeof data.takeaway === "string" ? Array.from(data.takeaway).slice(0,160).join("") : undefined;
      const secondary = mood && typeof data.secondary === "string" ? data.secondary.slice(0,16) : undefined;
      const importance = summary && typeof data.importance === "string" ? data.importance.slice(0,12) : undefined;
      if (!summary && !mood && !note && !openingPattern) return false;
      const reason = mood === "annoyed" && data.cause === "disagreement" && typeof data.reason === "string"
        ? Array.from(data.reason.trim()).slice(0,160).join("") : undefined;
      const payload = JSON.stringify({ action:"memory",operation:"checkpoint",
        character,payload:{summary,mood,secondary,takeaway,importance,openingPattern,reason,note,revision:session.memoryRevision,cause:mood && typeof data.cause==="string" ? data.cause.slice(0,24) : undefined,callId} });
      if (payload.length > 4096) return false;
      if (summary) recap?.summarized();
      if (payload === last) return true;
      last = payload;
      saving = saving.then(async () => {
        for (let attempt=0; attempt<2; attempt++) {
          try {
            const res = await fetch(endpointUrl, {
              method:"POST", headers:{authorization,"content-type":"application/json"},
              body:payload, signal:AbortSignal.timeout(3500)
            });
            if (res.status >= 500) throw Error("Service unavailable");
            const result = await res.json();
            if (result.conflict) return; // the owner edited or deleted memory
            if (!res.ok || result.saved !== true) break;
            if (typeof result.unresolved === "boolean" && (result.feelings || result.unresolved !== unresolved)) {
              unresolved = result.unresolved;
              feelings = result.feelings ?? feelings;
              send({unresolved,feelings});
            }
            console.info(JSON.stringify({event:"voice_checkpoint_saved",summary:!!summary,mood:!!mood,note:!!note,pattern:!!openingPattern,final}));
            return;
          } catch { /* Retry one transient failure with the same call key. */ }
        }
        throw Error("Checkpoint unavailable");
      }).catch(() => {
        if (last === payload) last = "";
        console.warn("voice_checkpoint_unavailable");
      });
      if (!closed) track(saving);
      return true;
    };
    stage = "access";
    call = await leaseId(proof);
    const access = await balance("check");
    if (closed) return;
    if (!access.active || !(access.remainingSeconds > 0)) return stop(4002);
    if (
      access.sessionId && typeof frame.previousProof === "string" &&
      frame.previousProof.length === 36 &&
      await leaseId(frame.previousProof) === access.sessionId
    ) {
      // Only release the proven predecessor. A competing lease is never replaced.
      await balance("end", access.sessionId);
      if (closed) return;
    }
    // Railway prefers Inworld Realtime (Theater mode) when configured, keeping
    // Fish Live 3 as fallback and leaving Gemini Live 1 untouched on separate routes.
    if (inworldKey && frame.options.voiceEngine !== "fish") {
      provider = "inworld";
      stage = "inworld_connect";
      const style = frame.options.languageStyle;
      if (style === "aggressive" || style === "default") session.languageStyle = style;
      duplex = connectInworld(session, inworldKey, {
        app(frame) {
          if (!ready || closed) return;
          if (frame.serverContent?.modelTurn) audioOut = true;
          if (frame.toolCall) cue = true;
          send(frame);
        },
        checkpoint,
        fail(reason, renew) {
          if (closed) return;
          stage = reason;
          stop(renew ? 4012 : 4010);
        },
      }, () => {
        if (closed || metering) return;
        stage = "meter";
        tick(session.journalOpening, session.openingMood);
      });
      return;
    }
    if (fishKey) {
      provider = "live3";
      stage = "live3_connect";
      // Cosmetic preference only. Never use app options for access decisions.
      const style = frame.options.languageStyle;
      if (style === "aggressive" || style === "default") session.languageStyle = style;
      duplex = connectLive3(session, fishKey, key, {
        app(frame) {
          if (!ready || closed) return;
          if (frame.serverContent?.modelTurn) audioOut = true;
          if (frame.toolCall) cue = true;
          send(frame);
        },
        checkpoint,
        fail(reason, renew) {
          if (closed) return;
          stage = reason;
          stop(renew ? 4012 : 4010);
        },
      }, () => {
        if (closed || metering) return;
        stage = "meter";
        tick(session.journalOpening, session.openingMood);
      });
      return;
    }
    adapter = bridge(session, (data) => upstream?.send(JSON.stringify(data)), send, checkpoint);
    const setup = configure(session);
    const { journalOpening } = session;
    if (closed) return;
    stage = "connect";
    const peer = upstream = new WebSocketClient(endpoint, {
      headers: { Authorization: "Bearer " + key },
      handshakeTimeout: 9000,
      maxPayload: 1048576,
    });
    if (session.continuity) {
      recap = recapOnClose(
        frame => peer.send(JSON.stringify(frame)),
        fields => checkpoint(fields, true),
      );
    }
    peer.on("open", () => {
      stage = "connected";
    });
    peer.on("error", () => { recap?.finish(); stop(4010); });
    peer.on("unexpected-response", (_req: unknown, res: any) => {
      stage = "http_" + res.statusCode;
      let body = "";
      res.on("data", (chunk: Uint8Array) => {
        if (body.length < 1000) body += new TextDecoder().decode(chunk);
      });
      res.on("end", () => {
        const budget = res.statusCode === 403 &&
          body.includes("budget is insufficient");
        if (budget) stage = "budget";
        stop(4010);
      });
    });
    // A scheduled session rotation should keep the selected Fish voice.
    peer.on("close", (code: number, reason: Uint8Array) => {
      recap?.finish();
      if (closed) return;
      const cause = new TextDecoder().decode(reason);
      if (ready && (code === 1000 || code === 1012 || cause === "reservation_expired")) {
        stage = "provider_renew";
        return stop(4012);
      }
      stop(4010);
    });
    peer.on("message", (raw: { toString(): string }) => {
      try {
        const event = JSON.parse(raw.toString());
        if (ready) recap?.event(event);
        if (closed) return;
        if (ready && event.type === "error" &&
          ["max_session_duration", "reservation_expired", "server_restart"].includes(event.error?.code)) {
          stage = "provider_renew";
          return stop(4012);
        }
        if (event.type === "session.created") stage = "configure";
        if (event.type === "error") stage = "provider_error";
        if (event.type === "session.created") peer.send(JSON.stringify(setup));
        else if (event.type === "session.updated" && !metering) {
          if (
            event.session.audio.input.format.rate !== 16000 ||
            event.session.audio.output.format.rate !== 24000
          ) return stop(4010);
          stage = "meter";
          tick(journalOpening, session.openingMood);
        } else if (ready || event.type === "error") {
          if (event.type === "response.output_audio.delta" && event.delta) {
            audioOut = true;
          }
          if (event.type === "response.function_call_arguments.done") {
            cue = true;
          }
          adapter?.fromProvider(event);
        }
      } catch {
        stop(4010);
      }
    });
  }
  socket.onmessage = ({ data }) => {
    if (closed || typeof data !== "string" || data.length > 98304) {
      return stop(4003);
    }
    try {
      const frame = JSON.parse(data);
      if (!started) {
        started = true;
        void open(frame).catch((e) => {
          stop(e instanceof Busy ? 4009 : stage === "access" ? 4012 : 4010);
        });
      } else if (frame.endFish === true) {
        stop();
      } else if (ready) {
        lastInput = Date.now();
        if (frame.realtimeInput?.audio?.data) audioIn = true;
        if (duplex) duplex.fromApp(frame);
        else adapter?.fromApp(frame);
      }
    } catch {
      stop(4003);
    }
  };
  socket.onerror = socket.onclose = () => stop();
  return response;
}
