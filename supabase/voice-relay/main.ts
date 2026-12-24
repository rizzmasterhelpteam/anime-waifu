// Run as a long-lived Deno service behind TLS.
const googleProvider = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

export function createVoiceRelay(base: string, key: string, provider = googleProvider) {
  const headers = { apikey:key, Authorization:"Bearer "+key, "Content-Type":"application/json" };
  return async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    if (url.pathname !== "/voice" || request.headers.get("upgrade")?.toLowerCase() !== "websocket")
      return new Response("WebSocket required", { status: 426 });
    const ticket = url.searchParams.get("access_token");
    if (!ticket || !/^[0-9a-f-]{36}$/.test(ticket)) return new Response("Invalid ticket", { status: 401 });
    const query = new URLSearchParams({ token: "eq." + ticket, expires_at: "gt." + new Date().toISOString() });
    let ticketEntry: {user_id:string;session_id:string;character:string;provider_token:string} | undefined;
    try {
      const result = await fetch(base + "/rest/v1/android_relay_tickets?" + query, {
        method: "DELETE", headers: { ...headers, Prefer: "return=representation" }, signal: AbortSignal.timeout(5000)
      });
      if (!result.ok) return new Response("Voice unavailable", { status: 503 });
      [ticketEntry] = await result.json();
    } catch {
      return new Response("Voice unavailable", { status: 503 });
    }
    if (!ticketEntry) return new Response("Expired ticket", { status: 401 });
    const entry = ticketEntry;

    const { socket: client, response } = Deno.upgradeWebSocket(request);
    const upstream = new WebSocket(provider + "?access_token=" + encodeURIComponent(entry.provider_token));
    upstream.binaryType = "arraybuffer";
    let closed = false;
    let paidUntil = 0;
    let ready = false;
    let connectedAt = 0;
    // Keep the final provider report for each utterance. These are reported
    // token counts (including context), and are not a final billing receipt.
    let latestUsage: Record<string,unknown> | undefined;
    const usageReports: Record<string,unknown>[] = [];
    const decoder = new TextDecoder();
    function captureUsage(frame: string | ArrayBuffer) {
      try {
        const payload = typeof frame === "string" ? frame : decoder.decode(frame);
        if (!payload.includes('"usageMetadata"') && !payload.includes('"turnComplete"')) return;
        const parsed = JSON.parse(payload);
        if (parsed.usageMetadata && typeof parsed.usageMetadata === "object") latestUsage = parsed.usageMetadata;
        if (parsed.serverContent?.turnComplete && latestUsage) {
          usageReports.push(latestUsage);
          latestUsage = undefined;
        }
      } catch { /* Transport validation and forwarding are handled separately. */ }
    }
    async function flushUsage() {
      if (!connectedAt) return;
      const reports = latestUsage ? [...usageReports,latestUsage] : usageReports;
      await fetch(base + "/rest/v1/buddy_ai_usage?on_conflict=id", {
        method:"POST",headers:{...headers,Prefer:"resolution=merge-duplicates,return=minimal"},
        body:JSON.stringify({id:entry.session_id,user_id:entry.user_id,character:entry.character,model,mode:"voice",connected_ms:Math.max(0,Date.now()-connectedAt),reported:{reports}}),
        signal:AbortSignal.timeout(4000)
      });
    }
    let reserving = false;
    // Hold a few frames during the database round trip between paid intervals.
    const toProvider: string[] = [];
    const toClient: (string | ArrayBuffer)[] = [];
    const maxQueuedFrames = 32;
    let setup: string | undefined;
    let model: string;
    let timer: ReturnType<typeof setTimeout>;
    let reservation: Promise<void> | undefined;
    const requestBalance = async (action: string) => {
      const result = await fetch(base + "/rest/v1/rpc/android_commerce", {
        method: "POST", headers, signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ p_user: entry.user_id, p_character: entry.character, p_call: entry.session_id, p_action: action })
      });
      if (!result.ok) throw new Error("Voice balance unavailable");
      return result.json();
    };
    function close(code = 1000, reason = "Call ended") {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      if (client.readyState === WebSocket.OPEN) client.close(code, reason);
      if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) upstream.close();
      void Promise.resolve(reservation).catch(() => {}).then(() => requestBalance("release")).catch(() => {});
      void flushUsage().catch(() => {});
    }
    function startLease(firstMessage?: string) {
      reserving = true;
      reservation = (async () => {
        try {
          const balance = await requestBalance("reserve");
          if (closed) return;
          if (!balance.authorizedMs) {
            client.send(JSON.stringify({ buddyBalance: { ...balance, exhausted: true } }));
            close(4002, "Voice time used up");
            return;
          }
          paidUntil = Date.parse(balance.paidUntil);
          if (!Number.isFinite(paidUntil) || paidUntil <= Date.now()) { close(1011, "Voice balance unavailable"); return; }
          client.send(JSON.stringify({ buddyBalance: balance }));
          if (firstMessage) {
            ready = true;
            connectedAt = Date.now();
            client.send(firstMessage);
          }
          reserving = false;
          for (const frame of toProvider.splice(0)) {
            if (upstream.readyState === WebSocket.OPEN) upstream.send(frame);
          }
          for (const frame of toClient.splice(0)) client.send(frame);
          timer = setTimeout(() => startLease(), Math.max(0, paidUntil - Date.now()));
        } catch {
          close(1011, "Voice balance unavailable");
        }
      })();
    }
    timer = setTimeout(() => close(1011, "Voice setup timed out"), 15000);
    upstream.onopen = () => {
      if (setup) upstream.send(setup);
    };
    client.onmessage = (event) => {
      if (closed || typeof event.data !== "string") return;
      if (event.data.length > 262144) { close(1009, "Voice frame too large"); return; }
      if (!setup) {
        try {
          const requested = JSON.parse(event.data).setup?.model;
          if (requested !== "models/gemini-live-1" && requested !== "models/gemini-3.8-live") {
            close(1008, "Invalid setup");
            return;
          }
          model = requested.slice("models/".length);
        } catch { close(1008, "Invalid setup"); return; }
        setup = event.data;
        if (upstream.readyState === WebSocket.OPEN) upstream.send(setup);
        return;
      }
      if (!ready || upstream.readyState !== WebSocket.OPEN) return;
      if (Date.now() < paidUntil) upstream.send(event.data);
      else if (reserving && toProvider.length < maxQueuedFrames) toProvider.push(event.data);
    };
    upstream.onmessage = (event) => {
      if (closed || client.readyState !== WebSocket.OPEN) return;
      if (!ready) {
        try {
          const payload = typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data);
          if (JSON.parse(payload).setupComplete) { clearTimeout(timer); startLease(payload); }
        } catch { close(1011, "Invalid voice response"); }
        return;
      }
      captureUsage(event.data);
      if (Date.now() < paidUntil) client.send(event.data);
      else if (reserving && toClient.length < maxQueuedFrames) toClient.push(event.data);
    };
    client.onclose = () => close();
    client.onerror = () => close(1011, "Voice connection interrupted");
    upstream.onclose = () => close(1011, "Voice provider disconnected");
    upstream.onerror = () => close(1011, "Voice provider unavailable");
    return response;
  };
}

if (import.meta.main) {
  const base = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !key) throw new Error("Supabase configuration is required.");
  Deno.serve(createVoiceRelay(base,key));
}
