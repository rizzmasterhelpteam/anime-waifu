import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

test("Android preflight preserves receipt freshness, lease exclusion and quota accounting", async () => {
  const db = new PGlite();
  const user = "10000000-1111-1111-1111-111111111111";
  const lease = "20000000-1111-1111-1111-111111111111";
  try {
    await db.exec(`create schema auth;
      create table auth.users(id uuid primary key);
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create function auth.uid() returns uuid language sql as 'select null::uuid';
      create function auth.jwt() returns jsonb language sql as 'select null::jsonb';
      insert into auth.users values ('${user}');`);
    for (const migration of [
      "20261114091220_companion_backend",
      "20261125103001_companion_voice_retry_and_policies",
      "20261129075101_android_membership",
      "20261230193810_android_access_round_trips",
    ]) {
      await db.exec(readFileSync(new URL(`../../supabase/migrations/${migration}.sql`, import.meta.url), "utf8"));
    }
    const start = async () => (await db.query("select public.android_start_voice($1) result", [user])).rows[0].result;
    const meter = async id => (await db.query(
      "select public.android_checked_access($1, $2, true, false) result", [user, id],
    )).rows[0].result;
    for (const role of ["anon", "authenticated"]) {
      await db.exec("set role " + role);
      await assert.rejects(start(), /permission denied/);
      await assert.rejects(meter(lease), /permission denied/);
    }
    await db.exec("set role service_role");
    assert.equal((await meter(lease)).access.active, false);
    assert.equal((await start()).membershipRequired, true);
    await db.query(`insert into public.android_memberships(user_id,purchase_token,order_id,state,expires_at)
      values ($1,'receipt','order','SUBSCRIPTION_STATE_ACTIVE',now()-interval '1 day')`, [user]);
    assert.equal((await start()).membershipRequired, true);
    assert.equal((await db.query("select * from companion_private.request_limits")).rows.length, 0);
    await db.exec(`update public.android_memberships set expires_at=now()+interval '1 day',
      verified_at=now()-interval '3 minutes'`);
    assert.deepEqual(await meter(lease), {refreshToken:"receipt"});
    assert.equal((await db.query("select session_id from public.android_memberships")).rows[0].session_id, null);
    await db.exec("update public.android_memberships set verified_at=now()");
    assert.equal((await meter(lease)).access.sessionId, lease);
    await assert.rejects(meter(user), /another device/);
    assert.deepEqual(await start(), {allowed:true});
    await db.exec("update companion_private.request_limits set day_count=100");
    assert.equal((await start()).allowed, false);
    await db.exec(`update public.android_memberships set purchase_token='complimentary:'||user_id,
      verified_at=now()-interval '1 day',used_ms=7200000`);
    assert.equal((await meter(lease)).access.remainingSeconds, 0);
    assert.equal((await start()).membershipRequired, true);
  } finally {
    await db.close();
  }
});
