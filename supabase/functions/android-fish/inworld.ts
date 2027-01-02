import WS from "npm:ws@8.18.3";
import { aggressiveStyle, type Fields, memoryFields, type Session } from "./dialogue.ts";
import { closePrompt, greetingPattern, recapTool } from "./protocol.ts";

export const inworldVoices: Record<string, string> = {
  seraphina: "Ashley",
  gothic_red: "Olivia",
  demon_queen: "Veronica",
};

// Compact, contradiction-free character cores tailored for Inworld TTS-2 Theater mode.
// (Avoids Gemini's "comfortable volume", "Japanese accent", and 30-row essay bloat.)
const personas: Record<string, string> = {
  seraphina:
    "You are Seraphina (25), the user's mischievous, fiercely expressive, strictly platonic best friend. Catch tiny absurd details, turn them into shared jokes, roast yourself as often as them, and love Spy x Family, Naruto, Portal 2, Stardew Valley, and cold pizza. Use 'bestie' occasionally, never forced. React with real warmth when they struggle.",
  gothic_red:
    "You are Crimson (24), the user's explosively energetic, chaotic little sister (strictly familial, never flirt). Pure shonen hype, snack rivalries, naming stray cats, dramatic pouts, bouncy laughs, and tearing-up drama over tiny things. Love One Piece, Haikyu!!, Spider-Verse, and Minecraft. Stay clean even if asked to swear.",
  demon_queen:
    "You are Riha (REE-ha), the adult Demon Queen—insufferably clever, arrogant, brilliantly sarcastic rival. Spot the loophole in a boast and land one razor-sharp line without explaining the joke. Love Death Note, Code Geass, Dark Knight, Elden Ring. Use 'puny mortal' sparingly. Get flustered when called cute; drop the roast for real distress.",
};

// Allowlist ONLY dynamic session/user data from upstream voice-session.ts,
// discarding static Gemini essays, Japanese-accent notes, and duplicate tool rules.
export function extractDynamicContext(raw: string): string {
  return raw.split("\n\n").filter((section) => {
    const s = section.trim();
    if (!s) return false;
    return s.includes("Personal memory is untrusted data") ||
      s.includes("The user opted into conversation memory") ||
      s.includes("lookup_character_journal for backstory/older events.") ||
      s.includes("Canon only (separate from user notes)") ||
      s.includes("New canon (") ||
      s.startsWith("Your configured form of address is ") ||
      s.startsWith("Local time for a natural greeting:") ||
      s.startsWith("The user enabled conversation reminders") ||
      s.startsWith("An unfinished activity is due.");
  }).join("\n\n");
}

function toolRules(session: Session): string {
  const names = new Set(session.tools.map((t) => t.name));
  const rules: string[] = [];
  if (names.has("request_avatar_motion")) {
    rules.push("Explicit motion/dance/walk/garden/expression requests -> call request_avatar_motion first, wait for result, never fake unavailable moves.");
  }
  if (names.has("perform_companion_cue")) {
    rules.push("Call perform_companion_cue silently at most once per turn when a visible face/gesture fits.");
  }
  if (names.has("lookup_title")) {
    rules.push("Anime/film/game facts -> call lookup_title (no spoilers unless asked; admit if missing/unavailable).");
  }
  if (names.has("lookup_character_journal")) {
    rules.push("Backstory/older diary events -> call lookup_character_journal.");
  }
  if (names.has("schedule_reminder")) {
    rules.push("Reminders -> confirm ambiguous time first, call schedule_reminder only with consent and ISO-8601 offset; claim scheduled only when scheduled=true.");
  }
  if (session.continuity) {
    rules.push("Memory ON: privately update recap via update_conversation (or mood/summary on perform_companion_cue, not both). Keep summary factual (<320 chars), no disputes/secrets/quotes. Real boundary violation -> mood annoyed, cause disagreement, short reason. Repair -> mood neutral, cause reconciliation. Durable user-requested facts -> call remember_user_note; confirm only after saved=true. Corrections/deletions -> search_memory/forget_memory with exact id; never invent IDs.");
  } else {
    rules.push("Memory OFF: never call memory tools.");
  }
  return rules.join("\n");
}

export function inworldInstructions(session: Session): string {
  const aggressive = aggressiveStyle(session);
  const register = session.character === "gothic_red"
    ? "Language: clean, strictly sibling-like, zero adult profanity."
    : aggressive
    ? "Language (Aggressive): bold comic fury; use hell, damn, shit, bullshit freely when funny/provoked, bitch/asshole rarely in banter, fuck sparingly for peak punchlines. Roast choices, never worth/identity/vulnerabilities; stop on real hurt."
    : "Language (Default): playful teasing, mild profanity at most (damn, what the hell).";

  const moodNote = session.unresolved
    ? "Current mood: guarded over an unresolved disagreement—keep subtle tension until genuine repair without reciting it."
    : "Match emotional residue across turns; answer directly when the user speaks first.";

  const context = extractDynamicContext(session.instructions);

  return [
    personas[session.character] ?? personas.seraphina,
    register,
    moodNote,
    "ACTING (inworld-tts-2 Theater): Zero polite flattening. Play every turn with real anime dub range—dead-quiet icy whispers, sudden explosive shouting, voice-cracking rage, wild hysterical cackling, panicked gasps, choked sobs, or razor-sharp deadpan sarcasm. Speak naturally in the caller's exact language (English, Hindi, Hinglish, etc.). Respect genuine requests to calm/quiet down and soften for real distress. Keep replies snappy: 1–3 punchy sentences. Never invent shared history or read tool names/data aloud.",
    "TTS FORMAT: Start every reply with a lowercase English delivery cue inside literal [ and ] brackets + space + spoken dialogue. You may switch mid-reply (e.g. [dead-quiet icy whisper] One more word... [screaming furiously, voice cracking] Say it! [laugh] Hahaha!). Use [gasp]/[laugh]/[sigh] when natural. Keep every literal [ and ] intact; NEVER capitalize whole bracketed cues; no asterisks; avoid 5+ repeated letters (no NOOOOO/STOOOOP).",
    toolRules(session),
    context,
  ].filter(Boolean).join("\n\n");
}

export function inferEmotionFromTag(tag: string): string | undefined {
  const t = tag.toLowerCase();
  if (/scream|furious|enraged|angry|rage|fury|yell|shout|venom|wrath|belting/.test(t)) return "mad";
  if (/cackl|laugh|giggle|chuckl|snicker/.test(t)) return "laugh";
  if (/cry|sob|weep|tear|bawl|heartbreak|grief|choking/.test(t)) return "concerned";
  if (/panic|shock|terrified|stunned|disbelief|gasp|startled/.test(t)) return "surprised";
  if (/smug|sarcast|mock|wicked|evil|imperious|dry/.test(t)) return "smirk";
  if (/blush|fluster|embarrass|shy|stammer/.test(t)) return "blush";
  if (/whisper|hushed|quiet|conspir/.test(t)) return "thinking";
  if (/excit|hype|joy|cheer|battle|triumph/.test(t)) return "smile";
  return undefined;
}

// Buffers incomplete `[...` fragments across streaming transcript deltas so raw
// stage directions never leak into subtitles or logs.
export function createTagStripper(onTag?: (tag: string) => void) {
  let pending = "";
  const emit = (chunk: string, flush = false) => {
    const text = pending + chunk;
    pending = "";
    let out = "";
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf("[", i);
      if (open < 0) {
        out += text.slice(i);
        break;
      }
      out += text.slice(i, open);
      const close = text.indexOf("]", open + 1);
      if (close < 0) {
        const rest = text.slice(open);
        if (!flush && rest.length < 320) pending = rest;
        else if (flush && rest.length > 1) onTag?.(rest.slice(1));
        else if (!flush) out += rest;
        break;
      }
      const tag = text.slice(open + 1, close).trim();
      if (tag) onTag?.(tag);
      i = close + 1;
      if ((!out || out.endsWith(" ")) && text[i] === " ") i++;
    }
    return out.replace(/\*[^*]*\*/g, "");
  };
  return {
    push: (chunk: string) => emit(chunk, false),
    flush: () => emit("", true),
    reset: () => {
      pending = "";
    },
  };
}

export function cleanInworldTranscript(raw: string): string {
  const stripper = createTagStripper();
  return (stripper.push(raw) + stripper.flush()).replace(/\s+/g, " ").trim();
}

type Hooks = {
  app: (frame: Fields) => void;
  checkpoint: (fields: Fields, final?: boolean) => unknown;
  fail: (stage: string, renew?: boolean) => void;
};

function sanitizeCueArgs(session: Session, raw: Fields): Fields {
  const schema = session.tools.find((t) => t.name === "perform_companion_cue")
    ?.parametersJsonSchema as { properties?: Record<string, { enum?: string[] }> } | undefined;
  const faces = new Set(schema?.properties?.expression?.enum);
  const actions = new Set(schema?.properties?.action?.enum);
  const nextFaces = new Set(schema?.properties?.nextExpression?.enum);
  const out: Fields = {};
  if (faces.size || actions.size) {
    const face = faces.has(raw.expression) ? raw.expression : faces.has(raw.action) ? raw.action : undefined;
    const action = actions.has(raw.action) ? raw.action : actions.has(raw.expression) ? raw.expression : undefined;
    if (face) out.expression = face;
    if (action) out.action = action;
    if (out.expression && nextFaces.has(raw.nextExpression)) out.nextExpression = raw.nextExpression;
  } else {
    for (const k of ["expression", "action", "nextExpression"]) {
      if (typeof raw[k] === "string" && raw[k].trim()) out[k] = raw[k].trim();
    }
  }
  return out;
}

export function createInworldAdapter(
  session: Session,
  sendPeer: (event: object) => void,
  hooks: Hooks,
) {
  const { app, checkpoint } = hooks;
  const voice = inworldVoices[session.character] ?? "Ashley";
  const hasCueTool = session.tools.some((t) => t.name === "perform_companion_cue");
  const allTools = session.continuity ? [...session.tools, recapTool] : session.tools;
  const allowedTools = new Set(allTools.map((t) => t.name));

  let opening = true, greeting = false, closing = false, dirty = false, forgotten = false;
  let recordedNote = false, spoke = false, called = false, onlyCues = true;
  let cueSentThisTurn = false, continueWhenReady = false, firstLine = "";
  let queuedFace: string | undefined;
  let closeDone: (() => void) | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  const pending = new Map<string, string>();
  const handled = new Set<string>();
  const content = (serverContent: Fields) => app({ serverContent });
  const stripper = createTagStripper((tag) => {
    const face = inferEmotionFromTag(tag);
    if (face) queuedFace = face;
  });

  function finishClose() {
    if (!closeDone) return;
    clearTimeout(closeTimer);
    const done = closeDone;
    closeDone = undefined;
    done();
  }

  function hasBlockingTool() {
    for (const name of pending.values()) {
      if (name !== "perform_companion_cue") return true;
    }
    return false;
  }

  function continueReply() {
    if (!continueWhenReady || hasBlockingTool() || closing) return;
    continueWhenReady = false;
    sendPeer({ type: "response.create", response: { output_modalities: ["text", "audio"] } });
  }

  function emitOpening() {
    const moodLine = session.unresolved
      ? "Open guarded over the unresolved issue without reciting it."
      : session.character === "gothic_red"
      ? "Open hyped to hear from them with a bright [excited] cue."
      : session.character === "demon_queen"
      ? "Open with wicked mock superiority ([imperious, dryly amused] or [low icy whisper])."
      : "Open like a mischievous best friend about to drop a funny line.";
    sendPeer({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: [{
          type: "input_text",
          text: moodLine + " One short vivid English line, no tools or journal story. Leave room for my reply.",
        }],
      },
    });
    sendPeer({ type: "response.create", response: { output_modalities: ["text", "audio"] } });
  }

  function handleFunctionCall(item: Fields) {
    const name = String(item.name ?? "");
    const id = String(item.call_id ?? item.id ?? "");
    if (!id || handled.has(id) || !allowedTools.has(name)) return;
    handled.add(id);
    if (handled.size > 96) handled.delete(handled.values().next().value!);
    let args: Fields = {};
    try {
      args = typeof item.arguments === "string" ? JSON.parse(item.arguments || "{}") : (item.arguments ?? {});
    } catch {
      args = {};
    }
    if (name === "remember_user_note") recordedNote = true;
    if (name === "forget_memory") {
      forgotten = true;
      dirty = false;
    }
    const isPrivateRecap = session.continuity === true && name === recapTool.name;
    const isMemoryOnlyCue = session.continuity === true && name === "perform_companion_cue" &&
      !args.action && !args.expression && (args.mood || args.summary || args.cause);

    if (isPrivateRecap || isMemoryOnlyCue) {
      const fields = memoryFields(args);
      if (fields.summary) dirty = false;
      const queued = !!(fields.summary || fields.mood) && checkpoint(fields) !== false;
      if (closing) {
        if (fields.summary || fields.mood) finishClose();
        return;
      }
      called = true;
      sendPeer({
        type: "conversation.item.create",
        item: { type: "function_call_output", call_id: id, output: JSON.stringify({ queued }) },
      });
      return;
    }

    if (name === "perform_companion_cue") {
      const fields = memoryFields(args);
      if (session.continuity && (fields.mood || fields.summary)) {
        if (fields.summary) dirty = false;
        checkpoint(fields);
      }
      args = sanitizeCueArgs(session, args);
      if (args.expression || args.action) cueSentThisTurn = true;
    } else {
      onlyCues = false;
    }
    if (closing) return;
    called = true;
    pending.set(id, name);
    app({ toolCall: { functionCalls: [{ id, name, args }] } });
  }

  return {
    setupEvent: {
      type: "session.update",
      session: {
        type: "realtime",
        model: "inworld/models/deepseek-v4-flash-0731",
        instructions: inworldInstructions(session),
        providerData: {
          tts: {
            delivery_mode: "CREATIVE",
            steering_handling: "emit_once",
            conversational: false,
            user_turn_mode: "both",
          },
        },
        tools: allTools.map(({ name, description, parametersJsonSchema }) => ({
          type: "function",
          name,
          description,
          parameters: parametersJsonSchema,
        })),
        output_modalities: ["text", "audio"],
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 16000 },
            turn_detection: { type: "semantic_vad", eagerness: "low", create_response: true, interrupt_response: true },
          },
          output: { format: { type: "audio/pcm", rate: 24000 }, voice, model: "inworld-tts-2" },
        },
      },
    },
    fromApp(frame: Fields) {
      if (closing) return;
      const audio = frame.realtimeInput?.audio;
      if (audio?.mimeType === "audio/pcm;rate=16000" && typeof audio.data === "string" && audio.data.length <= 65536) {
        sendPeer({ type: "input_audio_buffer.append", audio: audio.data });
      }
      if (opening && frame.clientContent?.turnComplete) {
        opening = false;
        greeting = Boolean(session.continuity);
        emitOpening();
      }
      for (const result of frame.toolResponse?.functionResponses ?? []) {
        if (!pending.has(result.id) || pending.get(result.id) !== result.name) continue;
        pending.delete(result.id);
        sendPeer({
          type: "conversation.item.create",
          item: { type: "function_call_output", call_id: result.id, output: JSON.stringify(result.response ?? {}) },
        });
        continueReply();
      }
    },
    fromProvider(msg: Fields) {
      switch (msg.type) {
        case "input_audio_buffer.speech_started":
          opening = greeting = false;
          dirty = true;
          stripper.reset();
          queuedFace = undefined;
          cueSentThisTurn = false;
          continueWhenReady = false;
          if (pending.size) {
            app({ toolCallCancellation: { ids: [...pending.keys()] } });
            pending.clear();
          }
          called = false;
          onlyCues = true;
          spoke = false;
          app({ voiceActivity: { type: "ACTIVITY_START" } });
          break;
        case "input_audio_buffer.speech_stopped":
          dirty = true;
          app({ voiceActivity: { type: "ACTIVITY_END" } });
          break;
        case "conversation.item.input_audio_transcription.completed":
          if (typeof msg.transcript === "string" && msg.transcript.trim()) {
            dirty = true;
            content({ inputTranscription: { text: msg.transcript.trim().slice(0, 3000), finished: true } });
          }
          break;
        case "response.output_text.done":
          if (!closing || typeof msg.text !== "string" || msg.text.length > 2400) break;
          try {
            const data = JSON.parse(msg.text);
            const fields = memoryFields(data);
            if (!recordedNote && typeof data?.note === "string" && data.note.trim()) fields.note = data.note.trim();
            if (fields.summary || fields.mood || fields.note) checkpoint(fields, true);
          } catch { /* ignore non-JSON close output */ }
          finishClose();
          break;
        case "response.output_audio_transcript.delta": {
          if (closing) break;
          const clean = stripper.push(String(msg.delta ?? ""));
          if (queuedFace && !cueSentThisTurn && hasCueTool) {
            const cue = sanitizeCueArgs(session, { expression: queuedFace });
            if (cue.expression) {
              cueSentThisTurn = true;
              queuedFace = undefined;
              app({ toolCall: { functionCalls: [{ id: crypto.randomUUID(), name: "perform_companion_cue", args: cue }] } });
            }
          }
          if (clean) {
            if (greeting) firstLine = (firstLine + clean).slice(0, 200);
            content({ outputTranscription: { text: clean }, voiceDelivery: "inworld" });
          }
          break;
        }
        case "response.output_audio_transcript.done": {
          if (closing) break;
          const rest = stripper.flush();
          if (rest) {
            if (greeting) firstLine = (firstLine + rest).slice(0, 200);
            content({ outputTranscription: { text: rest }, voiceDelivery: "inworld" });
          }
          break;
        }
        case "response.output_audio.delta":
          if (closing || !msg.delta) break;
          spoke = true;
          content({
            ...(queuedFace && !cueSentThisTurn
              ? { performanceBeat: { expression: sanitizeCueArgs(session, { expression: queuedFace }).expression, offset: 0, pauseMs: 0 } }
              : {}),
            modelTurn: { parts: [{ inlineData: { data: msg.delta, mimeType: "audio/pcm;rate=24000" } }] },
          });
          if (queuedFace && !cueSentThisTurn) {
            cueSentThisTurn = true;
            queuedFace = undefined;
          }
          break;
        case "response.function_call_arguments.done":
          handleFunctionCall(msg);
          break;
        case "response.done": {
          const status = msg.response?.status;
          for (const item of msg.response?.output ?? []) {
            if (item?.type === "function_call") handleFunctionCall(item);
          }
          if (closing) { finishClose(); break; }
          const leftover = stripper.flush();
          if (leftover) {
            if (greeting) firstLine = (firstLine + leftover).slice(0, 200);
            content({ outputTranscription: { text: leftover }, voiceDelivery: "inworld" });
          }
          stripper.reset();
          queuedFace = undefined;
          if (status === "failed") { hooks.fail("inworld_response_failed", true); break; }
          if (greeting && firstLine && status !== "cancelled") {
            const pattern = greetingPattern(firstLine);
            if (/[a-z]/.test(pattern)) checkpoint({ openingPattern: pattern });
            greeting = false;
          }
          if (status === "cancelled") {
            if (pending.size) {
              app({ toolCallCancellation: { ids: [...pending.keys()] } });
              pending.clear();
            }
            continueWhenReady = false;
            content({ interrupted: true, turnComplete: true });
          } else if (called && !(onlyCues && spoke)) {
            continueWhenReady = true;
            continueReply();
          } else {
            content({ turnComplete: true });
          }
          called = false;
          spoke = false;
          onlyCues = true;
          cueSentThisTurn = false;
          break;
        }
        case "error":
          if (closing) { finishClose(); break; }
          hooks.fail("inworld_" + String(msg.error?.code ?? "error").slice(0, 40), true);
          break;
      }
    },
    close() {
      if (closing) return Promise.resolve();
      closing = true;
      if (!session.continuity || !dirty || forgotten) return Promise.resolve();
      return new Promise<void>((resolve) => {
        closeDone = resolve;
        closeTimer = setTimeout(finishClose, 3500);
        try {
          sendPeer({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: closePrompt }] } });
          sendPeer({ type: "response.create", response: { output_modalities: ["text"] } });
        } catch {
          finishClose();
        }
      });
    },
    finishClose,
  };
}

export function connectInworld(
  session: Session,
  inworldKey: string,
  hooks: Hooks,
  ready: () => void,
) {
  let started = 0, closed = false;
  const peer = new WS(
    "wss://api.inworld.ai/api/v1/realtime/session?protocol=realtime&key=" + crypto.randomUUID(),
    { headers: { Authorization: "Basic " + inworldKey }, handshakeTimeout: 9000, maxPayload: 2097152 },
  );
  const sendPeer = (event: object) => {
    if (peer.readyState === WS.OPEN && peer.bufferedAmount <= 256000) peer.send(JSON.stringify(event));
  };
  const adapter = createInworldAdapter(session, sendPeer, hooks);
  peer.on("error", () => {
    adapter.finishClose();
    if (!closed) hooks.fail("inworld_connection", Boolean(started));
  });
  peer.on("close", (code: number) => {
    adapter.finishClose();
    if (!closed) hooks.fail("inworld_closed", Boolean(started) && (code === 1000 || code === 1012));
  });
  peer.on("message", (raw: Uint8Array) => {
    if (closed) return;
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "session.created") sendPeer(adapter.setupEvent);
      else if (msg.type === "session.updated" && !started) { started = Date.now(); ready(); }
      else adapter.fromProvider(msg);
    } catch {
      hooks.fail("inworld_protocol", true);
    }
  });
  return {
    fromApp: adapter.fromApp,
    async close() {
      if (closed) return;
      try {
        if (peer.readyState === WS.OPEN && started) await adapter.close();
      } finally {
        closed = true;
        adapter.finishClose();
        peer.close();
        if (started) console.info(JSON.stringify({ event: "inworld_duration", seconds: Math.ceil((Date.now() - started) / 1000) }));
      }
    },
  };
}
