"use strict";

function createWaifuVoiceCoordinator({ chrome, getAccount, broadcastToTabs }) {
  const voiceUrl = chrome.runtime.getURL("popup/voice.html");
  const permissionUrl = chrome.runtime.getURL("popup/voice-permission.html");
  const alarmName = "waifu-voice-recovery";
  const states = new Set(["starting", "permission", "on", "reconnecting", "blocked"]);
  let commands = Promise.resolve();
  let creatingDocument;
  let launch;

  function serialize(operation) {
    const task = commands.then(operation);
    commands = task.catch(() => {});
    return task;
  }

  function getState() {
    return chrome.storage.session.get(["voiceIntent", "voiceSnapshot", "voicePermissionTab", "voiceDiagnostics"]);
  }

  async function status() {
    const { voiceSnapshot } = await chrome.storage.session.get("voiceSnapshot");
    return voiceSnapshot || { ok: true, state: "off", revision: 0 };
  }

  async function publish(state, intent, details = {}) {
    const previous = await status();
    const snapshot = {
      ok: true, state, revision: previous.revision + 1, intentId: intent?.id,
      character: intent?.character, notice: details.notice || "", code: details.code,
      retryAt: details.retryAt, micReady: details.micReady === true
    };
    await chrome.storage.session.set({ voiceSnapshot: snapshot });
    const event = { type: "WAIFU_VOICE_STATUS", ...snapshot };
    chrome.runtime.sendMessage(event).catch(() => {});
    broadcastToTabs(event).catch(() => {});
    return snapshot;
  }

  async function command(action, extra = {}) {
    let timer;
    try {
      return await Promise.race([
        chrome.runtime.sendMessage({ type: "WAIFU_OFFSCREEN_VOICE", action, ...extra }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error("Background voice did not respond.")), 3500);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function hasDocument() {
    if (chrome.runtime.getContexts) {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [voiceUrl]
      });
      return contexts.length > 0;
    }
    return (await clients.matchAll({ includeUncontrolled: true })).some(client => client.url === voiceUrl);
  }

  async function ensureDocument() {
    if (!chrome.offscreen) throw Error("This browser does not support background voice.");
    if (creatingDocument) return creatingDocument;
    creatingDocument = (async () => {
      if (await hasDocument()) return;
      await chrome.offscreen.createDocument({
        url: "popup/voice.html", reasons: ["USER_MEDIA"],
        justification: "Capture microphone input for a voice call while the extension popup is closed."
      });
    })().finally(() => { creatingDocument = null; });
    return creatingDocument;
  }

  function isVoiceDocument(sender) {
    return sender.id === chrome.runtime.id && sender.url === voiceUrl && !sender.tab;
  }

  function isCurrent(intent, message) {
    return Boolean(intent && intent.id === message.intentId && intent.character === message.character);
  }

  async function bindAccount(intentId) {
    const account = await getAccount();
    return serialize(async () => {
      const { voiceIntent: intent } = await getState();
      if (intent?.id !== intentId) return false;
      if (!account || (intent.userId && intent.userId !== account.id)) {
        await publish("blocked", intent, {
          code: "AUTH_REQUIRED", notice: "Sign in under Account, then retry voice."
        });
        return false;
      }
      await chrome.storage.session.set({ voiceIntent: { ...intent, userId: account.id } });
      return true;
    });
  }

  function startOwner(intentId, restoring = false) {
    if (launch?.intentId === intentId) return launch.task;
    const entry = { intentId };
    entry.task = (async () => {
      const { voiceIntent, voiceSnapshot } = await getState();
      if (voiceIntent?.id !== intentId) return;
      if ((!voiceIntent.userId || voiceSnapshot?.code === "AUTH_REQUIRED") && !await bindAccount(intentId)) return;
      await ensureDocument();
      await serialize(async () => {
        const { voiceIntent: intent } = await getState();
        if (intent?.id !== intentId) return;
        const deliver = () => command("start", {
          intentId: intent.id, character: intent.character, restoring
        });
        try {
          if (!(await deliver())?.ok) throw Error("Voice document did not respond.");
        } catch {
          // A renderer can disappear between the context check and the message.
          if (await hasDocument()) await chrome.offscreen.closeDocument();
          await ensureDocument();
          if (!(await deliver())?.ok) throw Error("Voice document did not respond.");
        }
      });
    })().catch(error => serialize(async () => {
      const { voiceIntent } = await getState();
      if (voiceIntent?.id === intentId) await publish("blocked", voiceIntent, {
        code: "START_FAILED", notice: error.message === "This browser does not support background voice."
          ? error.message : "Voice could not start. Check your connection, then retry."
      });
    })).finally(() => { if (launch === entry) launch = null; });
    launch = entry;
    return entry.task;
  }

  async function closePermissionTab(tab) {
    if (!tab) return;
    await chrome.storage.session.remove("voicePermissionTab");
    const current = await chrome.tabs.get(tab.id).catch(() => null);
    if ((current?.pendingUrl || current?.url) === permissionUrl) {
      await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }

  async function stopCurrent() {
    const { voiceIntent, voicePermissionTab } = await getState();
    await chrome.storage.session.remove("voiceIntent");
    await chrome.alarms.clear(alarmName);
    try {
      await command("stop", { intentId: voiceIntent?.id });
    } catch {
      if (await hasDocument().catch(() => false)) await chrome.offscreen?.closeDocument().catch(() => {});
    }
    await closePermissionTab(voicePermissionTab);
    return publish("off");
  }

  function stop() {
    return serialize(stopCurrent);
  }

  async function openPermissionTab(intent, existing) {
    if (existing?.intentId === intent.id) {
      const tab = await chrome.tabs.get(existing.id).catch(() => null);
      if ((tab?.pendingUrl || tab?.url) === permissionUrl) {
        await chrome.windows.update(tab.windowId, { focused: true });
        return;
      }
    }
    // A regular extension page lets the browser show its site permission controls.
    const win = await chrome.windows.create({ url: permissionUrl, type: "normal", width: 540, height: 470, focused: true });
    const [tab] = win.tabs?.length ? win.tabs : await chrome.tabs.query({ windowId: win.id });
    if (tab?.id == null) throw Error("The microphone setup page could not open.");
    await chrome.storage.session.set({ voicePermissionTab: { id: tab.id, intentId: intent.id } });
  }

  function control(action) {
    if (action === "status") return status();
    if (action === "stop") return stop();
    return serialize(async () => {
      const { voiceIntent, voiceSnapshot, voicePermissionTab } = await getState();
      const current = voiceSnapshot || { ok: true, state: "off", revision: 0 };
      if (action === "toggle") {
        action = current.state === "permission" ? "allowMic" :
          current.state === "blocked" ? "retry" : voiceIntent ? "stop" : "start";
      }
      if (action === "stop") return stopCurrent();
      if (action === "allowMic" && voiceIntent && current.state === "permission") {
        await openPermissionTab(voiceIntent, voicePermissionTab);
        return current;
      }
      if (action === "retry" && voiceIntent && current.state === "blocked") {
        if (current.retryAt > Date.now()) return current;
        if (current.code === "AUTH_REQUIRED") {
          await chrome.storage.session.set({ voiceIntent: { ...voiceIntent, userId: null } });
        }
        const next = await publish("starting", voiceIntent, { notice: "Connecting to voice…" });
        startOwner(voiceIntent.id);
        return next;
      }
      if (action !== "start" || voiceIntent) return current;
      const { settings } = await chrome.storage.local.get("settings");
      const intent = { id: crypto.randomUUID(), character: characterKey(settings?.activeModel) };
      await chrome.storage.session.set({ voiceIntent: intent });
      await chrome.alarms.create(alarmName, { periodInMinutes: .5 });
      const next = await publish("starting", intent, { notice: "Connecting to voice…" });
      startOwner(intent.id);
      return next;
    });
  }

  function characterKey(key) {
    if (key === "crimson") return "gothic_red";
    return ["seraphina", "gothic_red", "demon_queen"].includes(key) ? key : "seraphina";
  }

  function characterChanged(key) {
    return serialize(async () => {
      const character = characterKey(key);
      const { voiceIntent, voiceSnapshot } = await getState();
      if (!voiceIntent || voiceIntent.character === character) return;
      const intent = { ...voiceIntent, character };
      await chrome.storage.session.set({ voiceIntent: intent });
      await publish(voiceSnapshot.state, intent, voiceSnapshot);
      if (voiceSnapshot.state === "blocked" || voiceSnapshot.state === "permission") return;
      await command("characterChanged", { intentId: intent.id, character }).catch(() => {});
    });
  }

  function permissionGranted(sender) {
    return serialize(async () => {
      const { voiceIntent, voiceSnapshot, voicePermissionTab } = await getState();
      if (sender.id !== chrome.runtime.id || sender.url !== permissionUrl ||
          !voiceIntent || voicePermissionTab?.id !== sender.tab?.id ||
          voicePermissionTab.intentId !== voiceIntent.id || voiceSnapshot?.state !== "permission") {
        return { ok: false, error: "This microphone setup has ended. Start voice from the extension." };
      }
      const next = await publish("starting", voiceIntent, { notice: "Checking background microphone access…" });
      startOwner(voiceIntent.id);
      return next;
    });
  }

  function permissionTabClosed(tabId) {
    return serialize(async () => {
      const { voicePermissionTab } = await getState();
      if (voicePermissionTab?.id === tabId) await stopCurrent();
    });
  }

  function acceptStatus(message, sender) {
    if (!isVoiceDocument(sender) || !states.has(message.state)) return;
    return serialize(async () => {
      const { voiceIntent, voicePermissionTab } = await getState();
      if (!isCurrent(voiceIntent, message)) return;
      await publish(message.state, voiceIntent, message);
      if (message.micReady && voicePermissionTab?.intentId === voiceIntent.id) {
        await closePermissionTab(voicePermissionTab);
      }
    });
  }

  function diagnostic(message, sender) {
    if (!isVoiceDocument(sender)) return;
    return serialize(async () => {
      const { voiceIntent, voiceDiagnostics = [] } = await getState();
      if (!isCurrent(voiceIntent, message)) return;
      if (!["microphone", "audio", "ticket", "socket", "protocol", "avatar"].includes(message.stage)) return;
      const entry = { at: Date.now(), stage: message.stage };
      if (/^[A-Za-z0-9_]{1,48}$/.test(message.code || "")) entry.code = message.code;
      if (/^[a-f0-9-]{36}$/i.test(message.requestId || "")) entry.requestId = message.requestId;
      if (Number.isInteger(message.closeCode)) entry.closeCode = message.closeCode;
      await chrome.storage.session.set({ voiceDiagnostics: [...voiceDiagnostics.slice(-29), entry] });
    });
  }

  async function authorize(message, sender) {
    if (!isVoiceDocument(sender)) return null;
    const { voiceIntent } = await chrome.storage.session.get("voiceIntent");
    return isCurrent(voiceIntent, message) ? voiceIntent : null;
  }

  function recover() {
    return serialize(async () => {
      const { voiceIntent, voiceSnapshot } = await getState();
      if (!voiceIntent || ["permission", "blocked"].includes(voiceSnapshot?.state) || launch?.intentId === voiceIntent.id) return;
      const current = await command("status").catch(() => null);
      if (current?.intentId === voiceIntent.id) return;
      await publish("reconnecting", voiceIntent, { notice: "Restoring the voice connection…" });
      startOwner(voiceIntent.id, true);
    });
  }

  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === alarmName) recover().catch(() => {});
  });
  return { status, control, stop, characterChanged, permissionGranted, permissionTabClosed, acceptStatus, diagnostic, authorize };
}
