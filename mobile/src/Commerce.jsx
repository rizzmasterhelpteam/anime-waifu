import React, { useEffect, useRef, useState } from "react";
import { CalendarBlank, Stack, Play, SpeakerSlash } from "@phosphor-icons/react";

export const plusSku = "anime_assistant_plus";
export const proSku = "anime_buddy_pro";
export const packs = [
  { sku: "buddy_voice_1h", hours: 1, price: "$6.99", rate: "$6.99" },
  { sku: "buddy_voice_3h", hours: 3, price: "$18.99", rate: "$6.33" },
  { sku: "buddy_voice_6h", hours: 6, price: "$34.99", rate: "$5.83" },
];
export const characterSkus = { gothic_red: "buddy_crimson", demon_queen: "buddy_demon_queen" };
export const shopSkus = [plusSku, proSku, ...Object.values(characterSkus), ...packs.map(pack => pack.sku)];
const previewLines = {
  seraphina: "Hey, bestie. I saved you the good seat. Naturally, it’s next to me.",
  gothic_red: "You’re finally here! I made something for you. Do you want to see it?",
  demon_queen: "Ah, there you are, mortal. I suppose the throne room can spare you a minute.",
};

export function ownsCharacter(access, id) {
  return access.ownedCharacters?.includes(id) ?? (access.active || id === "seraphina");
}

export function PackOptions({ offers, onBuy, busy }) {
  return <div className="commerce-stack">
    {packs.map(pack => {
      const offer = offers[pack.sku];
      const rate = offer?.currency
        ? new Intl.NumberFormat(undefined, { style: "currency", currency: offer.currency }).format(offer.micros / 1e6 / pack.hours)
        : pack.rate;
      return <article className="commerce-card" key={pack.sku}>
        <div>
          {pack.hours === 6 && <span className="commerce-badge">Best value</span>}
          <strong>{pack.hours} {pack.hours === 1 ? "hour" : "hours"}</strong>
          <small>{rate} per hour</small>
        </div>
        <button className="commerce-pill" disabled={busy} onClick={() => onBuy(pack.sku)}>
          {offer?.price || pack.price}
        </button>
      </article>;
    })}
  </div>;
}

export function CallHoursSheet({ offers, busy, onBuy, onClose }) {
  return <section className="call-buy-sheet" role="dialog" aria-label="Add voice hours">
    <h2>Add voice hours</h2>
    <PackOptions offers={offers} busy={busy} onBuy={onBuy} />
    <button className="text-button" disabled={busy} onClick={onClose}>Close</button>
  </section>;
}

export default function Commerce({ screen, tab, onTab, characters, access, offers, busy, onBuy, onNavigate, onRestore, onError }) {
  const [playing, setPlaying] = useState(null);
  const currentPreview = useRef(null);
  useEffect(() => {
    setPlaying(null);
    return () => {
      currentPreview.current = null;
      window.speechSynthesis?.cancel();
    };
  }, [screen, tab]);
  function preview(character) {
    if (!window.speechSynthesis) {
      onError("Voice preview is unavailable on this device.");
      return;
    }
    currentPreview.current = null;
    window.speechSynthesis.cancel();
    if (playing === character.id) { setPlaying(null); return; }
    setPlaying(character.id);
    const speech = new SpeechSynthesisUtterance(previewLines[character.id]);
    speech.pitch = character.id === "gothic_red" ? 1.25 : character.id === "demon_queen" ? .82 : 1.06;
    currentPreview.current = speech;
    speech.onend = speech.onerror = event => {
      if (currentPreview.current !== speech) return;
      currentPreview.current = null;
      setPlaying(null);
      if (event.type === "error") onError("Voice preview is unavailable on this device.");
    };
    window.speechSynthesis.speak(speech);
  }
  const currentPlan = access.plan ?? (access.active ? "plus" : null);
  // Long-lived test access uses the maximum date instead of a billing cycle.
  const expiry = access.active && access.expiresAt ? new Date(access.expiresAt) : null;
  const renewal = expiry && Number.isFinite(expiry.getTime()) && expiry.getUTCFullYear() < 9999
    ? expiry.toLocaleDateString(undefined, {day:"numeric", month:"short",year:"numeric"}) : null;
  const monthly = access.monthlySeconds ?? Math.max(0,(access.remainingSeconds || 0)-(access.purchasedSeconds || 0));
  const total = Math.ceil((monthly+(access.purchasedSeconds || 0))/60);
  if (screen === "plans") return <>
    <h1>{currentPlan ? "Your plan" : "Choose a plan"}</h1>
    <p className="plan-detail">{renewal ? "Current period ends " + renewal : "Monthly voice time for all your characters."}</p>
    <div className="commerce-stack">
      {[{ id:"plus", sku:plusSku, title:"Plus", hours:2, price:"$12.99" }, { id:"pro", sku:proSku, title:"Pro", hours:5, price:"$24.99" }].map(plan =>
        <button type="button" className="commerce-card commerce-plan" aria-current={currentPlan === plan.id} key={plan.id}
          disabled={busy || currentPlan === plan.id || (currentPlan === "pro" && plan.id === "plus")}
          onClick={() => currentPlan === "plus" && plan.id === "pro" ? onNavigate("upgrade") : onBuy(plan.sku)}>
          <span><strong>{plan.title}</strong><small>{plan.hours} voice hours per month</small></span>
          <span><b>{offers[plan.sku]?.price || plan.price}/mo</b>{currentPlan === plan.id ? <small>Current plan</small> :
            currentPlan === "plus" && <small>View upgrade</small>}</span>
        </button>)}
    </div>
    <button className="text-button" onClick={onRestore} disabled={busy}>Restore purchases</button>
  </>;
  if (screen === "upgrade") return <div className="commerce-upgrade">
    <img src="/buddy.png" alt="" />
    <h1>Upgrade to Pro</h1>
    <p>{offers[proSku]?.price || "$24.99"}/month at renewal</p>
    <ul className="commerce-checks">
      <li>+3 monthly voice hours today</li>
      <li>5 hours at renewal</li>
      <li>Purchased minutes kept</li>
      {renewal && <li>Renewal stays on {renewal}</li>}
    </ul>
    <button className="primary" onClick={() => onBuy(proSku)} disabled={busy}>Confirm upgrade</button>
  </div>;
  if (screen === "balance") return <>
    <div className="balance-summary">
      <small>Available across your characters</small>
      <h1>{total} min left</h1>
    </div>
    <div className="commerce-stack">
      <article className="commerce-card"><CalendarBlank size={24} /><div>
        <strong>Monthly</strong>
        <small>{renewal ? "Through " + renewal : access.active ? "Active plan" : "No active plan"}</small>
      </div><b>{Math.ceil(monthly/60)} min</b></article>
      <article className="commerce-card"><Stack size={24} /><div>
        <strong>Purchased</strong><small>Doesn’t expire</small>
      </div><b>{Math.ceil((access.purchasedSeconds || 0)/60)} min</b></article>
    </div>
    <p className="small">Monthly minutes are used first, then purchased minutes.</p>
    <button className="primary commerce-bottom" onClick={() => onTab("hours")}>Add hours</button>
  </>;
  return <>
    <div className="commerce-tabs" aria-label="Shop section">
      <button aria-pressed={tab === "characters"} onClick={() => onTab("characters")}>Characters</button>
      <button aria-pressed={tab === "hours"} onClick={() => onTab("hours")}>Voice Hours</button>
    </div>
    {tab === "hours" ? <>
      <h1>Buy voice hours</h1>
      <p className="plan-detail">One-time purchases. Your extra minutes never expire.</p>
      <PackOptions offers={offers} busy={busy} onBuy={onBuy} />
    </> : <>
      <h1>Characters</h1>
      <p className="plan-detail">Preview each voice for free. Unlocking a character doesn’t add voice time.</p>
      <div className="commerce-stack">
        {characters.map(character => {
          const owned = ownsCharacter(access, character.id);
          const sku = characterSkus[character.id];
          return <article className="commerce-card commerce-character" key={character.id}>
            <div className="commerce-art" style={{ backgroundImage: "url(/worlds/" + character.id + ".webp)" }}>
              <img src={character.sprite} alt="" />
            </div>
            <div><strong>{character.name}</strong><small>{character.description}</small>
              <div className="commerce-actions">
                <button className="commerce-pill secondary" aria-label={(playing === character.id ? "Stop " : "Preview ") + character.name} onClick={() => preview(character)}>
                  {playing === character.id ? <SpeakerSlash /> : <Play />}
                  {playing === character.id ? "Stop" : "Preview"}
                </button>
                {owned ? <span className="commerce-badge">Owned</span> :
                  <button className="commerce-pill" disabled={busy} onClick={() => onBuy(sku)}>{offers[sku]?.price || "$4.99"} · Unlock</button>}
              </div>
            </div>
          </article>;
        })}
      </div>
    </>}
  </>;
}
