import { serveLab } from "./lab.ts";
import { serveFish, type VoiceBackend } from "./relay.ts";

const url = Deno.env.get("SUPABASE_URL");
const token = Deno.env.get("RELAY_TOKEN");
const key = Deno.env.get("OPENROUTER_API_KEY");
const fishKey = Deno.env.get("FISH_API_KEY");
const inworldKey = Deno.env.get("INWORLD_API_KEY")?.trim().replace(/^Basic\s+/i, "");
if (!url || !token || !key || (!fishKey && !inworldKey)) throw Error("Missing voice relay configuration");

const control = url + "/functions/v1/fish-control";
const backend: VoiceBackend = {
  async authorize(request) {
    return fetch(control + "/authorize", {
      method: "POST",
      headers: {
        "x-relay-token": token,
        authorization: request.headers.get("authorization") ?? "",
        "content-type": "application/json",
      },
      body: await request.text(),
      signal: AbortSignal.timeout(12000),
    });
  },
  balanceRequest(user, id, action) {
    return fetch(control + "/balance", {
      method: "POST",
      headers: { "x-relay-token": token, "content-type": "application/json" },
      body: JSON.stringify({ user, id, action }),
      signal: AbortSignal.timeout(5500),
    });
  },
};

Deno.serve({ port: Number(Deno.env.get("PORT") ?? 8080) }, (req) => {
  const path = new URL(req.url).pathname;
  if (path === "/health") return Response.json({ ok: true });
  if (path === "/lab") return serveLab(req, key);
  if (path !== "/voice") return new Response(null, { status: 404 });
  return serveFish(req, key, backend, fishKey, inworldKey);
});
