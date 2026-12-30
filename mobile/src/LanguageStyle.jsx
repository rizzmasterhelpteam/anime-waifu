import React, { useEffect, useRef, useState } from "react";
import { cloud } from "./platform";

function readStyle(user) {
  return user?.user_metadata?.buddy_language_style === "aggressive" ? "aggressive" : "default";
}

export default function LanguageStyle({ user }) {
  const [style,setStyle] = useState(() => readStyle(user));
  const [pending,setPending] = useState(null);
  const [error,setError] = useState("");
  const revision = useRef(0);

  useEffect(() => {
    const request = ++revision.current;
    // Refresh the cached session preference if another device changed it.
    cloud.auth.getUser().then(({data}) => {
      if (request === revision.current && data?.user?.id === user.id) setStyle(readStyle(data.user));
    }).catch(() => {});
    return () => { revision.current++; };
  }, [user.id]);

  async function choose(next) {
    if (pending || (style === next && !error)) return;
    const request = ++revision.current;
    setPending(next);
    setError("");
    try {
      const { data, error } = await cloud.auth.updateUser({data:{buddy_language_style:next}});
      if (error || data?.user?.id !== user.id || readStyle(data.user) !== next) throw Error();
      if (request === revision.current) setStyle(next);
    } catch {
      if (request === revision.current) setError("Couldn't confirm the change. Tap a style to retry.");
    } finally {
      if (request === revision.current) setPending(null);
    }
  }

  return <div className="language-style">
    <h2 id="language-label">Language style</h2>
    <div className="behavior-switch" role="group" aria-labelledby="language-label"
         aria-describedby="language-detail" aria-busy={!!pending}>
      {["default","aggressive"].map(option =>
        <button key={option} disabled={!!pending} aria-pressed={style === option}
          className={style === option ? "selected" : ""} onClick={() => choose(option)}>
          {option === "default" ? "Default" : "Aggressive"}
        </button>)}
    </div>
    <p id="language-detail" aria-live="polite">{error || (pending ? "Saving…" :
      "Aggressive gives Seraphina and Riha sharper roasts and stronger language. Crimson’s your cute little sister, so she won’t swear at you. Changes apply on your next call.")}</p>
  </div>;
}
