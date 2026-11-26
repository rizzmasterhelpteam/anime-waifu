(function () {
 "use strict";

 const requestedActions={
  bow:'bow',stretch:'stretch',jump:'jump',
  wing_flare:'(?:flare|spread|open|show)(?: me)? (?:your |the )?wings'
 };
 function isSpokenRequest(c,action){
  const request=c.transcript?.toLowerCase().replace(/[’]/g,"'").trim()||'';
  if(Date.now()-c.transcriptAt>20000 || /\b(?:don't|do not|never|stop|without|not|no)\b/.test(request))return false;
  const prefix='(?:^|[.!?,]\\s*|\\band\\s+)(?:(?:hey )?(?:seraphina|crimson|demon queen),?\\s+)?(?:(?:can|could|would|will) you\\s+)?(?:please\\s+)?';
  const suffix='(?:\\s+(?:for me|please|once|a little|now))*[.!?]*$';
  if (new RegExp(prefix+requestedActions[action]+suffix).test(request)) return true;
  const command = {
    bow: ["お辞儀(?:して|してください)", "झुको|झुक जाओ|झुकिए"],
    stretch: ["伸び(?:をして|をしてください)", "स्ट्रेच करो|स्ट्रेच कीजिए"],
    jump: ["ジャンプ(?:して|してください)|跳んで(?:ください)?", "कूदो|कूद जाओ|कूदिए"],
    wing_flare: ["翼を(?:広げて|広げてください)", "पंख फैलाओ|पंख फैलाइए"]
  }[action];
  return command?.some(pattern =>
    new RegExp("^(?:お願い[、 ]*|कृपया\\s+)?(?:" + pattern + ")[。！？?!.।]*$").test(request)
  ) === true;
 }
 const contextualActions=new Set(['nod','head_shake','tilt','lean_in','chuckle','victory','regal_lift','wave']);
 const faceCues = new Set(["neutral", "smile", "blush", "shy", "laugh", "surprised", "mad", "pout", "proud", "smirk"]);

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

 async function handleMotionTool(s,c,tool){
  const { action, expression } = tool.args || {};
  const explicit = typeof action === "string" && Object.hasOwn(requestedActions, action);
  const cueTool = tool.name === "perform_companion_cue";
  if ((!cueTool && tool.name !== "animate_companion") || (!action && !expression) ||
      (action && !explicit && !contextualActions.has(action)) ||
      (expression && !faceCues.has(expression))) return {played:false};
  if(c.motionUsed||(explicit&&!isSpokenRequest(c,action)))return {played:false};
  c.motionUsed=true;
  try{
   const synchronized = cueTool && (!explicit || Boolean(expression));
   let target;
   if (synchronized) {
     const playback = waitForPlayback(s, c);
     target = await deadline(message(s, "WAIFU_AI_ACTION", { selectTarget: true }), 1500, "AVATAR_TIMEOUT");
     if (!await playback || session !== s || s.connection !== c || !c.pendingTools.has(tool.id)) return {played:false};
   }
   let timeout;
   try {
    await Promise.race([
     message(s,'WAIFU_AI_ACTION',{action, expression, targetTabId: target?.tabId, provenance:explicit?'explicit':'contextual'}),
     new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Animation timed out')),1500);})
    ]);
   } finally {clearTimeout(timeout);}
   return {played:true};
  }catch{return {played:false};}
 }

 function rms(samples){
  let energy=0;
  for(const sample of samples)energy+=sample*sample;
  return Math.sqrt(energy/samples.length);
 }
 function sendMicrophone(s,samples){
  send(s.connection,{realtimeInput:{audio:{data:WAIFU_VOICE_AUDIO.encodePCM(samples),mimeType:'audio/pcm;rate=16000'}}});
 }
 function captureMicrophone(s,samples){
  if(!s.sources.size && Date.now()-(s.playbackEndedAt||0)>160){
   s.bargeCandidate=null;
   sendMicrophone(s,samples);
   return;
  }
  // Echo cancellation leaves some speaker audio behind. Require sustained near-field
  // speech during playback, keeping the first qualifying frame as speech pre-roll.
  const now=Date.now();
  if(now<(s.bargeUntil||0)){
   if(rms(samples)>.022){
    s.bargeUntil=now+450;
    s.lastBargeAt=now;
   }
   sendMicrophone(s,samples);
   return;
  }
  if(rms(samples)>Math.max(.027,(s.speakerLevel||0)*.24)){
   if(s.bargeCandidate){
    s.bargeUntil=now+450;
    s.lastBargeAt=now;
    sendMicrophone(s,s.bargeCandidate);
    sendMicrophone(s,samples);
    s.bargeCandidate=null;
   }else s.bargeCandidate=samples;
   return;
  }
  s.bargeCandidate=null;
  if(!s.silentFrame||s.silentFrame.length!==samples.length)s.silentFrame=new Float32Array(samples.length);
  sendMicrophone(s,s.silentFrame);
 }

 const endpoint = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
 const openingStyles = {
   seraphina: 'Call them "bestie" and open with the warmth of an affectionate close friend. Ask an easy question to catch up.',
   gothic_red: 'Start with a playful, romantic pout in the spirit of "Why aren’t you talking to me? Come on, talk to me… I want to hear your voice." Sound eager and flustered, then pause for an answer.',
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

 function clearPlayback(s) {
   clearAvatarCues(s.connection);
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

 function play(s, data, mime) {
   const pcm = WAIFU_VOICE_AUDIO.decodePCM(data);
   if (!pcm.length || !s.audio) return;
   const rate = Number(/rate=(\d+)/.exec(mime)?.[1] || 24000);
   if (rate < 8000 || rate > 48000) throw Error("Unsupported audio rate");
   if (s.nextAudio - s.audio.currentTime > playbackLimitSeconds) return;
   const buffer = s.audio.createBuffer(1, pcm.length, rate);
   buffer.copyToChannel(pcm, 0);
   const source = s.audio.createBufferSource();
   source.buffer = buffer;
   source.connect(s.analyser);
   const startAt = Math.max(s.audio.currentTime + .015, s.nextAudio);
   s.nextAudio = startAt + buffer.duration;
   s.sources.add(source);
   source.onended = () => {
     source.disconnect();
     s.sources.delete(source);
     if (session === s && !s.sources.size) {
       s.playbackEndedAt = Date.now();
       deliver(s, "WAIFU_AI_ACTION", { mouthOpen: 0 }).catch(() => {});
     }
   };
   source.start(startAt);
   s.connection?.startCue?.(startAt);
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
     analyser.connect(audio.destination);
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
             text: "A new voice call has just started. Speak first with one short, fresh opening, then let the listener answer. " + style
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
   const text = content?.inputTranscription?.text;
   if (typeof text === "string" && text.trim()) {
     if (c.transcriptFinished || Date.now() - c.transcriptAt > 20000) c.transcript = "";
     c.transcript = ((c.transcript || "") + text).slice(-500);
     c.transcriptAt = Date.now();
     c.transcriptFinished = content.inputTranscription.finished === true;
     deliver(s, "WAIFU_AI_ACTION", { userSpoke: true }).catch(() => {});
   }
   if (content?.interrupted) {
     if (!s.sources.size || Date.now() - (s.lastBargeAt || 0) < 1800) {
       clearPlayback(s);
       deliver(s, "WAIFU_VOICE_SESSION_INTERRUPT").catch(() => {});
     }
     c.motionUsed = false;
   }

   for (const id of data.toolCallCancellation?.ids || []) c.pendingTools.delete(id);
   for (const tool of data.toolCall?.functionCalls || []) {
     c.pendingTools.add(tool.id);
     handleMotionTool(s, c, tool).then(result => {
       if (session !== s || s.connection !== c || !c.pendingTools.delete(tool.id)) return;
       send(c, { toolResponse: { functionResponses: [
         { id: tool.id, name: tool.name, response: { ...result, scheduling: "SILENT" } }
       ] } });
     }).catch(() => {});
   }
   for (const part of content?.modelTurn?.parts || []) {
     if (!part.inlineData?.data || !part.inlineData.mimeType?.startsWith("audio/pcm")) continue;
     try { play(s, part.inlineData.data, part.inlineData.mimeType); }
     catch { diagnostic(s, "audio", "INVALID_PCM", c); }
   }
   if (content?.turnComplete) {
     c.startCue?.(null);
     c.motionUsed = false;
     c.transcript = "";
   }
 }

 function attachSocket(s, ticket, handle) {
   disposeConnection(s);
   const socket = new WebSocket(endpoint + "?access_token=" + encodeURIComponent(ticket.token));
   socket.binaryType = "arraybuffer";
   const c = s.connection = {
     socket, requestId: ticket.requestId, character: s.character,
     attemptedResume: Boolean(handle), ready: false, pendingTools: new Set(),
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
       send(c, { setup: { model: "models/gemini-3.8-live", generationConfig: { responseModalities: ["AUDIO"] } } });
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
       motionVersion: 3, resumptionHandle: handle
     }), 29000, "TICKET_TIMEOUT");
     if (!current()) return;
     if (ticket.model !== "gemini-3.8-live" || !ticket.token ||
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
