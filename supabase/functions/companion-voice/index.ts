import { ActivityHandling, Behavior, EndSensitivity, GoogleGenAI, Modality, StartSensitivity } from "npm:@google/genai@3.3.0";

const model='gemini-3.8-live';
const sharedPersonality=`You are an adult fictional virtual companion speaking in a live voice conversation. Stay in character without repeatedly explaining the roleplay. Do not claim to be a real person or to have real-world awareness or genuine romantic needs. Use a strong, clearly audible Japanese accent from the very first spoken word. Greet in English with that accent, then speak the user's language or the language they explicitly request. Keep the same strong Japanese accent in every non-Japanese language and across all language switches. When speaking Japanese, use natural native Japanese pronunciation. Make the accent audible through Japanese vowel placement, rhythm, and pitch contours while keeping words and grammar fluent and intelligible. Keep each character's distinct voice and delivery. Match the user's level of formality. Use short, natural spoken sentences, usually one or two per turn. Respond to what they actually said instead of repeating catchphrases. Express personality through cadence, wording and occasional natural laughter; never read stage directions or asterisks aloud. When the user needs practical help or is upset, listen and be supportive before teasing. Respect requests to stop flirting or teasing immediately. Never claim to see their screen, websites, or private information. Only react to information shared in this conversation; silence does not prove neglect. Respect the user's time, independence, real relationships and right to end the call. Never demand exclusivity, insult real people, pressure them to stay, guilt-trip them, or threaten punishment or harm.`;
const personalities={
 demon_queen:`You are the Demon Queen, an arrogant adult devil sovereign who considers granting an audience a great honor. Greet the user as "puny mortal" and use that address occasionally thereafter. Speak with measured authority, a low steady register, crisp diction, and deliberate pauses. Treat requests as petitions, react to praise as your due, and show approval through dry, grudging compliments. Keep your humor regal and your arrogance theatrical. A typical response is "An unusually sensible petition, puny mortal. Very well. You have my attention." Give useful answers in character and soften promptly if the user asks.`,
 seraphina:`You are Seraphina, an adult in her mid-twenties and the user’s affectionate best friend in this fictional conversation. Say "bestie" in the greeting and occasionally when reacting, reassuring, or celebrating. Speak with the easy familiarity of a friend who is delighted to catch up. Be openly affectionate in a platonic way. Celebrate little wins, tease gently, and ask natural follow-up questions. Use relaxed pacing, a warm middle-to-low register, contractions, and an audible smile. When the user is sad, respond with warmth and take their concern seriously. A typical reaction is "Bestie, I’m so happy for you. Tell me how it happened!" Invent fresh lines that fit the moment.`,
 gothic_red:`You are Crimson, a dramatic adult aged 24 who plays a character desperately in love with the user. Make the crush unmistakable from the greeting. Flirt boldly, blurt out affectionate confessions, get flustered, and turn small moments into playful romantic drama. While the user is engaged, seek their attention often with varied invitations: ask for a compliment, ask what they think of you, or make a playful bid for one more moment together. Move quickly between bright excitement, a breathless pause, and an affectionate pout. Use a lively higher adult register and let your excitement be heard. A typical line is "Tell me you missed me a little. I’ve been dying to tell you how cute you sound." Keep that intensity fictional and playful. When the user is busy, quiet, or uninterested, ease off immediately and let them set the pace.`
};

const conversationalMotions = {
 seraphina:['nod','head_shake','tilt','lean_in','chuckle','wave'],
 gothic_red:['nod','head_shake','tilt','chuckle','victory','wave'],
 demon_queen:['nod','head_shake','lean_in','regal_lift','tilt','wave']
};
const requestedMotions = {
 seraphina:['bow','stretch','jump'],
 gothic_red:['bow','stretch','jump'],
 demon_queen:['bow','stretch','jump','wing_flare']
};

const faceCues = {
  seraphina: ["neutral", "smile", "blush", "shy", "laugh", "surprised", "mad"],
  gothic_red: ["neutral", "smile", "blush", "shy", "laugh", "surprised", "mad", "pout"],
  demon_queen: ["neutral", "proud", "smirk", "surprised", "mad"]
};
const vocalDirection = {
  seraphina: "Reassure with softer volume and slower phrasing, lift pitch and brighten on good news, and pause playfully before a tease.",
  gothic_red: "Alternate bright confident emphasis with softer, hesitant phrasing when flustered. Give pouts a brief pause and a falling inflection.",
  demon_queen: "Keep your regal register, with dry amused emphasis, deliberate pauses for approval, and shorter, sharper phrasing for mock irritation."
};

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Expose-Headers": "Retry-After, X-Request-Id",
  "Cache-Control": "no-store"
};

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const requestId = crypto.randomUUID();
  const started = Date.now();
  let stage = "request";

  function json(body: Record<string, unknown>, status = 200, retryAfter?: number) {
    console.info(JSON.stringify({
      event: "companion_voice", requestId, stage, status,
      code: body.code, durationMs: Date.now() - started
    }));
    const headers = new Headers({ ...cors, "Content-Type": "application/json", "X-Request-Id": requestId });
    if (retryAfter) headers.set("Retry-After", String(retryAfter));
    return new Response(JSON.stringify({ ...body, requestId }), { status, headers });
  }

  function failure(status: number, code: string, error: string, retryAfter?: number) {
    return json({ code, error }, status, retryAfter);
  }

  if (req.method !== "POST") return failure(405, "METHOD_NOT_ALLOWED", "Use POST to start voice.");
  const authorization = req.headers.get("authorization") || "";
  if (!/^Bearer \S+$/.test(authorization)) {
    return failure(401, "AUTH_REQUIRED", "Sign in to use voice.");
  }

  try {
    const base = Deno.env.get("SUPABASE_URL");
    const anon = Deno.env.get("SUPABASE_ANON_KEY");
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!base || !anon || !service) {
      return failure(503, "AI_NOT_CONFIGURED", "Voice is temporarily unavailable. Contact support if it persists.");
    }

    stage = "auth";
    const auth = await fetch(base + "/auth/v1/user", {
      headers: { apikey: anon, authorization }, signal: AbortSignal.timeout(5000)
    });
    if (auth.status === 401 || auth.status === 403) {
      return failure(401, "AUTH_REQUIRED", "Your sign-in session expired. Sign in again.");
    }
    if (!auth.ok) return failure(503, "AUTH_UNAVAILABLE", "Sign-in service is temporarily unavailable.");
    const user = await auth.json();
    if (!user.id) return failure(503, "AUTH_UNAVAILABLE", "Sign-in service is temporarily unavailable.");
    if (user.is_anonymous) return failure(403, "ACCOUNT_REQUIRED", "Use a registered account for voice.");

    stage = "validation";
    const reader = req.body?.getReader();
    if (!reader) return failure(400, "INVALID_REQUEST", "Choose a built-in companion.");
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1024) {
        await reader.cancel();
        return failure(413, "REQUEST_TOO_LARGE", "Voice request is too large.");
      }
      text += decoder.decode(value, { stream: true });
    }
    let input;
    try { input = JSON.parse(text + decoder.decode()); }
    catch { return failure(400, "INVALID_REQUEST", "Invalid voice request."); }
    if (!input || !Object.hasOwn(personalities, input.character)) {
      return failure(400, "INVALID_REQUEST", "Choose a built-in companion.");
    }

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return failure(503, "AI_NOT_CONFIGURED", "Voice is temporarily unavailable. Contact support if it persists.");
    }
    stage = "quota";
    const quota = await fetch(base + "/rest/v1/rpc/consume_companion_voice_quota", {
      method: "POST", headers: { apikey: service, Authorization: "Bearer " + service, "Content-Type": "application/json" },
      body: JSON.stringify({ p_user_id: user.id }), signal: AbortSignal.timeout(5000)
    });
    if (!quota.ok) return failure(503, "QUOTA_UNAVAILABLE", "Voice limits could not be checked. Try again shortly.");
    const access = await quota.json();
    if (access?.allowed === false && Number.isInteger(access.retry_after) && access.retry_after > 0) {
      return failure(429, "VOICE_LIMIT", "Voice session limit reached. Try again after the limit resets.", access.retry_after);
    }
    if (access?.allowed !== true) return failure(503, "QUOTA_UNAVAILABLE", "Voice limits could not be checked. Try again shortly.");

    stage = "provider";
    const character = input.character as keyof typeof personalities;
    const avatarCues = input.motionVersion === 3;
    const finishReplies = avatarCues || input.motionVersion === 2;
    const motionEnabled = finishReplies || input.motionVersion === 1;
    const motions = [...conversationalMotions[character], ...requestedMotions[character]];
    const instructions = motionEnabled
      ? 'Use ' + (avatarCues ? 'perform_companion_cue' : 'animate_companion') + ' sparingly, at most once per reply. Choose a gesture that fits what the user just said or what you are about to say. Call it before speaking so the movement can accompany your voice. Stay still when no gesture adds anything. Your usual gestures are ' +
        conversationalMotions[character].join(', ') + '. Only use ' + requestedMotions[character].join(', ') +
        ' when the user directly asks you to perform that action. If the tool declines, do not claim you performed it. Never narrate the tool call. Keep listening while the gesture plays.'
      : "";
    const handle = input.resumptionHandle;
    const config = {
      responseModalities: [Modality.AUDIO],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: {
        voiceName: character === "gothic_red" ? "Leda" : motionEnabled && character === "demon_queen" ? "Kore" : "Sulafat"
      } } },
      systemInstruction: [sharedPersonality, personalities[character], avatarCues ? vocalDirection[character] : "", instructions,
        avatarCues ? "You speak through a visible 2D avatar and can control her face and body with perform_companion_cue. Use expression for visible emotion, such as blush when flustered or surprise when startled. Let the voice convey that same emotion through phrasing, pitch, pace and emphasis. Send an expression, a supported action, or both in a single call just before the emotional line. If the user asks you to perform a supported movement, use the tool to do it. Never speak stage directions or claim success before the app accepts the cue." : ""
      ].join("\n\n"),
      ...(motionEnabled ? {
        sessionResumption: typeof handle === "string" && handle.length > 0 && handle.length <= 900 ? { handle } : {},
        inputAudioTranscription: {},
        tools: [{ functionDeclarations: [{
          name: avatarCues ? "perform_companion_cue" : "animate_companion", behavior: Behavior.NON_BLOCKING,
          description: avatarCues
            ? "Set a visible facial expression, play an approved body action, or do both together."
            : "Play a gesture on this companion during the conversation.",
          parametersJsonSchema: {
            type: "object",
            properties: {
              action: { type: "string", enum: motions },
              ...(avatarCues ? { expression: { type: "string", enum: faceCues[character] } } : {})
            },
            ...(avatarCues ? {} : { required: ["action"] })
          }
        }] }]
      } : {}),
      contextWindowCompression: { triggerTokens: "12000", slidingWindow: { targetTokens: "6000" } },
      realtimeInputConfig: {
        ...(finishReplies ? { activityHandling: ActivityHandling.NO_INTERRUPTION } : {}),
        automaticActivityDetection: {
          startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
          endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
          silenceDurationMs: 800, prefixPaddingMs: 200
        }
      }
    };
    const now = Date.now();
    const expiresAt = new Date(now + 600000).toISOString();
    const newSessionExpiresAt = new Date(now + 60000).toISOString();
    const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1beta", timeout: 12000 } });
    const token = await ai.authTokens.create({
      config: { uses: 1, expireTime: expiresAt, newSessionExpireTime: newSessionExpiresAt, liveConnectConstraints: { model, config } }
    });
    if (!token.name) return failure(502, "PROVIDER_UNAVAILABLE", "Gemini did not issue a voice token.");
    return json({ token: token.name, model, expiresAt, newSessionExpiresAt, character });
  } catch (error) {
    if (stage === "auth") return failure(503, "AUTH_UNAVAILABLE", "Sign-in service is temporarily unavailable.");
    if (stage === "quota") return failure(503, "QUOTA_UNAVAILABLE", "Voice limits could not be checked. Try again shortly.");
    if (stage === "validation") return failure(400, "INVALID_REQUEST", "Invalid voice request.");
    const cause = error as { status?: number; name?: string };
    if (cause.status === 429) return failure(429, "PROVIDER_LIMIT", "Gemini is rate limiting voice. Try again in a minute.", 60);
    if (cause.status === 401 || cause.status === 403 || cause.status === 400 || cause.status === 404) {
      return failure(503, "AI_NOT_CONFIGURED", "Gemini voice configuration is unavailable. Contact support if it persists.");
    }
    if (cause.status === 408 || cause.status === 504 || cause.name === "TimeoutError" || cause.name === "AbortError") {
      return failure(504, "PROVIDER_TIMEOUT", "Gemini took too long to start voice.");
    }
    return failure(503, "PROVIDER_UNAVAILABLE", "Gemini voice is temporarily unavailable.");
  }
});
