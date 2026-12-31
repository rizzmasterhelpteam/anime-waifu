import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { transformSync } from "esbuild";
import { webcrypto } from "node:crypto";

const source = readFileSync(
  new URL("../../supabase/functions/android-access/index.ts", import.meta.url),
  "utf8",
).replace(/^import[^\n]+\n/, "");
function fixture({ authenticated = true, stale = false } = {}) {
  let handler, recorded;
  const db = {
    rpc: async (name, args) => {
      recorded = { name, args };
      if (name === "android_checked_access") {
        return {data: stale ? {refreshToken:"private-play-receipt"} : {access:{active:false, remainingSeconds:0}}};
      }
      return { data: { active: false, remainingSeconds: 0 } };
    },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
      }),
    }),
    auth: {
      getUser: async () => ({
        data: {
          user: authenticated
            ? { id: "actual-user", is_anonymous: false }
            : null,
        },
      }),
    },
  };
  vm.runInNewContext(
    transformSync(source, { loader: "ts", target: "es2022" }).code,
    {
      createClient: () => db,
      Request,
      Response,
      URL,
      URLSearchParams,
      Uint8Array,
      TextEncoder,
      Date,
      crypto: webcrypto,
      btoa: (value) => Buffer.from(value, "binary").toString("base64"),
      atob: (value) => Buffer.from(value, "base64").toString("binary"),
      Deno: {
        env: {
          get: (key) =>
            ({
              SUPABASE_URL: "https://test.invalid",
              SUPABASE_ANON_KEY: "public",
              SUPABASE_SERVICE_ROLE_KEY: "private",
            })[key],
        },
        serve: (fn) => (handler = fn),
      },
    },
  );
  return {
    request: (body = {}, auth = "Bearer signed-in") =>
      handler(
        new Request("https://test.invalid", {
          method: "POST",
          headers: auth ? { authorization: auth } : {},
          body: JSON.stringify(body),
        }),
      ),
    get recorded() {
      return recorded;
    },
  };
}
test("membership endpoint requires a registered authenticated account", async () => {
  assert.equal((await fixture().request({}, null)).status, 401);
  assert.equal((await fixture({ authenticated: false }).request()).status, 401);
});
test("the server selects the signed-in account, ignoring submitted user IDs", async () => {
  const service = fixture();
  const response = await service.request({ userId: "another-user" });
  assert.equal(response.status, 200);
  assert.equal(service.recorded.name, "android_checked_access");
  assert.equal(service.recorded.args.p_user_id, "actual-user");
  assert.equal((await response.json()).active, false);
});
test("a missing Google Play configuration grants no purchase access", async () => {
  const service = fixture();
  const result = await service.request({
    action: "verify",
    purchaseToken: "forged-token-123456",
  });
  assert.equal(result.status, 503);
  assert.equal(service.recorded, undefined);
});
test("invalid receipts and session IDs are rejected", async () => {
  assert.equal(
    (await fixture().request({ action: "verify", purchaseToken: 4 })).status,
    400,
  );
  assert.equal(
    (await fixture().request({ action: "heartbeat", sessionId: "wrong" }))
      .status,
    400,
  );
});
test("heartbeats and cleanup pass the same lease ID to the atomic meter", async () => {
  const service = fixture(),
    sessionId = "98ac7654-b123-4d56-a789-123456789012";
  await service.request({ action: "heartbeat", sessionId });
  assert.equal(service.recorded.args.p_meter, true);
  assert.equal(service.recorded.args.p_session_id, sessionId);
  await service.request({ action: "end", sessionId });
  assert.equal(service.recorded.args.p_end, true);
});
test("oversized requests cannot reach the entitlement RPC", async () => {
  const service = fixture();
  assert.equal(
    (await service.request({ extra: "x".repeat(9000) })).status,
    413,
  );
  assert.equal(service.recorded, undefined);
});
test("memory requests use the authenticated account and restrict allowed operations", async () => {
  const service = fixture();
  const input = {action:"memory",operation:"search",character:"seraphina",userId:"someone-else",payload:{query:"tea"}};
  assert.equal((await service.request(input)).status,200);
  assert.equal(service.recorded.name,"buddy_memory");
  assert.equal(service.recorded.args.p_user,"actual-user");
  assert.equal((await service.request({...input,operation:"start"})).status,400);
  assert.equal((await service.request({...input,character:"shared"})).status,400);
});
test("journal lookups and markHeard are separate from memory, scoped to authenticated user, and enforce ownership", async () => {
  const service = fixture();
  const input = {action:"journal",operation:"lookup",character:"demon_queen",userId:"someone-else",payload:{query:"orchid"}};
  assert.equal((await service.request(input)).status,200);
  assert.equal(service.recorded.name,"buddy_journal_lookup");
  assert.equal(service.recorded.args.p_user,"actual-user");
  assert.equal(service.recorded.args.p_enforce_ownership,undefined);
  assert.equal((await service.request({action:"journal",operation:"markHeard",character:"seraphina",payload:{entryDate:"2026-12-02"}})).status,200);
  assert.equal(service.recorded.name,"buddy_journal_mark_heard");
  assert.equal((await service.request({action:"journal",operation:"markHeard",character:"seraphina",payload:{entryDate:"bad-date"}})).status,400);
  assert.equal((await service.request({...input,operation:"generate"})).status,400);
  assert.equal((await service.request({...input,character:"invalid"})).status,400);
});

test("stale membership waits for Play and never returns a receipt", async () => {
  const service = fixture({stale:true});
  const response = await service.request({action:"heartbeat"});
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private-play-receipt/);
  assert.equal(service.recorded.name, "android_checked_access");
});
