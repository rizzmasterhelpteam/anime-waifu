(function () {
 "use strict";

 const spokenCommands = {
   dance: ["dance|(?:do|show me) (?:a |your )?dance|dance for me", "踊って(?:ください)?", "नाचो|डांस करो"],
   garden: ["garden|(?:water|tend)(?: the| your)? (?:plants?|garden)|do (?:some )?gardening", "水をあげて", "पौधों को पानी दो"],
   walk: ["walk|walk around|(?:go for|take) a walk", "歩いて(?:ください)?", "चलो|टहलो"],
   jump: ["jump|do (?:(?:a|one) )?(?:(?:little|small|quick) )?jump|hop|show me (?:a|your) jump|jump kar(?:o|iye)", "ジャンプ(?:して|してください)|跳んで(?:ください)?|跳ねて(?:ください)?", "कूदो|कूद जाओ|कूदिए|जंप करो|उछलकर दिखाओ"],
   bow: ["bow|take a bow", "お辞儀(?:して|してください)", "झुको|झुक जाओ|झुकिए"],
   stretch: ["stretch|do a stretch", "伸び(?:をして|をしてください)", "स्ट्रेच करो|स्ट्रेच कीजिए"],
   wing_flare: ["(?:flare|spread|open|show)(?: me)? (?:your |the )?wings", "翼を(?:広げて|広げてください)", "पंख फैलाओ|पंख फैलाइए"],
   wave: ["wave(?: (?:to|at) me)?|give me a wave", "手を振って(?:ください)?", "हाथ हिलाओ|हाथ हिलाइए"],
   nod: ["nod(?: your head)?", "うなずいて(?:ください)?", "सिर हिलाओ|सिर हिलाइए"],
   head_shake: ["shake your head", "首を横に振って(?:ください)?", "सिर ना में हिलाओ"],
   blush: ["blush|show me (?:a|your) blush", "照れて(?:ください)?", "शरमाओ|शरमाइए"],
   smile: ["smile|give me a smile", "笑顔を見せて(?:ください)?", "मुस्कुराओ|मुस्कुराइए"],
   laugh: ["laugh|give me a laugh", "笑って(?:ください)?", "हँसो|हंसो"],
   shy: ["(?:act|look|be) shy", "恥ずかしがって", "शर्माओ"],
   mad: ["(?:get|act|look|be) (?:mad|angry)|show (?:me )?(?:your )?angry (?:face|expression)", "怒って(?:ください)?", "गुस्सा करो"],
   pout: ["pout|(?:act|look) upset", "すねて", "मुंह फुलाओ"],
   surprised: ["(?:act|look|be) surprised", "驚いて", "हैरान हो जाओ"],
   confused: ["(?:act|look|be) confused", "困って", "उलझन दिखाओ"],
   thinking: ["(?:act|look) thoughtful|think", "考えて", "सोचो"],
   eye_roll: ["roll your eyes", "目を回して", "आंखें घुमाओ"],
   wink: ["wink(?: at me)?|give me a wink", "ウインクして", "आंख मारो"],
   ignore: ["ignore me", "無視して", "मुझे अनदेखा करो"],
   turn_away: ["turn (?:away|around)|look away", "横を向いて", "मुड़ जाओ"],
   look_back: ["look back(?: at me)?", "振り返って", "पीछे देखो"],
   fold_arms: ["(?:fold|cross) your arms", "腕を組んで", "बाहें मोड़ो"],
   point: ["point(?: (?:at|to) me)?", "指さして", "इशारा करो"],
   present: ["(?:present|show) (?:yourself|something)", "紹介して", "दिखाओ"],
   victory: ["celebrate|(?:do|show me) (?:a )?(?:victory pose|peace sign)", "喜んで", "जश्न मनाओ"],
   heart_pose: ["(?:make|show|do)(?: me)? (?:a )?heart(?: (?:pose|with your hands))?", "ハートを作って", "दिल बनाओ"],
   tilt: ["tilt your head", "首をかしげて", "सिर झुकाओ"],
   lean_in: ["lean in|listen(?: to me)?", "聞いて", "सुनो"],
   impatient: ["(?:tap|stomp) (?:your )?foot|(?:act|look|be) impatient", "足を鳴らして", "पैर पटककर दिखाओ"],
   reassure: ["(?:reassure|comfort) me|open your arms", "励まして", "मुझे दिलासा दो"],
   clap: ["clap(?: your hands)?|give me a clap", "拍手して", "ताली बजाओ"],
   staff_slam: ["(?:slam|stamp|tap) (?:your |the )?staff", "杖を地面に打ちつけて", "अपनी छड़ी पटको"],
   smirk: ["smirk", "にやりとして", "मुस्कुराकर दिखाओ"],
   proud: ["(?:act|look|be) proud", "誇らしくして", "गर्व दिखाओ"],
   embarrassed: ["(?:act|look|be) embarrassed", "恥ずかしがってください", "शर्मिंदा हो जाओ"],
   neutral: ["(?:relax|reset|normal face)|(?:look|act) normal", "普通にして", "सामान्य हो जाओ"]
 };
 const requestOnly = new Set(["jump", "bow", "stretch", "wing_flare", "heart_pose", "dance", "garden", "walk", "staff_slam"]);
 const explicitExpressions = new Set(["neutral", "blush", "smile", "laugh", "shy", "mad", "pout", "surprised", "confused", "thinking", "wink", "eye_roll", "smirk", "proud", "embarrassed"]);
 const requestTool = "request_avatar_motion";
 const requestPrefix = /^(?:(?:hey|okay|ok)[,\s]+)?(?:(?:seraphina|crimson|riha|demon queen)[,\s]+)?(?:(?:can|could|would|will) you\s+|(?:i want|i'd like) you to\s+)?(?:please[,\s]+)?/i;
 const requestSuffix = /(?:[,\s]+(?:for me|please|once|a little|real quick|right now|now|for a second))+$/i;

 function negatesMotion(text) {
   return /\b(?:don['’]t|do not|never|stop|without|not|no)\b/i.test(text) ||
     /(?:しないで|やめて|ないで|禁止|मत|नहीं)/u.test(text);
 }

 function requestedCue(id, character) {
   if (!Object.hasOwn(spokenCommands, id) || (id === "wing_flare" && character !== "demon_queen")) return null;
   const authored = { impatient:["gothic_red","demon_queen"], reassure:["seraphina"], clap:["gothic_red"], staff_slam:["demon_queen"] };
   if (Object.hasOwn(authored,id) && (!globalThis.WAIFU_REACTIONS || !authored[id].includes(character))) return null;
   return explicitExpressions.has(id) ? {expression:id} : {action:id};
 }

 function directCue(c) {
   if (!c.transcript || Date.now() - c.transcriptAt > 20000) return null;
   const text = c.transcript.normalize("NFKC").toLowerCase().replace(/[’]/g, "'").trim();
   if (negatesMotion(text)) return null;
   const clean = text.replace(/[。！？?!.।]+$/u, "").trim();
   const english = clean.replace(requestPrefix, "").replace(requestSuffix, "").trim();
   const regional = clean.replace(/^(?:お願い[、 ]*|कृपया\s+)/u, "");
   for (const [id, [en, ja, hi]] of Object.entries(spokenCommands)) {
     if (new RegExp("^(?:" + en + ")$").test(english) ||
         new RegExp("^(?:" + ja + "|" + hi + ")$", "u").test(regional)) {
       return requestedCue(id, c.character);
     }
   }
   return null;
 }

 function contextualCue(c) {
   if (!c.transcript || Date.now() - c.transcriptAt > 20000) return null;
   const text = c.transcript.toLowerCase();
   const queen = c.character === "demon_queen";
   if (globalThis.WAIFU_REACTIONS) {
     if (c.character === "seraphina" && /\b(?:i (?:feel|am|was) (?:sad|worried|upset|overwhelmed)|i had a (?:bad|rough) day|i failed)\b/u.test(text)) return {action:"reassure"};
     if (c.character === "gothic_red" && /\b(?:i (?:passed|won|did it|got the job)|good news|we did it)\b/u.test(text)) return {action:"clap",expression:"laugh"};
     if (/\b(?:i (?:feel|am|was) (?:sad|worried|upset|overwhelmed)|i had a (?:bad|rough) day|i failed)\b/u.test(text))
       return queen ? {action:"lean_in",expression:"neutral"} : {action:"nod",expression:"thinking"};
   }
   if (/\b(?:you(?:'re| are| look) (?:so |really |very )?(?:cute|adorable|pretty|beautiful)|i like your (?:voice|smile))\b|かわいい|可愛い|तुम बहुत प्यारी/u.test(text)) {
     if (queen) return { expression:"proud", action:"regal_lift" };
     return { expression:"blush", action:c.character === "gothic_red" ? "tilt" : "nod" };
   }
   if (/\b(?:i (?:passed|won|did it|got the job)|good news|we did it)\b|やった|जीत गया|जीत गई/u.test(text)) {
     return queen ? { expression:"proud", action:"nod" } : { expression:"smile", action:"nod" };
   }
   if (/\b(?:thank you|thanks|i appreciate it)\b|ありがとう|धन्यवाद/u.test(text)) {
     return { expression:queen ? "smirk" : "smile", action:"nod" };
   }
   if (/\b(?:you (?:made me laugh|crack me up)|that's hilarious)\b/u.test(text)) {
     return queen ? { expression:"smirk" } : { expression:"laugh", action:"chuckle" };
   }
   return null;
 }

 function dispatchCue(s, c, cue, provenance, targetTabId) {
   if (session !== s || s.connection !== c) return Promise.resolve({played:false, reason:"call_ended"});
   const timeout = ["dance", "garden"].includes(cue.action) ? 18000 : 2800;
   return deadline(message(s, "WAIFU_AI_ACTION", { ...cue, provenance, targetTabId }), timeout, "AVATAR_TIMEOUT")
     .then(() => ({played:true}), error => {
       if (provenance === "explicit") diagnostic(s, "avatar", error.code || "AVATAR_UNAVAILABLE", c);
       return {played:false, reason:"avatar_unavailable"};
     });
 }

 function dispatchDirectCue(s, c, cue = directCue(c)) {
   if (c.directMotion) return c.directMotion;
   if (!cue) return null;
   clearAvatarCues(c);
   c.motionUsed = true;
   const motion = cue.action === "jump" ? { ...cue, duration:.92 } : cue;
   c.usedSpeechRevision = s.speechRevision;
   c.directMotion = { cue, result:dispatchCue(s, c, motion, "explicit") };
   return c.directMotion;
 }

 const contextualActions = new Set(["nod", "head_shake", "tilt", "lean_in", "chuckle", "victory", "regal_lift", "wave", "fold_arms", "turn_away", "look_back", "point", "present", "ignore", "impatient", "reassure", "clap"]);
 const faceCues = explicitExpressions;

 function clearAvatarCues(c) {
   for (const cancel of c?.cueCancels || []) cancel();
   if (c) c.startCue = null;
 }

 function waitForPlayback(s, c) {
   if (!s.audio) return Promise.resolve(false);
   return new Promise(resolve => {
     let timer;
     let expiry;
     const finish = ready => {
       clearTimeout(timer);
       clearTimeout(expiry);
       c.cueCancels.delete(cancel);
       if (c.startCue === schedule) c.startCue = null;
       resolve(ready);
     };
     const cancel = () => finish(false);
     const schedule = startAt => {
       if (startAt == null) return finish(false);
       if (c.startCue === schedule) c.startCue = null;
       timer = setTimeout(() => finish(session === s && s.connection === c),
         Math.max(0, (startAt - s.audio.currentTime) * 1000));
     };
     c.cueCancels.add(cancel);
     c.startCue = schedule;
     expiry = setTimeout(cancel, (playbackLimitSeconds + 3) * 1000);
   });
 }

 // Older deployed voice schemas still know the common equivalent gestures.
 // If the Android transcript parser already performed the more specific pose,
 // acknowledge that equivalent tool request without playing a second gesture.
 function samePerformedMotion(cue, movement) {
   const performed = cue?.action || cue?.expression;
   if (!performed || !movement) return false;
   if (performed === movement) return true;
   if (!globalThis.WAIFU_REACTIONS) return false;
   const equivalents = {reassure:["present"],clap:["laugh","victory","chuckle"],
     staff_slam:["mad","wing_flare"],impatient:["mad","pout"]};
   return equivalents[performed]?.includes(movement) === true;
 }

 function handleRequestedMotion(s, c, movement) {
   const cue = requestedCue(movement, c.character);
   if (!cue) return {played:false, reason:"unsupported"};
   const sameCue = other => samePerformedMotion(other, movement);
   if (c.directMotion) {
     return sameCue(c.directMotion.cue) ? c.directMotion.result : {played:false, reason:"already_handled"};
   }
   const text = (c.transcript || "") + " " + (c.interimTranscript || "");
   if (negatesMotion(text)) return {played:false, reason:"not_requested"};
   const recognized = directCue(c);
   if (recognized && !sameCue(recognized)) return {played:false, reason:"not_requested"};
   // The blocking tool can understand phrasing outside our exact command list.
   // Require a fresh near-end microphone utterance before accepting that fallback.
   if (!recognized && (!s.lastMicSpeechAt || Date.now() - s.lastMicSpeechAt > 6500 ||
       c.usedSpeechRevision === s.speechRevision)) return {played:false, reason:"not_requested"};
   return dispatchDirectCue(s, c, cue).result;
 }

 async function handleMotionTool(s, c, tool) {
   if (tool.name === requestTool) return handleRequestedMotion(s, c, tool.args?.movement);
   const {action, expression} = tool.args || {};
   const explicit = requestOnly.has(action);
   const cueTool = tool.name === "perform_companion_cue";
   if ((!cueTool && tool.name !== "animate_companion") || (!action && !expression) ||
       (action && !explicit && !contextualActions.has(action)) ||
       (expression && !faceCues.has(expression))) return {played:false};
   if (c.directMotion && samePerformedMotion(c.directMotion.cue, action || expression)) return c.directMotion.result;
   if (c.motionUsed || (explicit && directCue(c)?.action !== action)) return {played:false};
   c.motionUsed = true;
   if (cueTool && (!explicit || expression)) {
     if (s.model === "gemini-live-1" && s.audio) {
       // Live 1 can wait for this response before sending the first audio frame.
       // Acknowledge the queue now and run the gesture when playback starts.
       c.queuedCue = tool.id;
       dispatchOnPlayback(s, c, {action, expression}, tool.id).finally(() => {
         if (c.queuedCue === tool.id) c.queuedCue = null;
       });
       return {queued:true};
     }
     return dispatchOnPlayback(s, c, {action, expression}, tool.id);
   }
   return dispatchCue(s, c, {action, expression}, explicit ? "explicit" : "contextual");
 }

 async function dispatchOnPlayback(s, c, cue, toolId) {
   const playback = waitForPlayback(s, c);
   try {
     const target = await deadline(message(s, "WAIFU_AI_ACTION", {selectTarget:true}), 1500, "AVATAR_TIMEOUT");
     if (!await playback || (toolId && !c.pendingTools.has(toolId) && c.queuedCue !== toolId)) return {played:false};
     return dispatchCue(s, c, cue, "contextual", target.tabId);
   } catch {
     return {played:false};
   }
 }

 function rms(samples){
  let energy=0;
  for(const sample of samples)energy+=sample*sample;
  return Math.sqrt(energy/samples.length);
 }
 function sendMicrophone(s,samples){
  send(s.connection,{realtimeInput:{audio:{data:WAIFU_VOICE_AUDIO.encodePCM(samples),mimeType:'audio/pcm;rate=16000'}}});
 }
 function showListening(s) {
   const now = Date.now();
   if (now - (s.lastListeningCue || 0) < 350) return;
   s.lastListeningCue = now;
   deliver(s, "WAIFU_AI_ACTION", {listening:true, userSpoke:true}).catch(() => {});
 }

 function markMicSpeech(s, now) {
   if (!s.lastMicSpeechAt || now - s.lastMicSpeechAt > 650) {
     s.speechRevision = (s.speechRevision || 0) + 1;
   }
   s.lastMicSpeechAt = now;
   showListening(s);
 }

 function captureMicrophone(s, samples) {
   const now = Date.now();
   const level = rms(samples);
   const speaking = level > Math.max(.013, (s.micFloor || 0) * 2.8);
   if (!s.sources.size && now - (s.playbackEndedAt || 0) > 220) {
     for (const frame of s.bargeFrames || []) sendMicrophone(s, frame);
     s.bargeFrames = null;
     s.listeningFrames = speaking ? Math.min(2, (s.listeningFrames || 0) + 1) : 0;
     if (s.listeningFrames >= 2) markMicSpeech(s, now);
     else if (!speaking) s.micFloor = (s.micFloor || 0) * .96 + level * .04;
     sendMicrophone(s, samples);
     return;
   }

   // The browser's echo cancellation can leave a quieter copy of the reply in
   // the microphone. Require sustained, louder near-end speech to open the gate.
   const aboveEcho = level > Math.max(.034, (s.speakerLevel || 0) * .65);
   if (now < (s.bargeUntil || 0)) {
     if (aboveEcho) {
       s.bargeUntil = now + 320;
       s.lastBargeAt = now;
       markMicSpeech(s, now);
     }
     sendMicrophone(s, aboveEcho ? samples : silentMicrophone(s, samples.length));
     return;
   }
   if (aboveEcho) {
     s.bargeFrames ??= [];
     s.bargeFrames.push(samples);
     if (s.bargeFrames.length >= 3) {
       s.bargeUntil = now + 320;
       s.lastBargeAt = now;
       markMicSpeech(s, now);
       for (const frame of s.bargeFrames) sendMicrophone(s, frame);
       s.bargeFrames = null;
     }
     return;
   }
   s.bargeFrames = null;
   sendMicrophone(s, silentMicrophone(s, samples.length));
 }

 function silentMicrophone(s, length) {
   if (s.silentFrame?.length !== length) s.silentFrame = new Float32Array(length);
   return s.silentFrame;
 }

 const endpoint = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
 const openingStyles = {
   seraphina: 'Call them "bestie" and open with the warmth of an affectionate close friend. Ask an easy question to catch up.',
   gothic_red: "Greet them as their eager little sister. Use your configured form of address, share a playful teaser or ask what they are working on, then give them room to answer.",
   demon_queen: 'Address them as "puny mortal" in a dry, imperious voice. Treat this call as a royal audience and invite them to state their business.'
 };
 const retryLimitMs = 90000;
 const playbackLimitSeconds = 60;
 let session;

 function deliver(s, type, extra = {}) {
   return chrome.runtime.sendMessage({ ...extra, type, intentId: s.id, character: s.character });
 }

 function report(s, state, notice = "", code, retryAt) {
   if (session !== s) return;
   const micReady = Boolean(s.stream?.getAudioTracks().some(track => track.readyState === "live"));
   s.status = { ok: true, state, notice, code, retryAt, micReady, intentId: s.id };
   deliver(s, "WAIFU_OFFSCREEN_STATUS", s.status).catch(() => {});
 }

 function diagnostic(s, stage, code, connection, closeCode) {
   if (session !== s) return;
   deliver(s, "WAIFU_VOICE_DIAGNOSTIC", {
     stage, code, requestId: connection?.requestId, closeCode
   }).catch(() => {});
 }

 async function message(s, type, extra) {
   const result = await deliver(s, type, extra);
   if (!result?.ok) {
     throw Object.assign(Error(result?.error || "Voice service unavailable."), {
       code: result?.code, retryAfter: result?.retryAfter, requestId: result?.requestId
     });
   }
   return result;
 }

 async function deadline(promise, milliseconds, code) {
   let timer;
   try {
     return await Promise.race([
       promise,
       new Promise((_, reject) => {
         timer = setTimeout(() => reject(Object.assign(Error(code), { code })), milliseconds);
       })
     ]);
   } finally {
     clearTimeout(timer);
   }
 }

 function tryConfirmJournalHeard(s, c) {
   const opening = s?.pendingJournalOpening;
   if (!opening || s.journalMarkInFlight || session !== s || s.connection !== c) return;
   const spoken = (c.pendingSpokenCheck?.transcript || c.outputTranscript || "").toLowerCase();
   const playedSec = c.playedDurationSec || 0;
   const drained = Boolean(c.pendingSpokenCheck?.completed || c.turnCompleted) && s.sources.size === 0;
   const doneOrSubstantial = drained || playedSec >= 0.35;
   const terms = Array.isArray(opening.matchTerms) ? opening.matchTerms : [];
   const shared = spoken.trim().length > 0 && terms.some(term => {
     const clean = String(term || "").toLowerCase().trim();
     return clean.length >= 4 && spoken.includes(clean);
   });
   if (playedSec <= 0 || !doneOrSubstantial || !shared) return;
   s.pendingJournalOpening = null;
   s.journalMarkInFlight = true;
   c.pendingSpokenCheck = null;
   deliver(s, "WAIFU_MARK_JOURNAL_HEARD", { entryDate: opening.entryDate })
     .catch(() => { if (session === s && !s.pendingJournalOpening) s.pendingJournalOpening = opening; })
     .finally(() => { if (session === s) s.journalMarkInFlight = false; });
 }

 function clearPlayback(s) {
   clearAvatarCues(s.connection);
   if (s.connection) {
     s.connection.replyAudioStart = s.connection.replyAudioEnd = null;
     s.connection.pendingSpokenCheck = null;
     s.connection.playedDurationSec = 0;
   }
   for (const source of s.sources) {
     source.onended = null;
     try { source.stop(); } catch {}
     source.disconnect();
   }
   s.sources.clear();
   s.nextAudio = 0;
   s.playbackEndedAt = Date.now();
   deliver(s, "WAIFU_AI_ACTION", { mouthOpen: 0 }).catch(() => {});
 }

 function closeAudio(s) {
   clearPlayback(s);
   clearInterval(s.audioMonitor);
   s.audioMonitor = null;
   if (s.capture) {
     s.capture.port.onmessage = null;
     s.capture.onprocessorerror = null;
     s.capture.disconnect();
     s.capture = null;
   }
   s.input?.disconnect();
   s.input = null;
   if (s.audio) {
     s.audio.onstatechange = null;
     s.audio.close().catch(() => {});
     s.audio = null;
   }
 }

 function releaseMicrophone(s) {
   closeAudio(s);
   const stream = s.stream;
   s.stream = null;
   stream?.getTracks().forEach(track => track.stop());
 }

 function disposeConnection(s) {
   const c = s.connection;
   if (!c) return;
   clearAvatarCues(c);
   s.connection = null;
   c.ready = false;
   clearTimeout(c.handshakeTimer);
   clearTimeout(c.renewalTimer);
   c.socket.close();
 }

 function stop() {
   const s = session;
   session = null;
   if (!s) return;
   clearTimeout(s.retryTimer);
   s.pending = null;
   disposeConnection(s);
   releaseMicrophone(s);
 }

 function send(connection, body) {
   if (connection?.socket.readyState !== WebSocket.OPEN) return;
   try { connection.socket.send(JSON.stringify(body)); } catch {}
 }

 function isReplayedAudio(s, c, data, pcm, rate) {
   if (!c || c.replayedReply) return Boolean(c?.replayedReply);
   // Compare audible PCM only. Equal silence packets are normal pauses.
   const audible = pcm.length >= rate * .08 && rms(pcm) > .006;
   if (!audible) {
     c.lastAudioPacket = null;
     return false;
   }
   if (!c.replyLeadSeen) {
     c.replyLeadSeen = true;
     const lead = data.slice(0, Math.floor(rate * .06 * 2 / 3) * 4);
     const previous = s.lastReplyLead;
     const text = c.transcriptFinished ? c.transcript : "";
     if (previous && Date.now() - previous.at < 20000 && previous.lead === lead &&
         previous.rate === rate && previous.speechRevision === s.speechRevision &&
         (!text || text === previous.text)) {
       c.replayedReply = true;
       c.startCue?.(null);
       return true;
     }
     s.lastReplyLead = {lead, rate, text, speechRevision:s.speechRevision, at:Date.now()};
   }
   const repeatedPacket = pcm.length >= rate * .18 && c.lastAudioPacket === data;
   c.lastAudioPacket = data;
   return repeatedPacket;
 }

 function play(s, data, mime) {
   const pcm = WAIFU_VOICE_AUDIO.decodePCM(data);
   if (!pcm.length || !s.audio) return;
   const rate = Number(/rate=(\d+)/.exec(mime)?.[1] || 24000);
   if (rate < 8000 || rate > 48000) throw Error("Unsupported audio rate");
   if (s.nextAudio - s.audio.currentTime > playbackLimitSeconds ||
       isReplayedAudio(s, s.connection, data, pcm, rate)) return;
   const buffer = s.audio.createBuffer(1, pcm.length, rate);
   buffer.copyToChannel(pcm, 0);
   const source = s.audio.createBufferSource();
   source.buffer = buffer;
   source.connect(s.analyser);
   const conn = s.connection;
   const startAt = Math.max(s.audio.currentTime + .015, s.nextAudio);
   s.nextAudio = startAt + buffer.duration;
   s.sources.add(source);
   source.onended = () => {
     source.disconnect();
     s.sources.delete(source);
     if (session === s && conn && s.connection === conn) {
       conn.playedDurationSec = (conn.playedDurationSec || 0) + (buffer.duration || 0);
       tryConfirmJournalHeard(s, conn);
     }
     if (session === s && !s.sources.size) {
       s.playbackEndedAt = Date.now();
       deliver(s, "WAIFU_AI_ACTION", { mouthOpen: 0 }).catch(() => {});
     }
   };
   source.start(startAt);
   if (s.connection) {
     s.connection.replyAudioStart ??= startAt;
     s.connection.replyAudioEnd = s.nextAudio;
     s.connection.startCue?.(startAt);
   }
 }

 async function captureStream(s) {
   if (s.stream) return s.stream;
   let accepted = false;
   const capture = navigator.mediaDevices.getUserMedia({
     audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
     video: false
   });
   try {
     const stream = await deadline(capture, 8000, "MIC_TIMEOUT");
     if (session !== s) return null;
     accepted = true;
     s.stream = stream;
     for (const track of stream.getAudioTracks()) {
       track.addEventListener("ended", () => {
         if (session !== s || s.stream !== stream) return;
         s.pending = null;
         releaseMicrophone(s);
         retryConnection(s, "Microphone disconnected. Reconnecting…", "MIC_ENDED");
       }, { once: true });
     }
     return stream;
   } finally {
     if (!accepted) capture.then(stream => stream.getTracks().forEach(track => track.stop()), () => {});
   }
 }

 function repairAudio(s, audio) {
   if (session !== s || s.audio !== audio || s.repairingAudio || !s.capture) return;
   s.repairingAudio = true;
   diagnostic(s, "audio", "AUDIO_STALLED", s.connection);
   s.pending = null;
   closeAudio(s);
   // Let a pending initialization unwind before trying the same microphone again.
   Promise.resolve(s.audioTask).catch(() => {}).then(() => {
     if (session === s && !s.audio) retryConnection(s, "Restoring microphone audio…", "AUDIO_STALLED");
   }).finally(() => { s.repairingAudio = false; });
 }

 function ensureAudio(s) {
   if (s.audioTask) return s.audioTask;
   if (s.audio && s.capture) return Promise.resolve(true);
   s.audioTask = (async () => {
     let stream;
     try {
       stream = await captureStream(s);
     } catch (error) {
       error.stage = "microphone";
       throw error;
     }
     if (session !== s || !stream) return false;
     const audio = s.audio = new AudioContext({ sampleRate: 16000 });
     await deadline(audio.resume(), 4000, "AUDIO_START_TIMEOUT");
     if (session !== s || s.audio !== audio) return false;
     await deadline(audio.audioWorklet.addModule(chrome.runtime.getURL("popup/voice-capture.js")), 5000, "WORKLET_TIMEOUT");
     if (session !== s || s.audio !== audio) return false;
     if (audio.sampleRate !== 16000) throw Object.assign(Error("Unsupported audio format"), { code: "AUDIO_FORMAT" });

     const analyser = s.analyser = audio.createAnalyser();
     analyser.fftSize = 512;
     // Compress only the speaker output, keeping mouth animation and mic input responsive.
     const compressor = audio.createDynamicsCompressor();
     compressor.threshold.value = -14;
     compressor.knee.value = 6;
     compressor.ratio.value = 8;
     compressor.attack.value = 0.003;
     compressor.release.value = 0.16;
     analyser.connect(compressor);
     compressor.connect(audio.destination);
     const samples = new Float32Array(analyser.fftSize);
     let previous = 0;
     const input = s.input = audio.createMediaStreamSource(stream);
     const capture = s.capture = new AudioWorkletNode(audio, "voice-capture");
     s.lastFrame = Date.now();
     s.nextAudio = 0;
     capture.onprocessorerror = () => repairAudio(s, audio);
     audio.onstatechange = () => {
       if (session === s && s.audio === audio && audio.state !== "running") audio.resume().catch(() => {});
     };
     capture.port.onmessage = ({ data }) => {
       if (session !== s || s.capture !== capture) return;
       s.lastFrame = Date.now();
       const c = s.connection;
       if (!c?.ready || c.socket.readyState !== WebSocket.OPEN) return;
       if (c.socket.bufferedAmount > 128000) {
         c.congestedAt ??= Date.now();
         if (Date.now() - c.congestedAt > 12000) retryConnection(s, "Connection stalled. Reconnecting…", "SOCKET_STALLED");
         return;
       }
       c.congestedAt = null;
       captureMicrophone(s, data);
     };
     input.connect(capture);
     capture.connect(audio.destination);
     s.audioMonitor = setInterval(() => {
       if (session !== s || s.audio !== audio) return;
       if (Date.now() - s.lastFrame > 6000) {
         repairAudio(s, audio);
         return;
       }
       analyser.getFloatTimeDomainData(samples);
       s.speakerLevel = rms(samples);
       const mouth = s.sources.size ? Math.min(1, Math.max(0, (s.speakerLevel - .012) * 8)) : 0;
       if (Math.abs(mouth - previous) < .04 && !(previous && mouth === 0)) return;
       previous = mouth;
       deliver(s, "WAIFU_AI_ACTION", { mouthOpen: mouth }).catch(() => {});
     }, 40);
     return true;
   })().finally(() => { s.audioTask = null; });
   return s.audioTask;
 }

 function pause(s, code, notice, retryAfter) {
   if (session !== s) return;
   clearTimeout(s.retryTimer);
   s.retryTimer = null;
   s.pending = null;
   disposeConnection(s);
   releaseMicrophone(s);
   const retryAt = retryAfter > 0 ? Date.now() + retryAfter * 1000 : undefined;
   report(s, "blocked", notice, code, retryAt);
 }

 function retryConnection(s, notice, code = "CONNECTION_LOST") {
   if (session !== s) return;
   const healthy = s.connection?.readyAt && Date.now() - s.connection.readyAt > 30000;
   if (healthy) {
     s.failures = 0;
     s.retryStarted = null;
   }
   disposeConnection(s);
   report(s, "reconnecting", notice, code);
   if (s.pending || s.retryTimer) return;
   s.retryStarted ??= Date.now();
   const remaining = retryLimitMs - (Date.now() - s.retryStarted);
   if (remaining <= 0) {
     pause(s, code, "Voice is paused after repeated connection failures. Check your connection and retry.");
     return;
   }
   const delay = Math.min(remaining, Math.min(30000, 1000 * 2 ** s.failures++));
   s.retryTimer = setTimeout(() => {
     s.retryTimer = null;
     if (session !== s) return;
     if (navigator.onLine === false) {
       retryConnection(s, "You are offline. Waiting for a connection…", "OFFLINE");
       return;
     }
     connect(s);
   }, delay);
 }

 async function consume(s, c, event) {
   if (session !== s || s.connection !== c) return;
   let data;
   try {
     const text = typeof event.data === "string" ? event.data :
       event.data instanceof ArrayBuffer ? new TextDecoder().decode(event.data) : await event.data.text();
     data = JSON.parse(text);
     if (!data || typeof data !== "object") throw Error("Invalid frame");
   } catch {
     diagnostic(s, "protocol", "INVALID_FRAME", c);
     return;
   }
   if (session !== s || s.connection !== c) return;
   if (data.buddyBalance && c.relay) {
     deliver(s, "WAIFU_VOICE_BALANCE", { balance: data.buddyBalance }).catch(() => {});
     if (data.buddyBalance.exhausted) pause(s, "VOICE_LIMIT", "Your voice time is used up.");
     return;
   }
   if (data.error) {
     diagnostic(s, "socket", "PROVIDER_ERROR", c);
     s.handle = null;
     retryConnection(s, "Gemini interrupted the call. Reconnecting…", "PROVIDER_ERROR");
     return;
   }
   const update = data.sessionResumptionUpdate;
   if (update?.resumable && typeof update.newHandle === "string" &&
       update.newHandle.length <= 900 && update.newHandle) s.handle = update.newHandle;
   if (data.setupComplete && !c.ready) {
     clearTimeout(c.handshakeTimer);
     c.ready = true;
     c.readyAt = Date.now();
     const style = openingStyles[c.character];
     if (!s.hasConnected && style) {
       send(c, {
         clientContent: {
           turns: [{ role: "user", parts: [{
             text: "A new voice call has just started. Speak first with one short, fresh opening, then let the listener answer. Prefer the approved openingId follow-up if available, keeping this speaking style. " + style
           }] }],
           turnComplete: true
         }
       });
     }
     s.hasConnected = true;
     report(s, "on");
   }
   if (data.goAway && !s.pending) {
     // Renew the credential while the existing socket can still finish its reply.
     const seconds = Number.parseFloat(data.goAway.timeLeft);
     c.shutdownAt = Date.now() + (Number.isFinite(seconds) ? Math.max(0, seconds) * 1000 : 0);
     connect(s, true);
   }

   const content = data.serverContent;
   const outText = content?.outputTranscription?.text;
   if (typeof outText === "string" && outText.trim()) {
     const prev = c.outputTranscript || "";
     c.outputTranscript = (outText.startsWith(prev) ? outText : prev + outText).slice(0, 1200);
     tryConfirmJournalHeard(s, c);
   }
   if (content?.interimInputTranscription?.text) {
     c.interimTranscript = String(content.interimInputTranscription.text).slice(0, 500);
     showListening(s);
   }
   if (data.voiceActivity?.type === "ACTIVITY_START") showListening(s);
   const transcription = content?.inputTranscription;
   const text = transcription?.text;
   if (typeof text === "string" && text.trim()) {
     if (c.transcriptFinished || Date.now() - c.transcriptAt > 20000) c.transcript = "";
     const previous = c.transcript || "";
     c.transcript = (text.startsWith(previous) ? text : previous + text).slice(0, 500);
     c.transcriptAt = Date.now();
     c.transcriptFinished = false;
     showListening(s);
   }
   if (transcription?.finished === true) c.transcriptFinished = true;
   if (content?.interrupted) {
     if (!s.sources.size || Date.now() - (s.lastBargeAt || 0) < 1800) {
       clearPlayback(s);
       c.outputTranscript = "";
       c.turnCompleted = false;
       deliver(s, "WAIFU_VOICE_SESSION_INTERRUPT").catch(() => {});
     }
     c.motionUsed = Boolean(c.directMotion);
   }

   // A reply is the utterance boundary when Gemini omits the final marker.
   if (c.transcriptFinished || data.toolCall || content?.modelTurn || content?.turnComplete) {
     dispatchDirectCue(s, c);
   }

   for (const id of data.toolCallCancellation?.ids || []) {
     c.pendingTools.delete(id);
     if (c.queuedCue === id) {
       c.queuedCue = null;
       clearAvatarCues(c);
     }
   }
   for (const tool of data.toolCall?.functionCalls || []) {
     if (!tool.id || c.handledTools.has(tool.id)) continue;
     c.handledTools.add(tool.id);
     if (c.handledTools.size > 64) c.handledTools.delete(c.handledTools.values().next().value);
     c.pendingTools.add(tool.id);
     const journalTool = tool.name === "lookup_character_journal";
     const memoryTool = ["remember_user_note","search_memory","forget_memory","schedule_reminder"].includes(tool.name);
     const writeKey = tool.name === "remember_user_note" ? "memoryWriteUsed" : tool.name === "schedule_reminder" ? "reminderUsed" : null;
     const duplicateWrite = writeKey && c[writeKey];
     if (writeKey) c[writeKey] = true;
     const resultPromise = duplicateWrite ? Promise.resolve({saved:false,error:"Already handled a request of this type this turn."}) : journalTool
       ? deadline(message(s, "WAIFU_LOOKUP_JOURNAL", { args:tool.args }), 4000, "JOURNAL_TIMEOUT")
           .then(({ok,...result}) => result, () => ({ match:null, error:"Journal lookup unavailable" }))
       : memoryTool
       ? deadline(message(s, "WAIFU_SAVE_MEMORY_NOTE", { tool:tool.name, toolId:tool.id, args:tool.args, note:tool.args?.note }), tool.name === "schedule_reminder" ? 10000 : 5000, "MEMORY_TIMEOUT")
           .then(({ok,...result}) => result, () => ({ saved:false, error:tool.name === "schedule_reminder" ? "Reminder scheduling was unavailable; ask the user to check Settings > Reminders." : "Memory unavailable" }))
       : handleMotionTool(s, c, tool);
     resultPromise.then(result => {
       if (session !== s || s.connection !== c || !c.pendingTools.delete(tool.id)) return;
       send(c, { toolResponse: { functionResponses: [
         { id: tool.id, name: tool.name, response: tool.name === requestTool || memoryTool || journalTool ? result : { ...result, scheduling: "SILENT" } }
       ] } });
     }).catch(() => {});
   }
   const audioParts = (content?.modelTurn?.parts || [])
     .filter(part => part.inlineData?.data && part.inlineData.mimeType?.startsWith("audio/pcm"));
   if (audioParts.length && !c.motionUsed) {
     const cue = contextualCue(c);
     if (cue) {
       c.motionUsed = true;
       dispatchOnPlayback(s, c, cue);
     }
   }
   for (const part of audioParts) {
     try { play(s, part.inlineData.data, part.inlineData.mimeType); }
     catch { diagnostic(s, "audio", "INVALID_PCM", c); }
   }
   if (content?.turnComplete) {
     // A tool-only boundary can precede the spoken reply on Live 1.
     if (c.queuedCue && c.startCue && !c.replyAudioEnd) return;
     if (s.pendingJournalOpening && (c.outputTranscript || "").trim()) {
       c.turnCompleted = true;
       c.pendingSpokenCheck = { transcript: c.outputTranscript, completed: true };
       tryConfirmJournalHeard(s, c);
     }
     c.outputTranscript = "";
     c.turnCompleted = false;
     // A late cue can still join speech already buffered for this reply.
     const audibleUntil = s.audio && c.replyAudioEnd - s.audio.currentTime;
     c.startCue?.(audibleUntil > .08 ? Math.max(s.audio.currentTime, c.replyAudioStart) : null);
     c.replyAudioStart = c.replyAudioEnd = null;
     c.replyLeadSeen = c.replayedReply = false;
     c.lastAudioPacket = null;
     c.interimTranscript = "";
     c.motionUsed = false;
     c.memoryWriteUsed = c.reminderUsed = false;
     c.directMotion = null;
     c.transcriptFinished = false;
     c.transcript = "";
   }
 }

 function attachSocket(s, ticket, handle) {
   disposeConnection(s);
   const socket = new WebSocket((ticket.relayUrl || endpoint) + "?access_token=" + encodeURIComponent(ticket.token));
   socket.binaryType = "arraybuffer";
   const c = s.connection = {
     socket, relay: Boolean(ticket.relayUrl), requestId: ticket.requestId, character: s.character,
     attemptedResume: Boolean(handle), ready: false, pendingTools: new Set(), handledTools: new Set(),
     cueCancels: new Set(),
     messages: Promise.resolve()
   };
   const expiresAt = Date.parse(ticket.expiresAt);
   c.renewalTimer = setTimeout(() => {
     if (session === s && s.connection === c) connect(s, true);
   }, Math.max(0, expiresAt - Date.now() - 45000));
   c.handshakeTimer = setTimeout(() => {
     if (session !== s || s.connection !== c) return;
     diagnostic(s, "socket", "HANDSHAKE_TIMEOUT", c);
     if (c.attemptedResume) s.handle = null;
     retryConnection(s, "Voice setup timed out. Reconnecting…", "HANDSHAKE_TIMEOUT");
   }, 15000);
   socket.onopen = () => {
     if (session === s && s.connection === c) {
       send(c, { setup: { model: `models/${ticket.model}`, inputAudioTranscription: {}, generationConfig: { responseModalities: ["AUDIO"] } } });
     }
   };
   socket.onmessage = event => {
     c.messages = c.messages.then(() => consume(s, c, event)).catch(() => {
       diagnostic(s, "protocol", "INVALID_MESSAGE", c);
     });
   };
   socket.onerror = () => {
     if (session === s && s.connection === c) diagnostic(s, "socket", "SOCKET_ERROR", c);
   };
   socket.onclose = event => {
     c.ready = false;
     clearTimeout(c.handshakeTimer);
     clearTimeout(c.renewalTimer);
     c.messages.finally(() => {
       if (session !== s || s.connection !== c) return;
       diagnostic(s, "socket", "SOCKET_CLOSED", c, event.code);
       if ((c.attemptedResume && !c.readyAt) || event.code === 1007 || event.code === 1008) s.handle = null;
       if (c.relay && event.code === 4002) {
         pause(s, "VOICE_LIMIT", "Your voice time is used up.");
         return;
       }
       retryConnection(s, "Voice connection dropped. Reconnecting…", "SOCKET_CLOSED");
     });
   };
 }

 async function connect(s, renewal = false) {
   if (session !== s || s.pending) return;
   const attempt = {};
   s.pending = attempt;
   const current = () => session === s && s.pending === attempt;
   const connecting = s.hasConnected ? "reconnecting" : "starting";
   let stage = "audio";
   try {
     if (navigator.onLine === false) throw Object.assign(Error("Offline"), { code: "OFFLINE" });
     if (!renewal) report(s, connecting, s.stream ? "Connecting to voice…" : "Opening microphone…");
     const audioReady = await ensureAudio(s);
     if (!current()) return;
     if (!audioReady) throw Object.assign(Error("Audio interrupted"), { code: "AUDIO_RESET" });
     if (!renewal) report(s, connecting, "Connecting to voice…");
     const handle = s.handle;
     stage = "ticket";
     const ticket = await deadline(message(s, "CLOUD_VOICE_TOKEN", {
       motionVersion: 4, liveModel: handle ? s.model : "gemini-live-1", resumptionHandle: handle,
       journalVersion: 1, journalReconnect: Boolean(s.hasConnected)
     }), 29000, "TICKET_TIMEOUT");
     if (!current()) return;
     if (!["gemini-live-1", "gemini-3.8-live"].includes(ticket.model) || !ticket.token ||
         !Number.isFinite(Date.parse(ticket.expiresAt)) || Date.parse(ticket.expiresAt) <= Date.now() ||
         (ticket.newSessionExpiresAt && Date.parse(ticket.newSessionExpiresAt) <= Date.now())) {
       throw Object.assign(Error("Invalid voice ticket"), { code: "INVALID_TICKET" });
     }
     stage = "socket";
     if (renewal && s.connection) {
       const c = s.connection;
       const remaining = s.nextAudio - s.audio.currentTime;
       const wait = Math.min(2000, remaining * 1000, c.shutdownAt ? c.shutdownAt - Date.now() - 1000 : 2000);
       if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
       await deadline(c.messages, 1000, "RENEWAL_DRAIN_TIMEOUT").catch(() => {});
       if (!current()) return;
     }
     if (s.hasConnected) report(s, "reconnecting", "Reconnecting voice…");
     // A resumption handle belongs to the model that issued it.
     if (handle && ticket.model !== s.model) {
       s.handle = null;
       s.pending = null;
       return connect(s, renewal);
     }
     s.model = ticket.model;
     if (!s.hasConnected && !renewal && ticket.journalOpening?.entryDate) {
       s.pendingJournalOpening = ticket.journalOpening;
     }
     attachSocket(s, ticket, handle);
     s.pending = null;
   } catch (error) {
     if (!current()) return;
     s.pending = null;
     stage = error.stage || stage;
     const code = error.code || (stage === "microphone" ? error.name : "CONNECTION_FAILED");
     diagnostic(s, stage, code, error);
     if (stage === "microphone" && ["NotAllowedError", "PermissionDeniedError", "SecurityError"].includes(error.name)) {
       releaseMicrophone(s);
       report(s, "permission", "Allow microphone access to use voice.", "MIC_PERMISSION");
       return;
     }
     if (stage === "microphone" && error.name === "NotFoundError") {
       pause(s, "MIC_NOT_FOUND", "Connect a microphone, then retry voice.");
       return;
     }
     if (["AUTH_REQUIRED", "ACCOUNT_REQUIRED", "VOICE_LIMIT", "PROVIDER_LIMIT", "AI_NOT_CONFIGURED"].includes(code)) {
       pause(s, code, error.message, error.retryAfter);
       return;
     }
     if (stage === "audio") closeAudio(s);
     if (renewal && s.connection?.ready) {
       const c = s.connection;
       clearTimeout(c.renewalTimer);
       c.renewalTimer = setTimeout(() => {
         if (session === s && s.connection === c) connect(s, true);
       }, 5000);
       return;
     }
     if (code === "CALL_ENDED") return;
     retryConnection(s, code === "OFFLINE" ? "You are offline. Waiting for a connection…" :
       stage === "microphone" ? "Microphone unavailable. Retrying…" : "Voice could not connect. Retrying…", code);
   }
 }

 function start(intentId, character, restoring) {
   if (!intentId) return;
   if (session?.id !== intentId) {
     stop();
     session = {
       id: intentId, character, hasConnected: Boolean(restoring), sources: new Set(),
       nextAudio: 0, handle: null, failures: 0
     };
   }
   const s = session;
   if (s.character !== character) changeCharacter(s, character);
   else if (!s.pending && !s.connection && !s.retryTimer) {
     s.failures = 0;
     s.retryStarted = null;
     connect(s);
   }
 }

 function changeCharacter(s, character) {
   if (session !== s || s.character === character) return;
   s.character = character;
   s.pendingJournalOpening = null;
   s.journalMarkInFlight = false;
   s.lastReplyLead = null;
   s.lastMicSpeechAt = 0;
   s.pending = null;
   s.handle = null;
   s.failures = 0;
   s.retryStarted = null;
   clearTimeout(s.retryTimer);
   s.retryTimer = null;
   disposeConnection(s);
   clearPlayback(s);
   connect(s);
 }

 chrome.runtime.onMessage.addListener((msg, sender, reply) => {
   if (msg?.type !== "WAIFU_OFFSCREEN_VOICE" || sender.id !== chrome.runtime.id || sender.tab) return;
   if (msg.action === "stop" && (!msg.intentId || session?.id === msg.intentId)) stop();
   if (msg.action === "start") start(msg.intentId, msg.character, msg.restoring);
   if (msg.action === "checkoutPause" && session?.id === msg.intentId) {
     const s = session;
     clearTimeout(s.retryTimer);
     s.retryTimer = null;
     s.pending = null;
     disposeConnection(s);
     releaseMicrophone(s);
     report(s, "checkout", "Voice paused during checkout.");
   }
   if (msg.action === "checkoutResume" && session?.id === msg.intentId && session.status?.state === "checkout") {
     connect(session);
   }
   if (msg.action === "characterChanged" && session?.id === msg.intentId) changeCharacter(session, msg.character);
   reply(session?.status || { ok: true, state: "off" });
 });
 window.addEventListener("pagehide", stop);
 window.addEventListener("offline", () => {
   if (session?.connection) retryConnection(session, "You are offline. Waiting for a connection…", "OFFLINE");
 });
 window.addEventListener("online", () => {
   if (!session?.retryTimer) return;
   const s = session;
   clearTimeout(s.retryTimer);
   s.retryTimer = null;
   connect(s);
 });

})();
