import React, { useState, useLayoutEffect, useEffect, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { App as CapacitorApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import {
  ArrowLeft,
  ArrowRight,
  UserCircle,
  CaretRight,
  SignOut,
  Trash,
  Storefront, Wallet, Crown, GearSix,
  X,

  Check,
  SpeakerHigh,
  HandWaving,
} from "@phosphor-icons/react";
import {
  cloud,
  api,
  Native,
  isAndroid,
  androidPackageName,
  androidAuthRedirect,
  loadRuntime,
  loadPreferences,
  savePreferences,
  googleSignIn,
  finishOAuth,
  verifyPurchases,
  fetchAccess,
  configureReminders,
  refreshReminders,
  invalidateRecall,
} from "./platform";
import { characters, characterById, defaultSettings } from "./characters";
import World from "./World";
import "./styles.css";
import "./commerce.css";
import Onboarding from "./Onboarding";
import LanguageStyle from "./LanguageStyle.jsx";
import Reminders from "./Reminders.jsx";
import { currentPlan, guardedScreen, hasAccess, ownsCharacter, signedInScreen } from "./access.mjs";
import Commerce, { plusSku, proSku, shopSkus } from "./Commerce";

const website = "https://anime-waifu-tawny.vercel.app";
function Row({ label, value, onClick, children, icon: Icon }) {
  const content = (
    <>
      {Icon && <Icon />}
      <span>{label}</span>
      {children || (
        <span className="row-value">
          {value}
          <CaretRight />
        </span>
      )}
    </>
  );
  return onClick ? (
    <button className="setting-row" onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className="setting-row">{content}</div>
  );
}
function Toggle({ label, value, onChange, icon }) {
  return (
    <Row label={label} icon={icon}>
      <button
        role="switch"
        aria-checked={value}
        aria-label={label}
        className={"toggle " + (value ? "on" : "")}
        onClick={onChange}
      >
        <span />
      </button>
    </Row>
  );
}
function Brand() {
  return (
    <div className="brand">
      <img src="/buddy.png" width="36" height="36" alt="" />
      Anime Buddy
    </div>
  );
}
const restorableScreens = ["world", "characters", "account", "settings", "floating", "plans", "shop", "balance", "help"];

function Application() {
  const [demoOnboarding,setDemoOnboarding]=useState(false);
  const [keepIntro,setKeepIntro]=useState(false);
  const [onboardingBack,setOnboardingBack]=useState(0);
  const [selectedPlan,setSelectedPlan]=useState(plusSku);
  const [roomReady, setRoomReady] = useState(false);
  const [requestedScreen, showScreen] = useState(null);
  const history = useRef([]), pendingScroll = useRef(0), roomBack = useRef(null);
  function setScreen(target) {
    history.current = [];
    pendingScroll.current = 0;
    showScreen(target);
  }
  const [settings, setSettings] = useState(defaultSettings),
    [session, updateSession] = useState(null);
  const [boot, setBoot] = useState(false),
    [debug, setDebug] = useState(false);
  const [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [verified, setVerified] = useState(null);
  const [offers, setOffers] = useState({}),
    [shopTab, setShopTab] = useState("characters"),
    [voiceConnected, setVoiceConnected] = useState(false);
  const [authMode, setAuthMode] = useState("signin"),
    [showPassword, setShowPassword] = useState(false);
  const [privateNext,setPrivateNext] = useState(false);
  const [noteQuery,setNoteQuery] = useState("");
  const [noteLimit,setNoteLimit] = useState(30);
  const [memory, setMemory] = useState([]);
  const [legacyNotes, setLegacyNotes] = useState(null);
  const [editingNote, setEditingNote] = useState(null);
  const [floatingVoiceRequest, setFloatingVoiceRequest] = useState(false);
  const actionBusy = useRef(false),
    sessionRef = useRef(null),
    settingsRef = useRef(settings),
    voiceId = useRef(null);
  const accessRevision = useRef(0);
  const userId = session?.user.id;
  const access = userId && verified?.userId === userId ? verified.value : {active:false,remainingSeconds:0};
  const screen = guardedScreen(requestedScreen,userId,access,settings.character,demoOnboarding);
  function setSession(next) {
    if (sessionRef.current?.user.id !== next?.user.id) {
      accessRevision.current++;
      setVerified(null);
      history.current = [];
      invalidateRecall();
    }
    sessionRef.current = next;
    updateSession(next);
  }
  function setAccess(value, owner = userId) {
    if (!owner || sessionRef.current?.user.id !== owner) return false;
    accessRevision.current++;
    setVerified({userId:owner,value});
    return true;
  }
  settingsRef.current = settings;
  const character = characterById(settings.character);
  const applyVoiceBalance = useCallback(balance => {
    // Meter events may update counters, never the membership or its owner.
    setVerified(previous => previous && previous.userId === userId && Number.isFinite(balance.remainingSeconds)
      ? {...previous,value:{...previous.value,remainingSeconds:Math.max(0,balance.remainingSeconds),
          monthlySeconds:balance.monthlySeconds,purchasedSeconds:Math.min(previous.value.purchasedSeconds || 0,Math.max(0,balance.purchasedSeconds||0))}} : previous);
  }, [userId]);
  useEffect(() => {
    if (!userId || !access.active) return;
    const remaining = Date.parse(access.expiresAt) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) return;
    const timer = setTimeout(() => {
      if (!currentPlan(access)) {
        setVerified(previous => previous && previous.userId === userId
          ? {...previous,value:{...previous.value,active:false}} : previous);
        if (isAndroid) Native.setOverlay({enabled:false}).catch(()=>{});
      }
      refreshAccess().catch(error=>notify(error.message));
    }, Math.min(remaining+50, 2147483647));
    return () => clearTimeout(timer);
  }, [userId,access.active,access.expiresAt]);
  const notify = (message) => setNotice(message);
  function changeSettings(change) {
    setSettings((previous) => {
      const next = { ...previous, ...change };
      savePreferences(next).catch((error) => notify(error.message));
      return next;
    });
  }
  async function task(work) {
    if (actionBusy.current) return;
    actionBusy.current = true;
    setBusy(true);
    try {
      return await work();
    } catch (error) {
      notify(error.message || "Please try again.");
    } finally {
      actionBusy.current = false;
      setBusy(false);
    }
  }
  async function refreshAccess(user = sessionRef.current?.user) {
    if (!user || sessionRef.current?.user.id !== user.id) return null;
    const revision = ++accessRevision.current;
    const value = await fetchAccess();
    if (revision !== accessRevision.current || !setAccess(value,user.id)) return null;
    if (isAndroid && settingsRef.current.floating) {
      await Native.setOverlay({
        enabled: currentPlan(value) && ownsCharacter(value, settingsRef.current.character),
        character: settingsRef.current.character,
        size: settingsRef.current.size,
        expiresAt: value.expiresAt,
      });
      if (!currentPlan(value) || !ownsCharacter(value, settingsRef.current.character)) changeSettings({ floating: false });
    }
    return value;
  }

  // Google Play may finish a pending transaction after the purchase sheet
  // has closed. Only a newly verified grant can dismiss the paywall.
  useEffect(() => {
    if (!demoOnboarding && !busy && screen === "onboarding-plans" && hasAccess(access)) {
      setKeepIntro(false);
      setScreen("characters");
    }
  }, [demoOnboarding,busy,screen,verified]);

  function showOnboardingPlans() {
    setKeepIntro(true);
    navigate("onboarding-plans");
  }

  function closeOnboarding() {
    if (demoOnboarding) {
      setDemoOnboarding(false);
      setKeepIntro(false);
      setScreen(sessionRef.current ? "account" : "auth");
      setSelectedPlan(plusSku);
    } else {
      if (confirm("Sign out of Anime Buddy?")) {
        cloud.auth.signOut().catch(error=>notify(error.message));
      }
    }
  }

  function backFromOnboardingPlans() {
    if (keepIntro || demoOnboarding) navigate("onboarding");
    else closeOnboarding();
  }

  function navigate(target) {
    setNotice("");
    if (target === screen) return;
    if (["auth","world","characters"].includes(target)) return setScreen(target);
    const previous = history.current.findIndex(entry => entry.screen === target);
    if (previous >= 0) {
      pendingScroll.current = history.current[previous].scroll;
      history.current.length = previous;
    } else {
      if (screen) history.current.push({ screen, scroll: window.scrollY });
      pendingScroll.current = 0;
    }
    showScreen(target);
  }
  function goBack() {
    setNotice("");
    if (screen === "memory" && editingNote) { setEditingNote(null); return; }
    if (screen === "world" && roomBack.current?.()) return;
    const previous = history.current.pop();
    pendingScroll.current = previous?.scroll || 0;
    const fallback = {floating:"settings",memory:"settings",reminders:"settings",help:"settings",upgrade:"plans",
      shop:"characters",balance:"account",plans:"account",membership:"account"};
    showScreen(previous?.screen || (session ? fallback[screen] || "characters" : "auth"));
  }
  function openSettings() { navigate("settings"); }
  useLayoutEffect(() => {
    window.scrollTo(0, pendingScroll.current);
    pendingScroll.current = 0;
  }, [screen]);
  useEffect(() => {
    if (!boot) return;
    configureReminders(session?.user.id || null,settings.reminders,character.id)
      .catch(error=>{if(settings.reminders?.enabled)notify(error.message);});
  },[boot,session?.user.id,settings.reminders,character.id]);
  useEffect(() => {
    if (!isAndroid || !boot) return;
    Native.setBehavior({
      behavior: settings.behavior,
    }).catch(() => {});
  }, [boot, settings.behavior]);

  useEffect(() => {
    if (!isAndroid) return;
    let listening = true;
    const startVoice = () => {
      Native.takeFloatingVoiceRequest().then(({ requested }) => {
        if (!requested || !listening) return;
        if (!session || access.remainingSeconds <= 0 || !ownsCharacter(access, settingsRef.current.character)) {
          Native.floatingVoiceUnavailable().catch(() => {});
          return;
        }
        setFloatingVoiceRequest(true);
        setScreen("world");
      }).catch(() => {});
    };
    const changeMode = ({ type }) =>
      changeSettings({ behavior: type.endsWith("calm") ? "calm" : "playful" });
    window.addEventListener("assistant-voice-start", startVoice);
    window.addEventListener("assistant-mode-calm", changeMode);
    window.addEventListener("assistant-mode-playful", changeMode);
    startVoice();
    return () => {
      listening = false;
      window.removeEventListener("assistant-voice-start", startVoice);
      window.removeEventListener("assistant-mode-calm", changeMode);
      window.removeEventListener("assistant-mode-playful", changeMode);
    };
  }, [session, access]);
  async function external(path) {
    await Browser.open({ url: website + "/" + path });
  }

  useEffect(() => {
    let alive = true,
      authListener,
      urlListener,
      appListener,
      purchaseListener;
    (async () => {
      const [saved, auth, , launch] = await Promise.all([
        loadPreferences(),
        cloud.auth.getSession(),
        loadRuntime(),
        isAndroid ? CapacitorApp.getLaunchUrl() : null,
      ]);
      if (!alive) return;
      if (auth.error) throw auth.error;
      let lastPage;
      if (auth.data.session) {
        try {
          lastPage = JSON.parse(localStorage.getItem("buddy-page:" + auth.data.session.user.id));
        } catch {}
      }
      const restoredCharacter = characters.find((c) => c.id === (lastPage?.character || saved.lastOpenedCharacter));
      const restoredSettings = { ...defaultSettings, ...saved, ...(restoredCharacter ? { character: restoredCharacter.id } : {}) };
      settingsRef.current = restoredSettings;
      setSettings(restoredSettings);
      setSession(auth.data.session);
      if (isAndroid) {
        const status = await Native.status();
        // Device builds, including debug installs, use the real onboarding and payment flow.
        setDebug(false);
        setSettings((previous) => ({
          ...previous,
          floating: status.overlayEnabled,
        }));

      } else setDebug(import.meta.env.DEV);

      if (!launch?.url && auth.data.session) {
        try {
          const value = await refreshAccess(auth.data.session.user);
          if (lastPage?.tab === "hours") setShopTab("hours");
          const canOpenRoom = restoredCharacter && ownsCharacter(value, restoredCharacter.id);
          const target = restorableScreens.includes(lastPage?.screen)
            ? lastPage.screen : canOpenRoom ? "world" : "characters";
          setScreen(signedInScreen(value, target === "world" && !canOpenRoom ? "characters" : target));
        } catch (error) {
          setScreen("onboarding-plans");
          notify(error.message);
        }
      } else if (!launch?.url) {
        setScreen("auth");
      }
      authListener = cloud.auth.onAuthStateChange((event, next) => {
        if (!alive) return;
        setSession(next);
        if (event === "SIGNED_OUT") {
          configureReminders(null,{},"seraphina").catch(()=>{});
          if (isAndroid) Native.setOverlay({ enabled: false }).catch(() => {});
          changeSettings({ floating: false });
          setKeepIntro(false);
          setDemoOnboarding(false);
          setAuthMode("signin");
          setSelectedPlan(plusSku);
          setMemory([]);
          setLegacyNotes(null);
          setEditingNote(null);
          setScreen("auth");
        }
        if (event === "PASSWORD_RECOVERY") {
          setAuthMode("update");
          setScreen("auth");
        }
      }).data.subscription;
      if (isAndroid) {
        urlListener = await CapacitorApp.addListener("appUrlOpen", ({ url }) =>
          task(async () => {
            const recovery = await finishOAuth(url);
            const { data } = await cloud.auth.getSession();
            setSession(data.session);
            if (recovery) {
              setAuthMode("update");
              setScreen("auth");
              return;
            }
            const value = await refreshAccess(data.session?.user);
            setScreen(signedInScreen(value, value && restoredCharacter && ownsCharacter(value, restoredCharacter.id) ? "world" : "characters"));
          }),
        );
        if (launch?.url) {
          const recovery = await finishOAuth(launch.url);
          const { data } = await cloud.auth.getSession();
          setSession(data.session);
          if (recovery) {
            setAuthMode("update");
            setScreen("auth");
          } else {
            const value = await refreshAccess(data.session?.user);
            setScreen(signedInScreen(value, value && restoredCharacter && ownsCharacter(value, restoredCharacter.id) ? "world" : "characters"));
          }
        }
        purchaseListener = await Native.addListener(
          "purchaseUpdated",
          (result) => {
            if (!sessionRef.current) return;
            task(async () => {
              await verifyPurchases(result.purchases || []);
              await refreshAccess();
            });
          },
        );
        appListener = await CapacitorApp.addListener(
          "appStateChange",
          ({ isActive }) => {
            if (isActive && sessionRef.current) {
              refreshAccess().catch((error) => notify(error.message));
              if (settingsRef.current.reminders?.enabled) refreshReminders().catch(()=>{});
            }
          },
        );
      }
      if (alive) setBoot(true);
    })().catch((error) => {
      if (alive) notify(error.message);
    });
    return () => {
      alive = false;
      authListener?.unsubscribe();
      urlListener?.remove();
      appListener?.remove();
      purchaseListener?.remove();
    };
  }, []);

  useEffect(() => {
    if (!isAndroid || !(["plans", "shop", "upgrade", "membership","onboarding-plans"].includes(screen) || voiceConnected)) return;
    let disposed = false;
    (async () => {
      for (const sku of shopSkus) {
        if (disposed) break;
        const offer = await Native.product({ sku }).catch(() => null);
        if (!disposed && offer) setOffers(previous => ({ ...previous, [sku]:offer }));
      }
    })();
    return () => { disposed = true; };
  }, [screen, voiceConnected]);

  useEffect(() => {
    if (!notice || !boot) return;
    const timer = setTimeout(() => setNotice(""), 7000);
    return () => clearTimeout(timer);
  }, [notice, boot]);

  const handleBack = useRef(null);
  handleBack.current = () => {
    if (screen === "onboarding") setOnboardingBack(value=>value+1);
    else if (screen === "onboarding-plans" && keepIntro) backFromOnboardingPlans();
    else if (screen === "auth" && ["signup","reset"].includes(authMode)) setAuthMode("signin");
    else if (!screen || ["characters","auth","onboarding-plans"].includes(screen)) CapacitorApp.minimizeApp();
    else goBack();
  };
  useEffect(() => {
    if (!isAndroid) return;
    const subscription = CapacitorApp.addListener("backButton", () => handleBack.current());
    return () => { subscription.then(listener => listener.remove()); };
  }, []);

  useEffect(() => {
    if (!voiceConnected || voiceConnected === "metered" || !session || access.checkoutEnabled) return;
    const sessionId = crypto.randomUUID();
    voiceId.current = sessionId;
    let cancelled = false,
      interval;
    const beat = async () => {
      try {
        const value = await api("android-access", {
          action: "heartbeat",
          sessionId,
        });
        if (cancelled) return;
        setAccess(value);
        if (!value.active || value.remainingSeconds <= 0) {
          setVoiceConnected(false);
          if (!value.active) setScreen("membership");
        }
      } catch (error) {
        if (!cancelled) {
          setVoiceConnected(false);
          setScreen("account");
          notify(error.message);
        }
      }
    };
    beat();
    interval = setInterval(beat, 15000);
    return () => {
      cancelled = true;
      clearInterval(interval);
      api("android-access", { action: "end", sessionId }).catch(() => {});
      if (voiceId.current === sessionId) voiceId.current = null;
    };
  }, [voiceConnected, session?.user.id, access.checkoutEnabled]);

  useEffect(() => { setShowPassword(false); }, [authMode, screen]);

  async function authenticate(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await task(async () => {
      const email = String(form.get("email") || "").trim(),
        password = String(form.get("password") || "");
      let result;
      if (authMode === "reset") {
        result = await cloud.auth.resetPasswordForEmail(email, {
          redirectTo: isAndroid
            ? androidAuthRedirect
            : location.origin,
        });
        if (result.error) throw result.error;
        notify("Check your inbox for the password reset link.");
        return;
      }
      if (authMode === "update")
        result = await cloud.auth.updateUser({ password });
      else if (authMode === "signup")
        result = await cloud.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: isAndroid
              ? androidAuthRedirect
              : location.origin,
          },
        });
      else result = await cloud.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      const current =
        result.data.session || (await cloud.auth.getSession()).data.session;
      if (!current) {
        notify("Check your email to confirm your account, then sign in.");
        setAuthMode("signin");
        return;
      }
      setSession(current);
      try {
        const value = await refreshAccess(current.user);
        if (value) setScreen(signedInScreen(value));
        else if (sessionRef.current?.user.id === current.user.id) setScreen("characters");
      } catch (error) {
        setScreen("onboarding-plans");
        throw error;
      }
    });
  }
  function openShop(tab = "characters") {
    setShopTab(tab);
    navigate("shop");
  }
  async function buy(sku) {
    if (!session) {
      setAuthMode("signin");
      navigate("auth");
      return;
    }
    return task(async () => {
      if (!isAndroid) throw Error("Purchases are available in the Android app through Google Play.");
      const current = await fetchAccess();
      if (!current.checkoutEnabled && sku !== plusSku) throw Error("The new shop is not available for checkout yet.");
      let oldToken;
      if (sku === proSku && current.plan === "plus") {
        const restored = await Native.restore();
        const plus = restored.purchases?.find(item => item.state === 1 && item.products.includes(plusSku));
        if (!plus) throw Error("Restore your Plus subscription with the original Play account first.");
        await verifyPurchases([plus], true);
        oldToken = plus.token;
      }
      if (sessionRef.current?.user.id !== session.user.id) throw Error("Sign in again before purchasing.");
      const result = await Native.purchase({ userId: session.user.id, sku, oldToken });
      if (result.cancelled) return;
      if (sessionRef.current?.user.id !== session.user.id) throw Error("Restore the purchase from the original account.");
      const value = await verifyPurchases(result.purchases, Boolean(current.checkoutEnabled));
      if (!setAccess(value)) return;
      if (screen === "onboarding-plans" && hasAccess(value)) {
        setKeepIntro(false);
        changeSettings({character:"seraphina",lastOpenedCharacter:"seraphina"});
        navigate("world");
      } else if (!result.purchases?.some(item => item.state === 1 && item.products.includes(sku))) {
        notify("Your payment is pending. Your purchase will appear after Google Play confirms it.");
      } else if (screen === "upgrade") navigate("balance");
      return value;
    });
  }
  async function restore() {
    if (!session) { setAuthMode("signin"); navigate("auth"); return; }
    await task(async () => {
      if (!isAndroid) throw Error("Restore purchases from the Android app.");
      const value = await verifyPurchases((await Native.restore()).purchases);
      if (!setAccess(value)) return;
      if (screen === "onboarding-plans" && hasAccess(value)) {
        setKeepIntro(false);
        changeSettings({character:"seraphina",lastOpenedCharacter:"seraphina"});
        navigate("world");
      } else notify("Purchases refreshed for this account.");
    });
  }
  async function toggleFloating() {
    await task(async () => {
      if (!isAndroid)
        throw Error("Floating characters are available in the Android app.");
      if (!settings.floating && (!currentPlan(access) || !ownsCharacter(access,character.id)))
        throw Error("Activate your membership first.");
      const result = await Native.setOverlay({
        enabled: !settings.floating,
        character: settings.character,
        size: settings.size,
        expiresAt: access.expiresAt,
      });
      changeSettings({ floating: result.enabled });
      if (result.permissionRequired)
        notify(
          "Enable “Display over other apps”, then return and enable floating mode.",
        );
    });
  }
  async function openNotes() {
    if (!session) throw Error("Sign in to see your conversation notes.");
    const result = await api("android-access", {action:"memory",operation:"list",character:character.id});
    if (sessionRef.current?.user.id !== session.user.id) return;
    if (result.memoryVersion === 2) {
      setLegacyNotes(null);
      setMemory(result.notes);
      setEditingNote(null);
      navigate("memory");
      return;
    }
    const { data, error } = await cloud
      .from("companion_memory")
      .select("notes")
      .eq("user_id", session.user.id)
      .maybeSingle();
    if (error) throw error;
    if (sessionRef.current?.user.id !== session.user.id) return;
    setLegacyNotes(data?.notes || "");
    setMemory((data?.notes || "").split("\n").map(note => ({note,scope:"shared"})));
    setEditingNote(null);
    navigate("memory");
  }
  async function clearRecent() {
    if (!session || !confirm("Clear recent call summaries and greeting history for all characters? Saved notes, archived memories and moods will stay.")) return;
    await task(async () => {
      const result=await api("android-access",{action:"memory",operation:"clear_recent",character:character.id,payload:{confirm:true}});
      if(!result.cleared) throw Error("Could not clear recent calls. Try again.");
      invalidateRecall();
      await openNotes();
      notify("Recent calls cleared.");
    });
  }
  const matchingNotes = memory.map((item,index)=>({...item,index})).filter(item=>
    item.note.trim() && [item.note,item.scope==="shared"?"All characters":characterById(item.scope).name]
      .join(" ").toLowerCase().includes(noteQuery.trim().toLowerCase()));
  async function clearMemories() {
    if (!session || !confirm("Delete all saved notes, call summaries and character moods for this account? This cannot be undone. Reminders will stay.")) return;
    await task(async () => {
      const result = await api("android-access", {action:"memory",operation:"clear",character:character.id,payload:{confirm:true}});
      if (!result.cleared) throw Error("Could not clear memories. Try again.");
      invalidateRecall();
      await openNotes();
      notify("Memories cleared.");
    });
  }
  async function updateNote(index, replacement) {
    invalidateRecall();
    await task(async () => {
      if (!session) throw Error("Sign in to edit your conversation notes.");
      if (legacyNotes === null) {
        const {id,note} = memory[index];
        const result = await api("android-access", {
          action:"memory",operation:replacement === null ? "delete" : "edit",
          character:character.id,payload:{id,previous:note,note:replacement}
        });
        if (result.invalid || result.duplicate) throw Error(`Use a unique note of up to ${memory[index].unresolved ? 160 : 320} characters.`);
        await openNotes();
        notify(result.conflict ? "This note changed. Review it and try again." :
          result.deleted ? "Note deleted." : result.saved ? "Note updated." : "Please try again.");
        return;
      }
      const notes = legacyNotes.split("\n");
      if (replacement === null) notes.splice(index, 1);
      else {
        const paragraph = replacement.replace(/\s+/g, " ").trim();
        if (!paragraph || paragraph.length > 160)
          throw Error("Enter one paragraph of up to 160 characters.");
        notes[index] = paragraph;
      }
      const { data, error } = await cloud
        .from("companion_memory")
        .update({ notes: notes.join("\n") })
        .eq("user_id", session.user.id)
        .eq("notes", legacyNotes)
        .select("notes")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        await openNotes();
        notify("Your notes changed on another device. Review them and try again.");
        return;
      }
      setLegacyNotes(data.notes);
      setMemory(data.notes.split("\n").map(note => ({note,scope:"shared"})));
      setEditingNote(null);
      notify(replacement === null ? "Note deleted." : "Note updated.");
    });
  }
  const Header = ({ title, back }) => (
    <header className="page-header">
      <button
        className="icon"
        aria-label="Go back"
        onClick={back || goBack}
      >
        <ArrowLeft />
      </button>
      {title === "Anime Buddy" ? <Brand /> : <span>{title}</span>}
    </header>
  );
  const legal = (
    <div className="legal">
      <button onClick={() => external("terms.html")}>Terms</button>
      <button onClick={() => external("privacy.html")}>Privacy</button>
      {screen !== "help" && <button onClick={() => navigate("help")}>Help</button>}
    </div>
  );

  useEffect(() => {
    if (!boot || !session || !restorableScreens.includes(screen)) return;
    try {
      localStorage.setItem("buddy-page:" + session.user.id, JSON.stringify({
        screen, tab: shopTab, character: character.id,
      }));
    } catch {}
  }, [boot, session, screen, shopTab, character.id]);

  useEffect(() => {
    if (notice || (boot && (screen !== "world" || roomReady))) {
      window.dispatchEvent(new CustomEvent("buddy-ready", {
        detail: { immediate: Boolean(notice) },
      }));
    }
  }, [boot, notice, screen, roomReady]);
  if (!boot) return notice ? (
    <main className="boot"><p>{notice}</p><button className="primary" onClick={() => location.reload()}>Try again</button></main>
  ) : null;
  return (
    <main className={"app " + (busy ? "busy" : "")}>
      {((screen === "onboarding" || (["onboarding-plans","help"].includes(screen) && keepIntro)) && (session || demoOnboarding)) && (
        <div hidden={screen!=="onboarding"}>
          <Onboarding key={demoOnboarding?"preview":session.user.id} userId={session?.user.id}
            demo={demoOnboarding} onPlans={showOnboardingPlans} onExit={closeOnboarding}
            backSignal={onboardingBack}/>
        </div>
      )}
      {screen === "onboarding-plans" && (
        <section className="page commerce-page onboard-paywall">
          {keepIntro ? <Header title="Choose a plan" back={backFromOnboardingPlans}/> :
            <header className="page-header"><span>Choose a plan</span></header>}
          <div className="page-body">
            <div className="paywall-hero" aria-hidden="true">
              <img src="/assets/paywall/seraphina-peek.webp" alt="" fetchPriority="high"/>
            </div>
            {[[plusSku,"Plus",2,"$12.99"],[proSku,"Pro",5,"$24.99"]].map(([sku,name,hours,fallback])=>
              <button type="button" key={sku} className="commerce-card commerce-plan"
                aria-pressed={selectedPlan===sku} onClick={()=>setSelectedPlan(sku)}>
                <span><strong>{name}</strong><small>{hours} voice hours per month</small></span>
                <b>{offers[sku]?.price || fallback}/mo</b>
              </button>
            )}
            <p className="plan-detail">Voice time is shared across your characters. Purchased hours carry over.</p>
            {session && !verified && !demoOnboarding ? (
              <button className="primary" disabled={busy} onClick={()=>task(()=>refreshAccess())}>Retry membership check</button>
            ) : (
              <button className="primary" disabled={busy || demoOnboarding} onClick={()=>buy(selectedPlan)}>Continue to checkout</button>
            )}
            <button className="text-button" disabled={busy || demoOnboarding} onClick={restore}>Restore purchases</button>
            {demoOnboarding && <div className="preview-notice">Preview only · Checkout and restore are off.
              <button className="text-button" onClick={closeOnboarding}>Exit onboarding preview</button></div>}
            {!keepIntro && !demoOnboarding && <button className="text-button" onClick={closeOnboarding}>Sign out</button>}
            {legal}
          </div>
        </section>
      )}
      {screen === "auth" && (
        <section className="auth page onboard-auth">
          <img className="onboard-brand" src="/buddy.png" alt="" />
          <div className="auth-art" />
          <div className="page-body">
            <h1>
              {authMode === "signup"
                ? "Make yourself at home"
                : authMode === "reset"
                  ? "Reset your password"
                  : authMode === "update"
                    ? "Choose a new password"
                    : "Anime Buddy"}
            </h1>
            <form onSubmit={authenticate} key={authMode}>
              {authMode !== "update" && (
                <label>
                  Email
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    required
                    placeholder="Enter your email"
                  />
                </label>
              )}
              {authMode !== "reset" && (
                <label>
                  Password
                  <div className="password-field">
                    <input
                      type={showPassword ? "text" : "password"}
                      name="password"
                      minLength={6}
                      maxLength={128}
                      autoComplete={
                        authMode === "signin"
                          ? "current-password"
                          : "new-password"
                      }
                      required
                      placeholder="At least 6 characters"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </div>
                </label>
              )}
              {authMode === "signin" && (
                <button
                  className="forgot"
                  type="button"
                  onClick={() => setAuthMode("reset")}
                >
                  Forgot password?
                </button>
              )}
              <button disabled={busy} className="primary">
                {busy
                  ? "Please wait…"
                  : authMode === "signup"
                    ? "Create account"
                    : authMode === "reset"
                      ? "Send reset link"
                      : authMode === "update"
                        ? "Save password"
                        : "Sign in"}
              </button>
            </form>
            {["signup", "signin"].includes(authMode) && (
              <>
                <button
                  className="google-button"
                  disabled={busy}
                  onClick={() => task(googleSignIn)}
                >
                  Continue with Google
                </button>

              </>
            )}
            <button
              className="text-button"
              onClick={() =>
                setAuthMode(authMode === "signin" ? "signup" : "signin")
              }
            >
              {authMode === "signin"
                ? "New here? Create account"
                : "Already registered? Sign in"}
            </button>
            {debug && <button className="text-button" onClick={()=>{
              setDemoOnboarding(true);
              setKeepIntro(false);
              navigate("onboarding");
            }}>Preview onboarding · test build</button>}

            {authMode === "signin" && <p className="small centered">Sign in with your original account to restore purchases.</p>}
          </div>
        </section>
      )}
      {["membership", "plans", "shop", "balance", "upgrade"].includes(screen) && (
        <section className="page commerce-page">
          <Header title={{membership:"Plans", plans:"Plans", shop:"Shop", balance:"Voice Balance", upgrade:"Upgrade to Pro"}[screen]}
            />
          <div className="page-body">
            <Commerce screen={screen === "membership" ? "plans" : screen} tab={shopTab}
              onTab={tab => screen === "shop" ? setShopTab(tab) : openShop(tab)}
              characters={characters} access={access} offers={offers} busy={busy}
              onNavigate={navigate} onBuy={buy} onRestore={restore} onError={notify} />
          </div>
        </section>
      )}
      {screen === "characters" && (
        <section className="page characters">
          <div className="top-line">
            <Brand />
            <button className="shop-link" onClick={() => openShop()}><Storefront size={19}/>Shop</button>
            <button
              className="icon"
              aria-label="Account"
              onClick={() => navigate("account")}
            >
              <UserCircle />
            </button>
          </div>
          <div className="page-body">
            <h1>Who are we visiting?</h1>
            <p>Choose a world to enter.</p>
            <div className="character-list">
              {characters.map((c) => (
                <button
                  key={c.id}
                  aria-pressed={settings.character === c.id}
                  className={
                    "character-card " +
                    (settings.character === c.id ? "selected" : "")
                  }
                  style={{ backgroundImage: `url(/worlds/${c.id}.webp)` }}
                  onClick={() => ownsCharacter(access, c.id) ? changeSettings({ character: c.id }) : openShop()}
                >
                  <span>
                    <strong>{c.name}</strong>
                    <small>{ownsCharacter(access, c.id) ? c.description : "Unlock in Shop"}</small>
                  </span>
                  {settings.character === c.id && <Check className="chosen-mark" weight="bold"/>}
                  <img src={c.sprite} alt="" />
                </button>
              ))}
            </div>
            <button
              className="primary"
              onClick={() => {
                if (ownsCharacter(access, character.id)) {
                  changeSettings({ lastOpenedCharacter: character.id });
                  if (isAndroid && currentPlan(access) && settings.floating) {
                    Native.setOverlay({ enabled: true, character: character.id, size: settings.size,
                      expiresAt: access.expiresAt }).catch(error => notify(error.message));
                  }
                  navigate("world");
                }
                else openShop();
              }}
            >
              Enter {character.name}'s world
            </button>

          </div>
        </section>
      )}
      {screen === "world" && (
        <World
          roomBack={roomBack}
          onRoomReady={setRoomReady}
          character={character}
          settings={{
            ...settings,
            privateNext, consumePrivate:()=>setPrivateNext(false),
            onBehavior: (behavior) => changeSettings({ behavior }),
          }}
          onBack={() => navigate("characters")}
          onSettings={openSettings}
          onVoiceStatus={setVoiceConnected}
          access={access}
          voiceAllowed={Boolean(session && access.remainingSeconds > 0 && ownsCharacter(access, character.id))}
          onBalance={applyVoiceBalance}
          onBuyHours={buy}
          onOpenHours={() => openShop("hours")}
          offers={offers}
          checkoutBusy={busy}
          floatingVoiceRequest={floatingVoiceRequest}
          onFloatingVoiceRequestHandled={() => setFloatingVoiceRequest(false)}
          onError={notify}
        />
      )}
      {screen === "settings" && (
        <section className="page">
          <Header title="Settings" />
          <div className="page-body settings">
            <h2>Experience</h2>
            <Row
              label="Default character"
              value={character.name}
              onClick={() => navigate("characters")}
              icon={UserCircle}
            />
            <Row label="Default behavior">
              <div className="behavior-switch small-switch">
                {["calm", "playful"].map((mode) => (
                  <button
                    key={mode}
                    aria-pressed={settings.behavior === mode}
                    className={settings.behavior === mode ? "selected" : ""}
                    onClick={() => changeSettings({ behavior: mode })}
                  >
                    {mode === "calm" ? "Calm" : "Playful"}
                  </button>
                ))}
              </div>
            </Row>
            {userId && <LanguageStyle key={userId} user={session.user} />}
            <h2>Privacy & access</h2>
            <Toggle
              label="Conversation memory"
              value={settings.memory}
              onChange={() => changeSettings({ memory: !settings.memory })}
            />
            {settings.memory && <Toggle label="Keep next voice call out of memory"
              value={privateNext} onChange={()=>setPrivateNext(v=>!v)} />}
            <Row
              label="Saved memories"
              onClick={() => {setNoteLimit(30);setNoteQuery("");task(openNotes);}}
            />
            <Row label="Reminders & notifications" value={settings.reminders?.enabled?"On":"Off"} onClick={()=>navigate("reminders")} />
            <Row
              label="Floating character"
              value={settings.floating ? "On" : "Off"}
              onClick={() => navigate("floating")}
            />
            <Row
              label="Account & membership"
              onClick={() => navigate("account")}
            />
            <Row label="Help & FAQ" onClick={() => navigate("help")} />
            <p className="small">
              Permissions are requested when you enable a feature.
            </p>
          </div>
        </section>
      )}
      {screen === "floating" && (
        <section className="page">
          <Header title="Floating character" />
          <div className="page-body">
            <div className="floating-preview" style={{backgroundImage:`url(/worlds/${character.id}.webp)`, "--preview-size":`${settings.size}px`}}>
              <img
                src={character.sprite}
                alt="Preview of the floating character"
              />
              <span>Need a hand?</span>
            </div>
            <p className="centered">
              A little company while you use other apps.
            </p>
            <Toggle
              label="Show over other apps"
              value={settings.floating}
              onChange={toggleFloating}
            />
            <p className="small">Off by default. Enable when you want it.</p>
            <h2>Size</h2>
            <div className="behavior-switch">
              {[
                [110, "Small"],
                [140, "Medium"],
                [180, "Large"],
              ].map(([size, label]) => (
                <button
                  key={size}
                  aria-pressed={settings.size === size}
                  className={settings.size === size ? "selected" : ""}
                  onClick={() => {
                    changeSettings({ size });
                    if (settings.floating && currentPlan(access) && ownsCharacter(access,character.id))
                      task(() =>
                        Native.setOverlay({
                          enabled: true,
                          character: settings.character,
                          size,
                          expiresAt: access.expiresAt,
                        }),
                      );
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              className="primary"
              onClick={toggleFloating}
              disabled={busy}
            >
              {settings.floating
                ? "Hide floating character"
                : "Enable floating mode"}
            </button>
            <p className="small centered">
              Android will ask for display-over-apps access.
              <br />
              You can hide her anytime.
            </p>
          </div>
        </section>
      )}
      {screen === "account" && (
        <section className="page">
          <Header title="Your account" />
          <div className="page-body">
            <div className="account-summary">
              <UserCircle size={48} />
              <div>
                <strong>Your account</strong>
                <p>{session?.user.email || "Signed out"}</p>
              </div>
            </div>
            <Row icon={Crown} label="Plans" value={access.plan === "pro" ? "Pro" : access.active ? "Plus" : "No active plan"} onClick={() => navigate("plans")} />
            <Row icon={Wallet} label="Voice Balance" value={Math.ceil((access.remainingSeconds || 0) / 60) + " min"} onClick={() => navigate("balance")} />
            <Row icon={Storefront} label="Shop" onClick={() => openShop()} />
            {access.active && <button className="text-button" onClick={() => task(() =>
              Browser.open({url: "https://play.google.com/store/account/subscriptions?sku=" +
                (access.plan === "pro" ? proSku : plusSku) + "&package=" + androidPackageName}))}>Manage subscription</button>}
            <button className="text-button" disabled={busy} onClick={restore}>
              Restore purchases
            </button>
            <Row icon={GearSix} label="Settings" onClick={openSettings} />
            <Row label="Help & FAQ" onClick={() => navigate("help")} />
            {debug && <Row label="Preview onboarding" onClick={()=>{
              setDemoOnboarding(true);
              setKeepIntro(false);
              navigate("onboarding");
            }}/>}
            <Row
              label="Privacy policy"
              onClick={() => external("privacy.html")}
            />
            <Row label="Terms" onClick={() => external("terms.html")} />
            <button
              className="account-action"
              onClick={() =>
                task(async () => {
                  if (isAndroid) await Native.setOverlay({ enabled: false });
                  await cloud.auth.signOut();
                  navigate("auth");
                })
              }
            >
              <SignOut />
              Sign out
            </button>
            {session && (
              <button
                className="account-action danger"
                onClick={() => {
                  if (
                    confirm(
                      "Delete your account and saved data? This is permanent. Cancel your Google Play subscription separately to stop billing.",
                    )
                  )
                    task(async () => {
                      await api("android-access", { action: "deleteAccount" });
                      await cloud.auth.signOut();
                      navigate("auth");
                    });
                }}
              >
                <Trash />
                Delete account
              </button>
            )}
          </div>
        </section>
      )}
      {screen === "reminders" && <section className="page"><Header title="Reminders & notifications"/><Reminders settings={settings} changeSettings={changeSettings} character={character} user={session?.user.id} notify={notify}/></section>}
      {screen === "memory" && (
        <section className="page">
          <Header title="Saved memories" />
          <div className="page-body">
            <p>
              {settings.memory
                ? "Preferences can be shared across characters. Each character keeps separate notes, follow-ups and recent call summaries. If a disagreement is still on her mind, you can edit the reason or delete it to reset her mood."
                : "Conversation memory is off. You can still edit or delete saved notes."}
            </p>
            {!memory.some(item => item.note.trim()) && <p>No notes saved yet.</p>}
            {memory.length>0 && <input type="search" aria-label="Search saved memories" placeholder="Search notes or a character" value={noteQuery}
              onChange={e=>{setNoteQuery(e.target.value);setNoteLimit(30);setEditingNote(null);}} />}
            {noteQuery && !matchingNotes.length && <p>No matching memories.</p>}
            {legacyNotes === null && memory.some(item=>item.summary) &&
              <button className="text-button" disabled={busy} onClick={clearRecent}>Clear recent calls</button>}
            {legacyNotes === null && <button className="text-button" disabled={busy} onClick={clearMemories}>Clear all memories</button>}
            {matchingNotes.slice(0,noteLimit).map(({note, scope, follow_up, summary, unresolved, archive, moment, dueDate, id, index}) => (
              <article className="memory-note" key={id || index}>
                <small>{scope === "shared" ? "All characters" : characterById(scope).name}{unresolved ? " · Still on her mind" : summary ? " · Call summary" : archive ? " · Archive" : moment ? " · Shared moment" : follow_up ? " · Follow-up" + (dueDate ? " · "+dueDate : "") : ""}</small>
                {editingNote?.index === index ? (
                  <>
                    <textarea
                      aria-label="Edit saved note"
                      value={editingNote.text}
                      onChange={(event) => setEditingNote({ index, text: event.target.value })}
                      maxLength={legacyNotes === null && !unresolved ? 320 : 160}
                      rows={3}
                    />
                    <button className="text-button" disabled={busy} onClick={() => updateNote(index, editingNote.text)}>Save note</button>
                    <button className="text-button" disabled={busy} onClick={() => setEditingNote(null)}>Cancel</button>
                  </>
                ) : (
                  <>
                    <p>{note}</p>
                    <div className="memory-note-actions">
                      <button className="text-button" disabled={busy} onClick={() => setEditingNote({ index, text: note })}>Edit</button>
                      <button className="text-button" disabled={busy} onClick={() => {
                        if (confirm("Delete this note?")) updateNote(index, null);
                      }}>Delete</button>
                    </div>
                  </>
                )}
              </article>
            ))}
            {matchingNotes.length>noteLimit && <button className="text-button" onClick={()=>setNoteLimit(n=>n+30)}>Show more memories</button>}
          </div>
        </section>
      )}
      {screen === "help" && (
        <section className="page">
          <Header title="Help & FAQ" />
          <div className="page-body">
            <h2>Getting started</h2>
            <p>
              Choose a character, then enter her world. Playful chooses
              activities automatically. Calm keeps her peaceful.
            </p>
            <h2>Live voice</h2>
            <p>
              Tap Talk and allow microphone access. You can ask her to walk,
              dance, garden, jump, wave, or show an expression. Connected time,
              including silence, uses monthly minutes first, then purchased minutes.
            </p>
            <h2>Floating mode</h2>
            <p>
              Enable it in Settings to bring your buddy over other apps. Drag to
              move her, tap the mic for voice, or use the notification to hide her.
            </p>
            <h2>Purchases</h2>
            <p>
              Membership is billed through Google Play. Use Restore purchases
              after reinstalling. Cancellation stops the next renewal, and your
              paid access lasts until the current period ends.
            </p>
            <button
              className="outline"
              onClick={() => external("support.html")}
            >
              Contact support
            </button>
            {legal}
          </div>
        </section>
      )}
      {notice && (
        <div className="notice" role="alert">
          <span>{notice}</span>
          <button
            className="icon"
            onClick={() => setNotice("")}
            aria-label="Dismiss message"
          >
            <X />
          </button>
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")).render(<Application />);
