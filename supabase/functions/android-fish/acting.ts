import type { Fields } from "./dialogue.ts";

// Only server-owned directions reach the synthesizer. No tags in the app transcript.
const directions: Record<string, string> = {
  angry: "[furious][shouting]",
  laughter: "[laughing]",
  excited: "[excited]",
  hushed: "[whispering]",
  hurt: "[sad]",
  sarcastic: "[sarcastic]",
  shocked: "[surprised]",
};

export function actingScript(text: string, beats: Fields[], face?: string) {
  const letters = Array.from(text);
  let last = "", count = 0;
  for (const b of beats) {
    const expression = b.expression ?? (!b.offset ? face : undefined);
    const mood = b.aggression >= 70 || expression === "mad" ? "angry" : b.delivery ||
      (expression === "laugh" ? "laughter" : expression === "surprised" ? "shocked" : undefined);
    if (!mood || !Object.hasOwn(directions, mood) || mood === last || !letters[b.offset] || count >= 5) {
      continue;
    }
    last = mood;
    count++;
    letters[b.offset] = directions[mood] + " " + letters[b.offset];
  }
  return count ? letters.join("") : "";
}

export type Actor = (script: string, signal: AbortSignal, play: (data: Uint8Array) => void) => Promise<void>;

// Pace the PCM so a barge-in can stop delivery, even when inference runs ahead.
export function fishActor(key: string, voice: string): Actor {
  return async (script, signal, play) => {
    const startup = new AbortController();
    const timer = setTimeout(() => startup.abort(), 4500);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const response = await fetch("https://api.fish.audio/v1/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key, model: "s3-pro" },
        body: JSON.stringify({
          text: script,
          reference_id: voice,
          format: "pcm",
          sample_rate: 24000,
          latency: "balanced",
        }),
        signal: AbortSignal.any([signal, startup.signal, AbortSignal.timeout(90000)]),
      });
      if (
        !response.ok || !response.body ||
        !/audio|octet-stream/i.test(response.headers.get("content-type") || "")
      ) {
        await response.body?.cancel();
        throw Error("tts_" + response.status);
      }
      reader = response.body.getReader();
      let deadline = 0, carry = new Uint8Array(0);
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const data = new Uint8Array(carry.length + value.length);
        data.set(carry);
        data.set(value, carry.length);
        let pos = 0;
        for (; pos + 1920 <= data.length; pos += 1920) {
          if (deadline > performance.now()) {
            await new Promise((resolve) => setTimeout(resolve, deadline - performance.now()));
          }
          signal.throwIfAborted();
          clearTimeout(timer);
          play(data.subarray(pos, pos + 1920));
          deadline = Math.max(deadline, performance.now()) + 40;
        }
        carry = data.slice(pos);
      }
      signal.throwIfAborted();
      if (carry.length > 1) play(carry.subarray(0, carry.length & ~1));
    } finally {
      clearTimeout(timer);
      await reader?.cancel().catch(() => {});
    }
  };
}
