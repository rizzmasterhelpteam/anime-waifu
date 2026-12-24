"use strict";

importScripts("shared/defaults.js", "shared/voice-action-catalog.js", "shared/model-store.js", "shared/cloud-config.js", "vendor/auth-bundle.js", "shared/cloud-service.js", "shared/voice-coordinator.js");

const { DEFAULT_SETTINGS, DEFAULT_TIMER, DEFAULT_STATS, ALL_SPRITE_FILES, normalizeMotionQuotes } = globalThis.WAIFU_SHARED;
const WAIFU_MODEL_STORE = globalThis.WAIFU_MODEL_STORE;

let spriteCaches = {};
let modelCache = { key: null, promise: null };
let settingsWrites = Promise.resolve();
let timerAndAlertWrites = Promise.resolve();
const runtimeLoads = new Map();

function updateTimerOrAlerts(operation) {
  const task = timerAndAlertWrites.then(operation);
  timerAndAlertWrites = task.catch(() => {});
  return task;
}

function updateSettings(patch) {
  const task = settingsWrites.then(async () => {
    const data = await chrome.storage.local.get("settings");
    const settings = mergeSettings({ ...(data.settings || {}), ...patch });
    await chrome.storage.local.set({ settings });
    return settings;
  });
  settingsWrites = task.catch(() => {});
  return task;
}

async function ensureCompanion(tabId, documentId, mode, retry = false) {
  const target = documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [0] };
  if (!globalThis.WAIFU_SHARED.ENABLE_3D_MODELS) mode = "2d";
  const key = `${tabId}:${documentId || "main"}:${mode}`;
  if (runtimeLoads.has(key)) return runtimeLoads.get(key);
  const task = (async () => {
    const [probe] = await chrome.scripting.executeScript({ target, func: () => ({
      mounted: Boolean(window.__waifuCompanionMounted), vrm: Boolean(window.WaifuVrmAnimator),
      shared: Boolean(window.WAIFU_SHARED), sprites: Boolean(window.WaifuMeshAnimator),
      voiceCatalog: Boolean(window.WAIFU_VOICE_ACTIONS)
    }) });
    const state = probe.result || {};
    const files = [];
    if (!state.shared) files.push("shared/defaults.js");
    if (!state.voiceCatalog) files.push("shared/voice-action-catalog.js");
    if (!state.sprites) files.push("shared/dance-player.js", "shared/garden-sequence.js", "content/animator.js");
    if (mode === "3d" && !state.vrm) files.push("vendor/vrm-bundle.js", "content/secondary-motion.js", "content/authored-motion.js", "content/vrm-animator.js");
    if (!state.mounted) files.push("content/companion.js");
    if (files.length) await chrome.scripting.executeScript({ target, files, injectImmediately: true });
    if (state.mounted) await chrome.scripting.executeScript({ target, func: retry => window.WAIFU_REFRESH_RENDERER?.(retry), args: [retry] });
    return { ok: true };
  })();
  runtimeLoads.set(key, task);
  try { return await task; } finally { runtimeLoads.delete(key); }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(""));
}

async function getEncodedSprites(modelKey = "seraphina") {
  const isCrimson = modelKey === "gothic_red" || modelKey === "crimson";
  const cacheKey = modelKey === "demon_queen" ? modelKey : isCrimson ? "gothic_red" : "seraphina";
  if (!spriteCaches[cacheKey]) {
    spriteCaches[cacheKey] = (async () => {
      const spriteFiles = globalThis.WAIFU_SHARED?.getSpriteFiles
        ? globalThis.WAIFU_SHARED.getSpriteFiles(cacheKey)
        : ALL_SPRITE_FILES;
      const entries = await Promise.all(
        Object.entries(spriteFiles || {}).map(async ([key, relPath]) => {
          const url = chrome.runtime.getURL(relPath);
          const resp = await fetch(url);
          if (!resp.ok) throw new Error(`Failed to fetch sprite ${relPath}: ${resp.status}`);
          const buf = await resp.arrayBuffer();
          return [key, arrayBufferToBase64(buf)];
        })
      );
      return Object.fromEntries(entries);
    })().catch((err) => {
      delete spriteCaches[cacheKey];
      throw err;
    });
  }
  return spriteCaches[cacheKey];
}

const ALARM_END = "waifu_timer_end";
const ALARM_BADGE = "waifu_timer_badge";
const ALARM_WELLNESS = "waifu_wellness_tick";

function todayDateKey() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function normalizeStats(raw) {
  const today = todayDateKey();
  if (!raw || raw.dateKey !== today) {
    return {
      ...DEFAULT_STATS,
      dateKey: today,
      cheerCount: Number(raw?.cheerCount) || 0
    };
  }
  return {
    ...DEFAULT_STATS,
    ...raw,
    dateKey: today
  };
}

async function syncWellnessAlarm(settings) {
  await chrome.alarms.clear(ALARM_WELLNESS);
  if (settings && settings.enabled !== false && settings.wellnessReminder !== false) {
    await chrome.alarms.create(ALARM_WELLNESS, { periodInMinutes: 30 });
  }
}

function mergeDefaults(defaults, existing) {
  const out = { ...defaults };
  if (existing && typeof existing === "object") {
    for (const key of Object.keys(existing)) {
      if (
        existing[key] &&
        typeof existing[key] === "object" &&
        !Array.isArray(existing[key]) &&
        defaults[key] &&
        typeof defaults[key] === "object" &&
        !Array.isArray(defaults[key])
      ) {
        out[key] = mergeDefaults(defaults[key], existing[key]);
      } else {
        out[key] = existing[key];
      }
    }
  }
  return out;
}

function normalizePendingAlerts(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== "object") continue;
    const label = String(entry.label || "").trim();
    if (!label) continue;
    out[String(k)] = {
      tabId: entry.tabId ?? Number(k),
      appId: String(entry.appId || "custom"),
      label,
      title: String(entry.title || "").slice(0, 300),
      mode: entry.mode === "ai_stream" ? "ai_stream" : "title_count",
      count: Math.max(1, Number(entry.count) || 1),
      updatedAt: Number(entry.updatedAt) || Date.now()
    };
  }
  return out;
}

function summarizePendingAlerts(pendingObj) {
  const list = Object.values(pendingObj || {}).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  let totalItems = 0;
  for (const item of list) {
    totalItems += item.mode === "title_count" ? Math.max(1, Number(item.count) || 1) : 1;
  }
  return {
    pendingList: list,
    tabCount: list.length,
    totalCount: totalItems
  };
}

async function syncAlertBadge(timer, pendingObj) {
  if (!chrome.action?.setBadgeText) return;
  if (timer && timer.status !== "idle") return;
  const { tabCount } = summarizePendingAlerts(pendingObj);
  if (tabCount > 0) {
    await chrome.action.setBadgeText({ text: tabCount > 99 ? "99+" : String(tabCount) }).catch(() => {});
    if (chrome.action.setBadgeBackgroundColor) {
      await chrome.action.setBadgeBackgroundColor({ color: "#ec4899" }).catch(() => {});
    }
  } else {
    await chrome.action.setBadgeText({ text: "" }).catch(() => {});
  }
}

function mergeSettings(existing) {
  const out = mergeDefaults(DEFAULT_SETTINGS, existing);
  if (!globalThis.WAIFU_SHARED.ENABLE_3D_MODELS) out.renderMode = "2d";
  out.interactionFrequency=out.interactionFrequency==='quiet'?'quiet':'playful';
  out.motionQuotes = normalizeMotionQuotes(out.motionQuotes, existing?.customQuotes);
  out.crimsonAddress = WAIFU_SHARED.normalizeCrimsonAddress(out.crimsonAddress);
  delete out.customQuotes;
  return out;
}

async function ensureInitialized() {
  const data = await chrome.storage.local.get(["settings", "timer", "stats"]);
  const settings = mergeSettings(data.settings);
  // Built-in assets ship with this package. Do not download a whole VRM at startup.
  const timer = mergeDefaults(DEFAULT_TIMER, data.timer);
  const stats = normalizeStats(data.stats);
  await chrome.storage.local.set({ settings, timer, stats });
  await syncBadgeAndAlarms(timer);
  await syncWellnessAlarm(settings);
  return { settings, timer, stats };
}

async function syncBadgeAndAlarms(timer) {
  await chrome.alarms.clear(ALARM_END);
  await chrome.alarms.clear(ALARM_BADGE);

  if (timer.status === "running" && timer.targetEndMs) {
    const msLeft = Math.max(0, timer.targetEndMs - Date.now());
    if (msLeft === 0) {
      await handleTimerFinish();
      return;
    }
    await chrome.alarms.create(ALARM_END, { when: timer.targetEndMs });
    await chrome.alarms.create(ALARM_BADGE, { periodInMinutes: 1 });

    const minsLeft = Math.max(1, Math.ceil(msLeft / 60000));
    await chrome.action.setBadgeText({ text: `${minsLeft}m` });
    await chrome.action.setBadgeBackgroundColor({
      color: timer.phase === "focus" ? "#7C5CFF" : "#C9A45C"
    });
  } else if (timer.status === "paused") {
    const minsLeft = Math.max(1, Math.ceil((timer.remainingSeconds || 0) / 60));
    await chrome.action.setBadgeText({ text: `${minsLeft}p` });
    await chrome.action.setBadgeBackgroundColor({ color: "#5E1D39" });
  } else {
    await chrome.action.setBadgeText({ text: "" });
  }
}

async function broadcastToTabs(payload) {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id && tab.url && (tab.url.startsWith("http://") || tab.url.startsWith("https://"))) {
        chrome.tabs.sendMessage(tab.id, payload).catch(() => {});
      }
    }
  } catch {
    // Ignore tabs without active receiver
  }
}

async function sendToActiveTab(payload) {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    for (const tab of tabs) {
      if (tab.id && tab.url && (tab.url.startsWith("http://") || tab.url.startsWith("https://"))) {
        chrome.tabs.sendMessage(tab.id, payload).catch(() => {});
      }
    }
  } catch {
    // Ignore restricted tabs
  }
}

async function handleTimerFinish() {
  const data = await chrome.storage.local.get(["timer", "stats"]);
  const timer = data.timer;
  if (!timer || timer.status !== "running" || !timer.targetEndMs || timer.targetEndMs > Date.now()) return;

  const finishedPhase = timer.phase;
  const nextPhase = finishedPhase === "focus" ? "break" : "focus";
  const nextMinutes = nextPhase === "focus" ? timer.focusMinutes : timer.breakMinutes;

  const updated = {
    ...timer,
    status: "idle",
    phase: nextPhase,
    remainingSeconds: nextMinutes * 60,
    targetEndMs: null
  };

  let stats = normalizeStats(data.stats);
  if (finishedPhase === "focus") {
    stats = {
      ...stats,
      focusSessionsToday: (Number(stats.focusSessionsToday) || 0) + 1
    };
  }

  await chrome.storage.local.set({ timer: updated, stats });
  await syncBadgeAndAlarms(updated);

  await chrome.action.setBadgeText({ text: finishedPhase === "focus" ? "DONE" : "GO" });
  await chrome.action.setBadgeBackgroundColor({ color: "#C9A45C" });

  await broadcastToTabs({
    type: "WAIFU_TIMER_EVENT",
    event: finishedPhase === "focus" ? "focus_complete" : "break_complete",
    timer: updated,
    stats
  });
}

chrome.runtime.onInstalled.addListener(() => {
  updateTimerOrAlerts(ensureInitialized).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  updateTimerOrAlerts(ensureInitialized).catch(() => {});
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_END) {
    await updateTimerOrAlerts(handleTimerFinish);
  } else if (alarm.name === ALARM_BADGE) {
    await updateTimerOrAlerts(async () => {
      const { timer } = await chrome.storage.local.get(["timer"]);
      if (timer && timer.status === "running" && timer.targetEndMs) {
        const msLeft = timer.targetEndMs - Date.now();
        if (msLeft <= 0) {
          await handleTimerFinish();
        } else {
          const minsLeft = Math.max(1, Math.ceil(msLeft / 60000));
          await chrome.action.setBadgeText({ text: `${minsLeft}m` });
        }
      }
    });
  } else if (alarm.name === ALARM_WELLNESS) {
    const data = await chrome.storage.local.get(["settings", "timer"]);
    const settings = mergeSettings(data.settings);
    const timer = mergeDefaults(DEFAULT_TIMER, data.timer);
    if (settings.enabled !== false && settings.wellnessReminder !== false && timer.status !== "running") {
      await sendToActiveTab({ type: "WAIFU_WELLNESS_REMINDER" });
    }
  }
});

if (chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings?.newValue) {
      const old = mergeSettings(changes.settings.oldValue);
      const next = mergeSettings(changes.settings.newValue);
      if (old.enabled !== next.enabled || old.wellnessReminder !== next.wellnessReminder) syncWellnessAlarm(next);
    }
  });
}

const voice = createWaifuVoiceCoordinator({
  chrome, broadcastToTabs,
  getAccount: async () => (await WAIFU_CLOUD.handle({ type: "CLOUD_STATUS" })).user
});

async function routeVoiceCue(msg, sender) {
  const activeTab = async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  const tab = await activeTab();
  const unavailable = { ok: false, code: "AVATAR_HIDDEN", error: "Open a tab with the companion visible." };
  if (tab?.id == null || !/^https?:\/\//i.test(tab.url || "")) return unavailable;
  if (msg.selectTarget) return { ok: true, tabId: tab.id };
  if (msg.targetTabId != null && msg.targetTabId !== tab.id) return unavailable;

  const discrete = Boolean(msg.action || msg.expression);
  const send = async () => {
    const snapshot = discrete || msg.listening ? await voice.status() : null;
    const voiceSnapshot = snapshot?.intentId === msg.intentId && snapshot?.character === msg.character
      ? snapshot : undefined;
    return chrome.tabs.sendMessage(tab.id, { ...msg, voiceSnapshot }, { frameId: 0 }).catch(() => null);
  };
  let result = await send();
  if (!discrete || (result && result.code !== "AVATAR_LOADING")) return result || unavailable;
  // During the mount or a model switch the action must wait for a drawable avatar.
  if (!result) {
    const ping = await chrome.tabs.sendMessage(tab.id, { type: "WAIFU_PING" }, { frameId: 0 }).catch(() => null);
    if (!ping) {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: ["content/bootstrap.js"] })
        .catch(() => {});
    } else if (!ping.enabled) {
      return unavailable;
    }
  }
  for (let attempt = 0; attempt < 14; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 105));
    const active = await activeTab();
    if (active?.id !== tab.id || active.url !== tab.url || !await voice.authorize(msg, sender)) return unavailable;
    result = await send();
    if (result && result.code !== "AVATAR_LOADING") return result;
  }
  return result || unavailable;
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.settings) return;
  const previous = changes.settings.oldValue?.activeModel;
  const character = changes.settings.newValue?.activeModel;
  if (previous !== character) voice.characterChanged(character).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;
  if (msg.type === "WAIFU_VOICE_CONTROL" || msg.type === "WAIFU_MIC_PERMISSION_GRANTED" ||
      msg.type === "WAIFU_OFFSCREEN_STATUS" || msg.type === "WAIFU_VOICE_DIAGNOSTIC") {
    if (sender.id !== chrome.runtime.id) return false;
    const task = msg.type === "WAIFU_VOICE_CONTROL" ? voice.control(msg.action) :
      msg.type === "WAIFU_MIC_PERMISSION_GRANTED" ? voice.permissionGranted(sender) :
      msg.type === "WAIFU_OFFSCREEN_STATUS" ? voice.acceptStatus(msg, sender) : voice.diagnostic(msg, sender);
    if (!task) return false;
    task.then(result => sendResponse(result || { ok: true }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  (async () => {
    if (["GET_WATCHED_TABS", "SET_WATCHED_TAB", "IS_TAB_WATCHED", "OPEN_WATCHED_TAB"].includes(msg.type)) {
      try {
        const watched = (await chrome.storage.session.get("watchedTabs")).watchedTabs || {};
        const id = msg.tabId;
        if (msg.type === "IS_TAB_WATCHED") {
          sendResponse({ ok: true, watched: Boolean(watched[sender.tab?.id]) });
        } else if (msg.type === "GET_WATCHED_TABS") {
          sendResponse({ ok: true, watched: Object.keys(watched).map(Number) });
        } else if (msg.type === "SET_WATCHED_TAB") {
          if (sender.url !== chrome.runtime.getURL("popup/popup.html") || !Number.isInteger(id)) throw Error("Choose a tab from Notifications.");
          await updateTimerOrAlerts(async () => {
            const tab = await chrome.tabs.get(id);
            if (msg.watched && !/^https?:\/\//i.test(tab.url || "")) throw Error("Choose a regular web tab.");
            const fresh = (await chrome.storage.session.get("watchedTabs")).watchedTabs || {};
            if (msg.watched) fresh[id] = true;
            else delete fresh[id];
            await chrome.storage.session.set({ watchedTabs: fresh });
          });
          await chrome.tabs.sendMessage(id, { type: "WATCHED_TAB_CHANGED", watched: Boolean(msg.watched) }).catch(() => {});
          sendResponse({ ok: true });
        } else {
          if (!watched[id]) throw Error("This tab is no longer watched.");
          const tab = await chrome.tabs.get(id);
          await chrome.tabs.update(id, { active: true });
          await chrome.windows.update(tab.windowId, { focused: true });
          sendResponse({ ok: true });
        }
      } catch (error) {
        sendResponse({ ok: false, error: error.message || "That tab is unavailable." });
      }
      return;
    }
    if (typeof msg.type === 'string' && msg.type.startsWith('CLOUD_')) {
      if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('popup/'))) {
        sendResponse({ok:false,error:'Open the extension dashboard to use account features'});return;
      }
      try {
        if (msg.type === "CLOUD_VOICE_TOKEN") {
          const intent = await voice.authorize(msg, sender);
          if (!intent?.userId) return sendResponse({ ok: false, code: "CALL_ENDED", error: "This call has ended." });
          const crimsonAddress = intent.character === "gothic_red"
            ? WAIFU_SHARED.normalizeCrimsonAddress((await chrome.storage.local.get("settings")).settings?.crimsonAddress)
            : undefined;
          const result = await WAIFU_CLOUD.handle({ ...msg, expectedUserId: intent.userId, crimsonAddress });
          if (!await voice.authorize(msg, sender)) return sendResponse({ ok: false, code: "CALL_ENDED", error: "This call has ended." });
          sendResponse(result);
          return;
        }
        if (msg.type === "CLOUD_SIGN_OUT") await voice.stop();
        const result = await WAIFU_CLOUD.handle(msg);
        if (msg.type === "CLOUD_MEMORY_SAVE" && result.ok) await voice.stop();
        sendResponse(result);
      } catch (err) {
        sendResponse({ ok: false, error: String(err?.message || "Cloud request failed"),
          code: err?.code, retryAfter: err?.retryAfter, requestId: err?.requestId });
      }
      return;
    }
    if (msg.type === "WAIFU_LOOKUP_JOURNAL") {
      const intent = await voice.authorize(msg, sender);
      if (!intent?.userId || intent.character !== msg.character) {
        sendResponse({ ok: false, match: null, error: "Call ended" });
        return;
      }
      try {
        const result = await WAIFU_CLOUD.handle({
          type: "CLOUD_JOURNAL_LOOKUP",
          character: intent.character,
          query: String(msg.args?.query || "").slice(0, 100)
        });
        sendResponse(result);
      } catch (err) {
        sendResponse({ ok: false, match: null, error: String(err?.message || "Journal lookup unavailable") });
      }
      return;
    }
    if (msg.type === "WAIFU_MARK_JOURNAL_HEARD") {
      const intent = await voice.authorize(msg, sender);
      if (!intent?.userId || intent.character !== msg.character) {
        sendResponse({ ok: false, marked: false });
        return;
      }
      try {
        sendResponse(await WAIFU_CLOUD.handle({
          type: "CLOUD_JOURNAL_MARK_HEARD",
          character: intent.character,
          entryDate: msg.entryDate
        }));
      } catch {
        sendResponse({ ok: false, marked: false });
      }
      return;
    }
    if (msg.type === "WAIFU_VOICE_SESSION_INTERRUPT" || msg.type === "WAIFU_AI_ACTION") {
      if (!await voice.authorize(msg, sender)) {
        sendResponse({ ok: false, error: "Voice document required" });
        return;
      }
      try {
        if (msg.type === "WAIFU_AI_ACTION") {
          sendResponse(await routeVoiceCue(msg, sender));
          return;
        }
        const tabs = await chrome.tabs.query({});
        await Promise.all(tabs.filter(t => t.id != null && /^https?:\/\//i.test(t.url || ""))
          .map(t => chrome.tabs.sendMessage(t.id, msg).catch(() => {})));
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
      return;
    }
    if (msg.type === "UPDATE_SETTINGS") {
      try { sendResponse({ ok: true, settings: await updateSettings(msg.patch || {}) }); }
      catch (err) { sendResponse({ ok: false, error: String(err) }); }
      return;
    }
    if (msg.type === "ENSURE_COMPANION" || msg.type === "RETRY_COMPANION") {
      try {
        let tabId = sender.tab?.id;
        let documentId = sender.documentId;
        if (msg.type === "RETRY_COMPANION") {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (!tab?.id || !/^https?:/.test(tab.url || "")) throw Error("This browser page does not allow companions");
          tabId = tab.id; documentId = null;
          await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ["content/bootstrap.js"] });
          sendResponse({ ok: true });
          return;
        } else if (tabId == null || sender.frameId !== 0) throw Error("Only the top-level page can start a companion");
        sendResponse(await ensureCompanion(tabId, documentId, msg.mode === "2d" ? "2d" : "3d", Boolean(msg.retry)));
      } catch (err) { sendResponse({ ok: false, error: String(err?.message || err) }); }
      return;
    }
    if (msg.type === "GET_SPRITES") {
      try {
        const stored = await chrome.storage.local.get("settings");
        const curSettings = mergeSettings(stored?.settings);
        const modelKey = msg.model || curSettings.activeModel || "seraphina";
        const allSprites = await getEncodedSprites(modelKey);
        if (Array.isArray(msg.keys) && msg.keys.length > 0) {
          const subset = {};
          for (const k of msg.keys) {
            if (Object.prototype.hasOwnProperty.call(allSprites, k)) {
              subset[k] = allSprites[k];
            }
          }
          sendResponse({ ok: true, sprites: subset });
        } else {
          sendResponse({ ok: true, sprites: allSprites });
        }
      } catch (err) {
        sendResponse({ ok: false, error: String(err && err.message ? err.message : err) });
      }
      return;
    }

    if (msg.type === "GET_3D_MODEL") {
      if (!globalThis.WAIFU_SHARED.ENABLE_3D_MODELS) {
        sendResponse({ ok: false, error: "Model unavailable" });
        return;
      }
      try {
        const stored = await chrome.storage.local.get("settings");
        const curSettings = mergeSettings(stored.settings);
        if (["seraphina", "gothic_red", "crimson"].includes(msg.model)) curSettings.activeModel = (msg.model === "crimson" ? "gothic_red" : msg.model);
        if (["auto", "custom", "starter"].includes(msg.source)) curSettings.modelSource = msg.source;
        if (msg.preferUrl && curSettings.modelSource !== "custom" && !curSettings.modelName) {
          const name = curSettings.modelSource === "starter" ? "seraphina_starter.glb" :
            (curSettings.activeModel === "gothic_red" || curSettings.activeModel === "crimson") ? "companion_alt.vrm" : "seraphina.vrm";
          sendResponse({ ok: true, name, source: curSettings.modelSource === "starter" ? "starter" : "bundled_vrm",
            url: chrome.runtime.getURL(`assets/models/${name}`) });
          return;
        }
        let customRec = null;
        if (curSettings.modelSource !== "starter" && WAIFU_MODEL_STORE?.loadCustomModel) {
          customRec = await WAIFU_MODEL_STORE.loadCustomModel();
        }
        const customSig = customRec?.buffer
          ? `${customRec.name || ""}:${customRec.size || customRec.buffer.byteLength}:${customRec.updatedAt || 0}`
          : "none";
        const activeChoice = curSettings.activeModel || "seraphina";
        const cacheKey = `${curSettings.modelSource}|${activeChoice}|${curSettings.modelVersion || 0}|${customSig}`;

        if (!modelCache.promise || modelCache.key !== cacheKey) {
          const loadPromise = (async () => {
            if (customRec?.buffer) {
              return {
                ok: true,
                source: "custom",
                name: customRec.name || curSettings.modelName || "custom.vrm",
                bytes: customRec.size || customRec.buffer.byteLength,
                base64: arrayBufferToBase64(customRec.buffer)
              };
            }

            if (curSettings.modelSource !== "starter") {
              const targetVrm = (activeChoice === "gothic_red" || activeChoice === "crimson") ? "companion_alt.vrm" : "seraphina.vrm";
              try {
                const vrmUrl = chrome.runtime.getURL(`assets/models/${targetVrm}`);
                const vrmResp = await fetch(vrmUrl);
                if (vrmResp.ok) {
                  const buf = await vrmResp.arrayBuffer();
                  return {
                    ok: true,
                    source: "bundled_vrm",
                    name: targetVrm,
                    bytes: buf.byteLength,
                    base64: arrayBufferToBase64(buf)
                  };
                }
              } catch {
                // Fall through cleanly to bundled starter GLB
              }
            }

            const starterUrl = chrome.runtime.getURL("assets/models/seraphina_starter.glb");
            const starterResp = await fetch(starterUrl);
            if (!starterResp.ok) throw new Error(`Starter model fetch failed: ${starterResp.status}`);
            const starterBuf = await starterResp.arrayBuffer();
            return {
              ok: true,
              source: "starter",
              name: "seraphina_starter.glb",
              bytes: starterBuf.byteLength,
              base64: arrayBufferToBase64(starterBuf)
            };
          })();

          modelCache = { key: cacheKey, promise: loadPromise };
          loadPromise.catch(() => {
            if (modelCache.promise === loadPromise) {
              modelCache = { key: null, promise: null };
            }
          });
        }

        const payload = await modelCache.promise;
        sendResponse(payload);
      } catch (err) {
        sendResponse({ ok: false, error: String(err && err.message ? err.message : err) });
      }
      return;
    }

    await updateTimerOrAlerts(async () => {
      const data = await chrome.storage.local.get(["settings", "timer", "stats", "pendingAlerts"]);
      const settings = mergeSettings(data.settings);
      let timer = mergeDefaults(DEFAULT_TIMER, data.timer);
      let stats = normalizeStats(data.stats);
      let pendingAlerts = normalizePendingAlerts(data.pendingAlerts);

      if (msg.type === "GET_STATE") {
        if (timer.status === "running" && timer.targetEndMs) {
          const left = Math.max(0, Math.round((timer.targetEndMs - Date.now()) / 1000));
          if (timer.targetEndMs <= Date.now()) {
            await handleTimerFinish();
            const refreshed = await chrome.storage.local.get(["timer", "stats"]);
            timer = refreshed.timer || timer;
            stats = normalizeStats(refreshed.stats);
          } else {
            timer = { ...timer, remainingSeconds: left };
          }
        }
        sendResponse({ settings, timer, stats, pendingAlerts });
        return;
      }

      if (msg.type === "TIMER_START") {
        const secs = Math.max(10, timer.remainingSeconds || (timer.phase === "focus" ? timer.focusMinutes : timer.breakMinutes) * 60);
        timer = {
          ...timer,
          status: "running",
          remainingSeconds: secs,
          targetEndMs: Date.now() + secs * 1000
        };
        await chrome.storage.local.set({ timer });
        await syncBadgeAndAlarms(timer);
        sendResponse({ timer });
        return;
      }

      if (msg.type === "TIMER_PAUSE") {
        const left = timer.targetEndMs
          ? Math.max(1, Math.round((timer.targetEndMs - Date.now()) / 1000))
          : timer.remainingSeconds;
        timer = {
          ...timer,
          status: "paused",
          remainingSeconds: left,
          targetEndMs: null
        };
        await chrome.storage.local.set({ timer });
        await syncBadgeAndAlarms(timer);
        sendResponse({ timer });
        return;
      }

      if (msg.type === "TIMER_RESET") {
        const mins = timer.phase === "focus" ? timer.focusMinutes : timer.breakMinutes;
        timer = {
          ...timer,
          status: "idle",
          remainingSeconds: mins * 60,
          targetEndMs: null
        };
        await chrome.storage.local.set({ timer });
        await syncBadgeAndAlarms(timer);
        await syncAlertBadge(timer, pendingAlerts);
        sendResponse({ timer });
        return;
      }

      if (msg.type === "TIMER_SET_PHASE") {
        const phase = msg.phase === "break" ? "break" : "focus";
        const mins = phase === "focus" ? timer.focusMinutes : timer.breakMinutes;
        timer = {
          ...timer,
          status: "idle",
          phase,
          remainingSeconds: mins * 60,
          targetEndMs: null
        };
        await chrome.storage.local.set({ timer });
        await syncBadgeAndAlarms(timer);
        await syncAlertBadge(timer, pendingAlerts);
        sendResponse({ timer });
        return;
      }

      if (msg.type === "TIMER_SET_DURATIONS") {
        const focusMinutes = Math.min(120, Math.max(1, Number(msg.focusMinutes) || 25));
        const breakMinutes = Math.min(60, Math.max(1, Number(msg.breakMinutes) || 5));
        const nextRemaining =
          timer.status === "idle"
            ? (timer.phase === "focus" ? focusMinutes : breakMinutes) * 60
            : timer.remainingSeconds;
        timer = {
          ...timer,
          focusMinutes,
          breakMinutes,
          remainingSeconds: nextRemaining
        };
        await chrome.storage.local.set({ timer });
        await syncBadgeAndAlarms(timer);
        sendResponse({ timer });
        return;
      }

      if (msg.type === "TRIGGER_POSE_PREVIEW") {
        await broadcastToTabs({ type: "WAIFU_PULSE_POSE", pose: msg.pose, quote: msg.quote });
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "TAB_ALERT_DONE") {
        const tabId = sender?.tab?.id;
        if (tabId == null) {
          sendResponse({ ok: false });
          return;
        }
        const watched = (await chrome.storage.session.get("watchedTabs")).watchedTabs || {};
        if (settings.enabled === false || settings.tabAlerts?.enabled === false || !watched[tabId]) {
          sendResponse({ ok: true, pendingAlerts });
          return;
        }
        const appId = String(msg.appId || "custom");
        pendingAlerts[String(tabId)] = {
          tabId,
          appId,
          label: String(msg.label || "Tab"),
          title: String(sender.tab.title || "").slice(0, 300),
          mode: msg.mode === "ai_stream" ? "ai_stream" : "title_count",
          count: Math.max(1, Number(msg.count) || 1),
          updatedAt: Date.now()
        };
        await chrome.storage.local.set({ pendingAlerts });
        await syncAlertBadge(timer, pendingAlerts);
        const summary = summarizePendingAlerts(pendingAlerts);
        await sendToActiveTab({
          type: "WAIFU_TAB_ALERT_EVENT",
          event: "triggered",
          latest: pendingAlerts[String(tabId)],
          pendingList: summary.pendingList,
          tabCount: summary.tabCount,
          totalCount: summary.totalCount
        });
        sendResponse({ ok: true, pendingAlerts, ...summary });
        return;
      }

      if (msg.type === "TAB_ALERT_CLEARED") {
        const tabId = sender?.tab?.id ?? msg.tabId;
        if (tabId != null && pendingAlerts[String(tabId)]) {
          delete pendingAlerts[String(tabId)];
          await chrome.storage.local.set({ pendingAlerts });
          await syncAlertBadge(timer, pendingAlerts);
        }
        sendResponse({ ok: true, pendingAlerts, ...summarizePendingAlerts(pendingAlerts) });
        return;
      }

      if (msg.type === "CLEAR_ALL_TAB_ALERTS") {
        pendingAlerts = {};
        await chrome.storage.local.set({ pendingAlerts });
        await syncAlertBadge(timer, pendingAlerts);
        sendResponse({ ok: true, pendingAlerts, pendingList: [], tabCount: 0, totalCount: 0 });
        return;
      }

      sendResponse({ ok: false });
    });
  })().catch(error => sendResponse({ ok: false, error: String(error?.message || "Request failed.") }));

  return true;
});

if (chrome.tabs?.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    voice.permissionTabClosed(tabId).catch(() => {});
    updateTimerOrAlerts(async () => {
      const watched = (await chrome.storage.session.get("watchedTabs")).watchedTabs || {};
      if (watched[tabId]) {
        delete watched[tabId];
        await chrome.storage.session.set({ watchedTabs: watched });
      }
      const data = await chrome.storage.local.get(["timer", "pendingAlerts"]);
      const pendingAlerts = normalizePendingAlerts(data.pendingAlerts);
      if (!pendingAlerts[String(tabId)]) return;
      delete pendingAlerts[String(tabId)];
      await chrome.storage.local.set({ pendingAlerts });
      const timer = mergeDefaults(DEFAULT_TIMER, data.timer);
      await syncAlertBadge(timer, pendingAlerts);
    }).catch(() => {});
  });
}
