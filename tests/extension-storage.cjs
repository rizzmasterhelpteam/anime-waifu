const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const alarmListeners = [];
const notifications = [];
const now = Date.now();
const session = { watchedTabs: { 1: true, 2: true } };
const local = {
  timer: { status: "running", targetEndMs: now - 1, phase: "focus", focusMinutes: 25, breakMinutes: 5 },
  settings: { tabAlerts: { enabled: true } }
};
const area = data => ({
  async get(keys) {
    return structuredClone(Object.fromEntries([keys].flat().map(key => [key, data[key]])));
  },
  async set(values) { Object.assign(data, structuredClone(values)); }
});
const unusedEvent = { addListener() {} };
let handleMessage;
const chrome = {
  runtime: {
    id: "test", getURL: filename => "chrome-extension://test/" + filename,
    onInstalled: unusedEvent, onStartup: unusedEvent,
    onMessage: { addListener(fn) { handleMessage = fn; } }
  },
  storage: { local: area(local), session: area(session), onChanged: unusedEvent },
  action: { async setBadgeText() {}, async setBadgeBackgroundColor() {} },
  alarms: { onAlarm: { addListener(fn) { alarmListeners.push(fn); } }, async clear() {}, async create() {} },
  tabs: {
    onRemoved: unusedEvent,
    async query() { return [{ id: 1, url: "https://example.com/" }]; },
    async sendMessage(id, message) { notifications.push(message.type); }
  }
};
const ctx = vm.createContext({
  chrome, console, URL,
  importScripts(...names) {
    for (const name of names) if (["shared/defaults.js", "shared/voice-coordinator.js"].includes(name)) {
      vm.runInContext(read(name), ctx);
    }
  }
});
vm.runInContext(read("background.js"), ctx);
const message = (payload, tab) => new Promise(resolve => handleMessage(payload, { id: "test", tab }, resolve));

(async () => {
  await Promise.all([
    alarmListeners[0]({ name: "waifu_timer_end" }),
    message({ type: "GET_STATE" })
  ]);
  assert.equal(notifications.filter(type => type === "WAIFU_TIMER_EVENT").length, 1);
  assert.equal(local.timer.status, "idle");
  assert.equal(local.stats.focusSessionsToday, 1);

  local.timer = { ...local.timer, status: "running", targetEndMs: now + 60000 };
  await alarmListeners[0]({ name: "waifu_timer_end" });
  assert.equal(local.timer.status, "running", "A stale alarm must not finish a different timer");

  const results = await Promise.all([1, 2].map(id => message(
    { type: "TAB_ALERT_DONE", label: "Messages", count: id },
    { id, title: "Fixture" }
  )));
  assert(results.every(result => result.ok));
  assert.deepEqual(Object.keys(local.pendingAlerts), ["1", "2"]);

  await Promise.all([
    message({ type: "TAB_ALERT_CLEARED" }, { id: 1 }),
    message({ type: "TAB_ALERT_DONE", label: "Messages", count: 3 }, { id: 2 })
  ]);
  assert.deepEqual(Object.keys(local.pendingAlerts), ["2"]);
  assert.equal(local.pendingAlerts["2"].count, 3);
  console.log("Timer and tab alerts passed concurrent storage and stale-alarm checks.");
})().catch(error => { console.error(error); process.exitCode = 1; });
