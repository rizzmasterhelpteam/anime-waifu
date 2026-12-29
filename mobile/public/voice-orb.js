(() => {
  const orb = document.getElementById("voice-orb");
  let connected = false, timer;
  function show(state, level = 0) {
    clearTimeout(timer);
    if (orb.dataset.state !== state) orb.dataset.state = state;
    orb.style.setProperty("--pulse", String(1 + .24 * Math.min(1, Math.max(0,level))));
  }
  window.floatingSignal = (state, level = 0) => {
    if (state === "listening" || state === "speaking" || state === "thinking") {
      if (!connected) return;
      if (state === "thinking" && orb.dataset.state !== "listening") return;
      show(state, level);
      // Bound transient cues even when an interruption drops the last audio frame.
      timer = setTimeout(() => show("on"), state === "thinking" ? 4000 : state === "listening" ? 680 : 320);
      return;
    }
    connected = state === "on";
    show(state);
  };
})();
