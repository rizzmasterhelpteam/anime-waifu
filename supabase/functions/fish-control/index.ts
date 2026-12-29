import { authorize, balanceRequest } from "../android-fish/backend.ts";

// Only the relay can request a private session or submit metering events.
// Store the SHA-256 fingerprint here. The random token lives in Railway.
const fingerprint = "e7d408b85a6a0196be286a5e413889d896b6cf10540d0f1c9a9982f370340940";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const token = req.headers.get("x-relay-token") ?? "";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  if (Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("") !== fingerprint) {
    return new Response(null, { status: 403 });
  }
  const path = new URL(req.url).pathname;
  if (path.endsWith("/authorize")) return authorize(req);
  if (!path.endsWith("/balance")) return new Response(null, { status: 404 });
  const { user, id, action } = await req.json();
  if (!user || !id || !["check", "meter", "end"].includes(action)) {
    return new Response(null, { status: 400 });
  }
  return balanceRequest(user, id, action);
});
