const allow = document.getElementById("allow");
const cancel = document.getElementById("cancel");
const statusText = document.getElementById("status");

cancel.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "WAIFU_VOICE_CONTROL", action: "stop" })
    .catch(() => {})
    .finally(() => window.close());
});
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "WAIFU_VOICE_STATUS" || sender.id !== chrome.runtime.id || sender.tab) return;
  if (msg.state === "permission") {
    statusText.textContent = "Background access is still blocked. Save an Allow setting in the browser’s site controls, then retry.";
    allow.disabled = false;
  } else if (msg.state === "blocked") {
    statusText.textContent = msg.notice;
    allow.disabled = false;
  }
});

allow.addEventListener("click", async () => {
  allow.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    stream.getTracks().forEach(track => track.stop());
    statusText.textContent = "Checking background microphone access…";
    const result = await chrome.runtime.sendMessage({ type: "WAIFU_MIC_PERMISSION_GRANTED" });
    if (!result?.ok) throw Error(result?.error || "Could not start voice.");
  } catch (error) {
    statusText.textContent = error.name === "NotAllowedError"
      ? "Microphone access was blocked. Check this page’s browser permissions and Windows microphone access, then retry."
      : error.name === "NotFoundError" ? "Connect a microphone, then retry." : error.message;
    allow.disabled = false;
  }
});
