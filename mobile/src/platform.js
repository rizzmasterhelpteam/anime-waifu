import { ownsCharacter } from "./access.mjs";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { Browser } from "@capacitor/browser";
import { createClient } from "@supabase/supabase-js";
import { planNotifications, defaultReminderOptions } from "./reminders.mjs";

export const Native = registerPlugin("AssistantNative");
export const isAndroid = Capacitor.getPlatform() === "android";
export const productId = "anime_assistant_plus";
export const androidPackageName = "com.vantalum.animebuddy";
export const androidAuthRedirect = `${androidPackageName}://auth-callback`;
export const cloud = createClient(
  "https://kzagpsiqmpxohpwjlmuo.supabase.co",
  "sb_publishable_cCNJidbeIqC0awUb8YgBpg_Lhi5Z011",
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: !isAndroid,
      flowType: "pkce",
      storage: {
        getItem: async (key) => (await Preferences.get({ key })).value,
        setItem: async (key, value) => {
          await Preferences.set({ key, value });
        },
        removeItem: async (key) => {
          await Preferences.remove({ key });
        },
      },
    },
  },
);

export async function api(name, body = {}) {
  const { data, error } = await cloud.functions.invoke(name, { body });
  if (error) {
    let body;
    try { body = await error.context.json(); } catch {}
    throw Object.assign(Error(body?.error || error.message), {
      code:body?.code,
      retryAfter:body?.retryAfter,
    });
  }
  if (data?.error) throw Error(data.error);
  return data;
}
export async function googleSignIn() {
  const { data, error } = await cloud.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: isAndroid ? androidAuthRedirect : location.origin,
      skipBrowserRedirect: true,
    },
  });
  if (error) throw error;
  if (isAndroid) await Browser.open({ url: data.url });
  else location.assign(data.url);
}
export async function finishOAuth(url) {
  const callback = new URL(url);
  if (
    callback.protocol !== androidPackageName + ":" ||
    callback.hostname !== "auth-callback"
  )
    throw Error("Unrecognized sign-in link.");
  const code = callback.searchParams.get("code");
  if (!code)
    throw Error(
      callback.searchParams.get("error_description") ||
        "Sign-in was cancelled.",
    );
  const { data, error } = await cloud.auth.exchangeCodeForSession(code);
  if (error) throw error;
  await Browser.close().catch(() => {});
  return data.redirectType === "recovery";
}
export async function savePreferences(value) {
  await Preferences.set({
    key: "assistant-settings",
    value: JSON.stringify(value),
  });
}
export async function loadPreferences() {
  const { value } = await Preferences.get({ key: "assistant-settings" });
  try {
    return JSON.parse(value) || {};
  } catch {
    return {};
  }
}
export async function fetchAccess() {
  return api("android-access", { action:"commerce" });
}
export async function verifyPurchases(purchases = [], useCommerce) {
  const commerce = useCommerce ?? Boolean((await fetchAccess()).checkoutEnabled);
  for (const purchase of purchases) {
    if (purchase.state !== 1) continue;
    for (const sku of purchase.products) {
      if (!commerce && sku !== productId) continue;
      await api("android-access", {
        action: commerce ? "verifyCommerce" : "verify",
        purchaseToken: purchase.token,
        sku,
      });
    }
  }
  return fetchAccess();
}

let reminderContext = {user:null, options:defaultReminderOptions, character:"seraphina"};
let reminderRevision = 0;
let reminderQueue = Promise.resolve();
export function configureReminders(user, options, character) {
  reminderContext = {user,options:{...defaultReminderOptions,...options},character};
  if (isAndroid) {
    const account=user||"";
    reminderQueue=reminderQueue.catch(()=>{}).then(()=>Native.syncReminders({user:account,verifyOnly:true}));
  }
  return refreshReminders();
}
export async function refreshReminders({force=false}={}) {
  const revision = ++reminderRevision;
  const {user,options,character} = reminderContext;
  let reminders = [];
  if (user && (options.enabled || force)) {
    const result = await api("android-access",{action:"reminders",operation:"list"});
    reminders = result.reminders || [];
  }
  if (revision !== reminderRevision) return reminders;
  if (isAndroid) {
    // Serialize native writes so an account change cannot restore the previous user's queue.
    const write = reminderQueue.catch(()=>{}).then(async()=>{
      if (revision !== reminderRevision) return;
      const status=await Native.syncReminders({user:user||"",entries:user?planNotifications(reminders,options,character):[],quietStart:options.quietStart,quietEnd:options.quietEnd});
      if(user&&options.enabled&&!status.granted)throw Error("Allow notifications in Android Settings to receive reminders.");
    });
    reminderQueue=write;
    await write;
  }
  return reminders;
}

export async function changeReminder(operation,payload) {
  const user=reminderContext.user;
  if (!user) throw Error("Sign in to manage reminders.");
  const auth=await cloud.auth.getSession();
  if(auth.data.session?.user.id!==user)throw Error("Your account changed.");
  const result=await api("android-access",{action:"reminders",operation,payload});
  if (reminderContext.user!==user) throw Error("Your account changed.");
  if (result.conflict) throw Error("This reminder changed. Refresh and try again.");
  if (result.invalid || result.duplicate) throw Error("Use a unique message and a future date within one year.");
  if (result.limit) throw Error("Reminder limit reached. Remove some reminders or try tomorrow.");
  return result;
}

export async function scheduleConversationReminder(character,args,requestKey) {
  if (!isAndroid || !reminderContext.user || !reminderContext.options.enabled || currentCharacter!==character)
    return {ok:true,saved:false,error:"Reminders are disabled."};
  try {
    const {granted}=await Native.reminderPermission({request:false});
    if (!granted) return {ok:true,saved:false,error:"Android notifications are disabled."};
    args=args||{};
    if (!/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(args.dueAt||"")) return {ok:true,saved:false,error:"A date with time zone is required."};
    const result=await changeReminder("save",{...args,character:character,requestKey:requestKey});
    let planned;
    try {
      const reminders=await refreshReminders();
      planned=planNotifications(reminders,reminderContext.options,reminderContext.character).find(item=>item.key.startsWith(result.reminder?.id+":"));
    } catch { return {ok:true,saved:result.saved,scheduled:false,error:"Reminder saved, but local scheduling needs to be retried."}; }
    return {ok:true,saved:result.saved,scheduled:Boolean(planned),dueAt:planned?new Date(planned.at).toISOString():result.reminder?.due_at, ...(!planned?{error:"Reminder saved, but the notification frequency limit prevents an alert."}:{})};
  } catch(error) { return {ok:true,saved:false,error:error.message}; }
}

let engineListener;
let cueHandler;
let statusHandler;
let currentCharacter = "seraphina";
let memoryAllowed = false;
export function setVoiceHandlers(onCue, onStatus) {
  cueHandler = onCue;
  statusHandler = onStatus;
}
const recallCache = new Map();
export function invalidateRecall() { recallCache.clear(); }
const journalCache = new Map();
export function setVoiceSettings(character, memory) {
  if (currentCharacter !== character || memoryAllowed !== memory) recallCache.clear();
  if (currentCharacter !== character) journalCache.clear();
  currentCharacter = character;
  memoryAllowed = memory;
}
async function openFloatingInput(onFrame, onEnded) {
  const id = crypto.randomUUID();
  const listener = await Native.addListener("floatingAudio", frame => {
    if (frame.id !== id) return;
    if (!frame.pcm) onEnded();
    else onFrame(window.WAIFU_VOICE_AUDIO.decodePCM(frame.pcm));
  });
  const close = () => {
    listener.remove().catch(() => {});
    Native.floatingInput({id, enabled:false}).catch(() => {});
  };
  try {
    await Native.floatingInput({id, enabled:true});
    return close;
  } catch (error) {
    close();
    throw error;
  }
}

export async function loadRuntime() {
  if (isAndroid) window.openFloatingInput = openFloatingInput;
  globalThis.chrome = {
    runtime: {
      id: "android-assistant",
      getURL: (path) =>
        new URL(
          path.startsWith("assets/") ? "/" + path : "/runtime/" + path,
          location.origin,
        ).href,
      onMessage: {
        addListener: (fn) => {
          engineListener = fn;
        },
      },
      sendMessage: async (msg) => {
        if (msg.type === "CLOUD_VOICE_TOKEN") {
          const access = await fetchAccess();
          if (!ownsCharacter(access,msg.character) || !(access.remainingSeconds > 0))
            return {
              ok: false,
              code: "VOICE_LIMIT",
              error: "No voice time is available.",
            };
          const options = {
              character: msg.character,
              androidCommerce: Boolean(access.checkoutEnabled),
              motionVersion: msg.motionVersion,
              liveModel: msg.liveModel,
              resumptionHandle: msg.resumptionHandle,
              memoryEnabled: memoryAllowed,
              memoryNotes: true,
              memoryVersion: 2,
              continuityVersion: 1,
              callId: msg.intentId,
              reactionPoses: true,
              expressionSequence: true,
              remindersEnabled:isAndroid && reminderContext.options.enabled && Boolean(reminderContext.user),
              timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,
              catalogVersion:1,
              journalVersion:msg.journalVersion,
              journalReconnect:msg.journalReconnect,
          };
          if (isAndroid && !options.androidCommerce && !msg.geminiFallback && !msg.resumptionHandle) {
            const {versionCode} = await Native.status().catch(()=>({}));
            if (Number.isSafeInteger(versionCode) && versionCode >= 3) {
              const {data:{session}} = await cloud.auth.getSession();
              if (!session?.access_token) return {ok:false,code:"AUTH_REQUIRED",error:"Sign in to use voice."};
              const model = "fish-audio/realtime-1-mini";
              return {ok:true,model,fishAuth:{
                authorization:"Bearer "+session.access_token,
                options:{...options,androidVersionCode:versionCode,liveModel:model,
                  languageStyle:session.user?.user_metadata?.buddy_language_style === "aggressive" ? "aggressive" : "default"},
              }};
            }
          }
          return {ok:true,...(await api("companion-voice",options))};
        }
        if (msg.type === "WAIFU_LOOKUP_TITLE") {
          if (currentCharacter !== msg.character) return {status:"unavailable"};
          const {title, category, spoilers} = msg.args || {};
          if (typeof title !== "string" || title.length > 120) return {status:"invalid"};
          const url = new URL("https://anime-waifu-tawny.vercel.app/api/lookup-title");
          url.searchParams.set("title", title.trim());
          if (category) url.searchParams.set("category", category);
          if (spoilers === true) url.searchParams.set("spoilers", "true");
          const response = await fetch(url, {signal:AbortSignal.timeout(4500), credentials:"omit"});
          if (response.status === 400) return {status:"invalid"};
          if (!response.ok) return {status:"unavailable"};
          return await response.json();
        }
        if (msg.type === "WAIFU_LOOKUP_JOURNAL") {
          if (currentCharacter !== msg.character) return { ok:false, match:null };
          const query = String(msg.args?.query || "").slice(0, 100);
          const key = [msg.intentId, msg.character, query.toLowerCase().trim()].join(":");
          if (journalCache.has(key)) return journalCache.get(key);
          const data = await api("android-access", { action:"journal", operation:"lookup", character:msg.character, payload:{ query } });
          const result = { ok:true, match:data.match ?? null };
          if (journalCache.size < 16) journalCache.set(key, result);
          return result;
        }
        if (msg.type === "WAIFU_MARK_JOURNAL_HEARD") {
          if (currentCharacter !== msg.character || typeof msg.entryDate !== "string") return { ok:false };
          const data = await api("android-access", { action:"journal", operation:"markHeard", character:msg.character, payload:{ entryDate: msg.entryDate } });
          return { ok:true, marked:Boolean(data?.marked) };
        }
        if (msg.type === "WAIFU_SAVE_MEMORY_NOTE") {
          if (msg.tool === "schedule_reminder") return scheduleConversationReminder(msg.character,msg.args,msg.toolId);
          if (!memoryAllowed || currentCharacter !== msg.character) return { ok:false };
          const operation = msg.tool === "search_memory" ? "search" :
            msg.tool === "forget_memory" ? "forget" : msg.tool === "checkpoint" ? "checkpoint" : "save";
          const payload = operation === "checkpoint" ? {...msg.args,callId:msg.intentId} : msg.args || { note:msg.note };
          const key = [msg.intentId,msg.character,payload.query].join(":");
          const cached = recallCache.get(key);
          // Fish also writes recaps directly from the relay during a call.
          // Never reuse a negative result or a stale previous conversation.
          if (operation === "search" && cached && Date.now()-cached.at<2000) return cached.result;
          if (operation !== "search") recallCache.clear();
          const data = await api("android-access", {action:"memory",operation,character:msg.character,payload});
          if (data.memoryVersion !== 2) {
            if (operation !== "save" || payload.id || typeof payload.note !== "string") return {ok:false};
            const {data:saved,error} = await cloud.rpc("append_companion_note",{p_note:payload.note});
            return {ok:!error,saved:saved === true};
          }
          const result = {ok:!data.denied && !data.invalid && !data.conflict && !data.limit,...data};
          if (operation === "search" && result.matches?.length && recallCache.size < 12) recallCache.set(key,{at:Date.now(),result});
          return result;
        }
        if (msg.type === "WAIFU_AI_ACTION") {
          if (msg.selectTarget) {
            if (msg.prepareCue) {
              const prepared = await cueHandler?.({ character: msg.character, prepareCue: msg.prepareCue });
              if (!prepared?.ok) return { ok:false, error:"The character cannot perform that motion." };
            }
            return { ok: true, tabId: 1 };
          }
          return cueHandler
            ? await cueHandler(msg)
            : { ok: false, error: "Your character is loading." };
        }
        if (msg.type === "WAIFU_VOICE_BALANCE") {
          statusHandler?.({ state:"balance", balance:msg.balance, intentId:msg.intentId });
          return {ok:true};
        }
        if (msg.type === "WAIFU_OFFSCREEN_STATUS") {
          if (msg.state !== "on") { recallCache.clear(); journalCache.clear(); }
          statusHandler?.(msg);
        }
        if (msg.type === "WAIFU_VOICE_SESSION_INTERRUPT")
          cueHandler?.({ stop: true });
        return { ok: true };
      },
    },
    storage: {
      local: {
        get: async () => ({
          settings: {
            activeModel: currentCharacter,
            conversationMemory: memoryAllowed,
          },
        }),
      },
    },
  };
  for (const path of [
    "shared/defaults.js",
    "shared/voice-action-catalog.js",
    "shared/dance-player.js",
    "content/animator.js",
    "popup/voice-audio.js",
    "popup/voice.js",
  ]) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/runtime/" + path;
      script.onload = resolve;
      script.onerror = () => reject(Error("Unable to load character engine."));
      document.head.append(script);
    });
  }
  for (const path of ["reaction-poses.js", "touch-interactions.js", "touch-poses.js"]) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/" + path;
      script.onload = resolve;
      script.onerror = () => reject(Error("Unable to load character interactions."));
      document.head.append(script);
    });
  }
}
export function voiceCommand(action, character, intentId) {
  engineListener?.(
    { type: "WAIFU_OFFSCREEN_VOICE", action, character, intentId },
    { id: "android-assistant" },
    () => {},
  );
}
