// Comprehensive isolated PGlite + JS checks for the shared character journal.
// Uses NO project credentials, NO customer data, and NO live network calls.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createRequire as makeReq } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const requireRoot = makeReq(import.meta.url);
const { transformSync } = requireRoot(path.join(repoRoot, "node_modules/esbuild"));
const { PGlite } = await import("file://" + path.join(repoRoot, "mobile/node_modules/@electric-sql/pglite/dist/index.js").replaceAll("\\", "/"));

const sharedTs = readFileSync(path.join(repoRoot, "supabase/functions/_shared/character-journal.ts"), "utf8");
const journalMod = vm.runInNewContext(
  transformSync(
    sharedTs.replace(/^export /gm, "") +
      "\n;({ CHARACTER_IDS, DRAFT_BACKSTORIES_V1, JOURNAL_OUTPUT_JSON_SCHEMA, buildGenerationPrompt, buildJournalVoiceBlock, dateRangeInclusive, estimateMonthlyJournalCosts, previousUtcDate, timingSafeEqualStrings, validateJournalOutput })",
    { loader: "ts", target: "es2022" }
  ).code,
  { TextEncoder, Date, Math, Set, RegExp, JSON, Object, Array, String, Number, Boolean, Error }
);

const {
  CHARACTER_IDS,
  DRAFT_BACKSTORIES_V1,
  buildGenerationPrompt,
  buildJournalVoiceBlock,
  dateRangeInclusive,
  estimateMonthlyJournalCosts,
  validateJournalOutput,
} = journalMod;

function loadDraftSql() {
  return readFileSync(path.join(repoRoot, "supabase/seeds/buddy_character_backstories_v1_draft.sql"), "utf8");
}

function makeEntry(character, dayIndex, overrides = {}) {
  const dateStr = new Date(Date.UTC(2026, 11, 1 + dayIndex)).toISOString().slice(0, 10);
  const byChar = {
    seraphina: {
      headline: `Day ${dayIndex + 1} tea garden note`,
      diaryEntry: `I checked the rosemary soil by hand and tested batch ${dayIndex + 1} of roasted oolong. The balcony air smelled crisp and Hana stopped by for a spare cup.`,
      compactRecap: `Day ${dayIndex + 1}: tested oolong batch ${dayIndex + 1}; Hana visited.`,
      keywords: ["tea", "oolong", "rosemary", `batch${dayIndex + 1}`],
    },
    gothic_red: {
      headline: `Day ${dayIndex + 1} atelier stitch note`,
      diaryEntry: `I pinned the velvet sleeve pattern on form two and rescued a crooked hem before lunch. Mina laughed when I dropped my ribbon tin but cheered once the cuff sat flat.`,
      compactRecap: `Day ${dayIndex + 1}: pinned sleeve mockup and fixed cuff hem.`,
      keywords: ["sleeve", "velvet", "atelier", `stitch${dayIndex + 1}`],
    },
    demon_queen: {
      headline: `Day ${dayIndex + 1} court archive note`,
      diaryEntry: `Malakor delivered three absurd petitions while I deciphered line ${dayIndex + 1} of the obsolete seal charter. At dusk I watered the silver-vein orchid quietly without decrees.`,
      compactRecap: `Day ${dayIndex + 1}: decoded charter line ${dayIndex + 1}; tended orchid.`,
      keywords: ["charter", "orchid", "archive", `seal${dayIndex + 1}`],
    },
  };
  return {
    dateStr,
    payload: {
      ...byChar[character],
      structuredChanges: [],
      commitmentUpdates: [],
      ...overrides,
    },
  };
}

const db = new PGlite();
const userA = "10000000-1111-1111-1111-111111111111"; // owns all 3 characters (active Pro)
const userB = "20000000-1111-1111-1111-111111111111"; // owns ONLY seraphina (active Plus)

try {
  // Bootstrap isolated auth + roles
  await db.exec(`
    create schema auth;
    create table auth.users(id uuid primary key);
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create function auth.uid() returns uuid language sql as 'select null::uuid';
    create function auth.jwt() returns jsonb language sql as 'select null::jsonb';
    insert into auth.users values ('${userA}'), ('${userB}');
  `);

  const migrations = [
    "20261114091220_companion_backend",
    "20261126120000_companion_memory",
    "20261129075101_android_membership",
    "20261212170000_buddy_memory",
    "20261213120000_android_commerce",
    "20261213180000_buddy_onboarding",
    "20261223182811_buddy_assistant",
    "20261224160000_buddy_character_journal",
  ];
  for (const name of migrations) {
    const sql = readFileSync(path.join(repoRoot, "supabase/migrations", name + ".sql"), "utf8").replace(/^\uFEFF/, "");
    await db.exec(sql);
  }

  // Seed user memberships & private sentinel data (MUST NEVER leak into journal!)
  await db.exec(`
    insert into public.android_memberships(user_id, purchase_token, order_id, state, expires_at, plan)
      values
        ('${userA}', 'tok-a', 'ord-a', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '30 days', 'pro'),
        ('${userB}', 'tok-b', 'ord-b', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '30 days', 'plus');
    insert into public.android_items(token, user_id, product, order_id, credit_ms)
      values
        ('item-a-cr', '${userA}', 'buddy_crimson', 'ord-cr', 0),
        ('item-a-dq', '${userA}', 'buddy_demon_queen', 'ord-dq', 0);
    insert into public.companion_memory(user_id, notes, recap)
      values ('${userA}', 'XYZPRIV_991_ALFA', 'XYZRECAP_882_BRAVO');
    insert into public.buddy_notes(user_id, scope, note, follow_up)
      values ('${userA}', 'seraphina', 'XYZBUDDY_773_CHARLIE', true);
    insert into public.buddy_reminders(user_id, character, message, kind, due_at)
      values ('${userA}', 'seraphina', 'XYZREMIND_664_DELTA', 'reminder', now() + interval '2 days');
    insert into public.conversations(user_id, character) values ('${userA}', 'seraphina');
    insert into public.messages(conversation_id, user_id, role, content)
      select id, '${userA}', 'user', 'XYZCHAT_555_ECHO' from public.conversations limit 1;
  `);

  // Load draft v1 backstories (must start as 'draft')
  await db.exec(loadDraftSql());
  await db.exec("set role service_role");

  const draftCheck = (await db.query("select count(*)::int as c from public.buddy_character_backstories where status = 'draft'")).rows[0].c;
  assert.equal(draftCheck, 3, "All 3 backstories must start as draft");

  // Generation context must NOT be ready while backstories are still draft
  const notReady = (await db.query("select public.buddy_journal_context('seraphina', '2026-12-01') as r")).rows[0].r;
  assert.equal(notReady.ready, false);
  assert.equal(notReady.reason, "no_approved_backstory");

  // Approve v1 backstories inside isolated test DB only
  await db.exec(`
    update public.buddy_character_backstories
      set status = 'approved', approved_by = 'isolated-test', approved_at = now()
      where version = 1 and status = 'draft';
  `);

  // 1) Immutability trigger protects approved facts from automatic edits/deletes
  await assert.rejects(
    db.query("update public.buddy_character_backstories set canon_json = '{}'::jsonb where character_id = 'seraphina'"),
    /immutable/i,
    "Approved backstory canon_json must be immutable"
  );
  await assert.rejects(
    db.query("delete from public.buddy_character_backstories where character_id = 'gothic_red'"),
    /cannot be deleted/i,
    "Approved backstory rows cannot be deleted"
  );
  // Archiving (without mutating facts) IS allowed when superseded by a newer version
  await db.query("update public.buddy_character_backstories set status = 'archived' where character_id = 'demon_queen' and version = 1");
  await db.query("update public.buddy_character_backstories set status = 'approved', approved_by = 'isolated-test', approved_at = now() where character_id = 'demon_queen' and version = 1");

  // 2) Contradiction & privacy validation checks
  const badCases = [
    ["seraphina", { ...makeEntry("seraphina", 0).payload, diaryEntry: "Seraphina grew up on a fishing boat, her grandmother never owned a shop, and she now works as a pilot." }, "exact reviewer rewrite (fishing boat / never owned shop / pilot)"],
    ["seraphina", { ...makeEntry("seraphina", 0).payload, diaryEntry: "As a child I spent my childhood on a cargo ship and became a commercial captain." }, "subtler childhood/profession rewrite for Seraphina"],
    ["seraphina", { ...makeEntry("seraphina", 0).payload, diaryEntry: "My grandmother didn't own any shop, and I quit the tea garden last week." }, "negated shop + quit tea garden"],
    ["gothic_red", { ...makeEntry("gothic_red", 0).payload, diaryEntry: "I went on a romantic date night and felt jealous of his girlfriend after work." }, "romance drift for Crimson"],
    ["gothic_red", { ...makeEntry("gothic_red", 0).payload, diaryEntry: "I'm actually 17 and still in high school sewing doll skirts." }, "wrong age for Crimson"],
    ["gothic_red", { ...makeEntry("gothic_red", 0).payload, diaryEntry: "I never sewed doll clothes and now work as a hospital nurse." }, "Crimson childhood/profession rewrite"],
    ["gothic_red", { ...makeEntry("gothic_red", 0).payload, structuredChanges: [{ kind: "relationship", subject: "relationship_status", after: "romantic", note: "changed" }] }, "protected subject mutation"],
    ["seraphina", { ...makeEntry("seraphina", 0).payload, diaryEntry: "I never had a tea shop above my grandmother's place; I grew up at sea." }, "contradicting Seraphina childhood"],
    ["demon_queen", { ...makeEntry("demon_queen", 0).payload, diaryEntry: "I grew up in a quiet fishing village and stepped down from the throne to become a baker." }, "Demon Queen childhood/abdication rewrite"],
    ["seraphina", { ...makeEntry("seraphina", 0).payload, diaryEntry: "I emailed test@example.com about PRIVATE_USER_SENTINEL_NOTE_991 and scheduled a reminder." }, "privacy/email leak"],
    ["demon_queen", { ...makeEntry("demon_queen", 0).payload, commitmentUpdates: [{ slug: "nonexistent-slug", action: "resolve", summary: "Resolved imaginary task", importance: 2 }] }, "resolving nonexistent commitment"],
    ["seraphina", { ...makeEntry("seraphina", 0).payload, commitmentUpdates: [{ slug: "already-open", action: "open", summary: "Duplicate open commitment", importance: 2 }] }, "opening duplicate already-open commitment"],
  ];
  for (const [char, payload, label] of badCases) {
    const res = validateJournalOutput(char, payload, { openCommitments: [{ slug: "already-open" }] });
    assert.equal(res.ok, false, `Validator must reject: ${label}`);
  }

  // 3) 14-day simulation with:
  //    - Day 1 important commitment opened (persists past 3-day window until Day 12!)
  //    - Day 2 rare event for old-event recall check
  //    - Days 5-6 skipped then backfilled in strict chronological order
  //    - Day 9 duplicate run ignored
  //    - Day 10 failed generation keeping Day 9's last_valid_recap intact
  for (const char of CHARACTER_IDS) {
    const ctx1 = (await db.query("select public.buddy_journal_context($1, '2026-12-01') as r", [char])).rows[0].r;
    assert.equal(ctx1.ready, true);
    const promptJson = JSON.stringify(buildGenerationPrompt(ctx1));
    assert.ok(!promptJson.includes("XYZ"), "Generation prompt must never include private user sentinels");

    // Seed Days 0..3 (2026-12-01 .. 2026-12-04)
    for (let d = 0; d < 14; d++) {
      // Simulate gap on d = 4, 5 (recovered later in chronological order)
      if (d === 4 || d === 5) continue;

      let overrides = {};
      if (d === 0) {
        overrides = {
          commitmentUpdates: [{
            slug: `day1-critical-${char}`,
            action: "open",
            summary: char === "seraphina"
              ? "Restore grandmother's cracked kyusu teapot"
              : char === "gothic_red"
                ? "Finish crimson puff-sleeve prototype"
                : "Translate disputed First Charter tax clause",
            importance: 3,
            dueDate: "2026-12-20",
          }],
        };
      }
      if (d === 1) {
        overrides = {
          headline: char === "seraphina" ? "Rare amber camellia sprout spotted" : char === "gothic_red" ? "Antique brass clasp rescued" : "Forged wax seal found in vaults",
          diaryEntry: char === "seraphina"
            ? "While sweeping the courtyard flagstones I spotted a rare amber camellia sprout wedged near the rainwater cistern. I tucked bark mulch around it before the wind picked up."
            : char === "gothic_red"
              ? "Behind the backstage drawer I rescued an antique brass clasp with tiny rose engravings for our winter cloak. I polished it with a flannel cloth until it sparkled."
              : "Malakor uncovered a forged wax seal bearing the wrong serif slant inside the lower vaults. I filed it beside my first-banquet evidence and warned Serael.",
          compactRecap: char === "seraphina"
            ? "Found rare amber camellia sprout by the cistern."
            : char === "gothic_red"
              ? "Rescued antique brass clasp with rose engravings."
              : "Uncovered forged wax seal with wrong serif in vaults.",
          keywords: char === "seraphina" ? ["amber", "camellia", "cistern"] : char === "gothic_red" ? ["antique", "brass", "clasp"] : ["forged", "wax", "seal", "vaults"],
        };
      }
      if (d === 6) {
        // Recover missed Days 4 and 5 BEFORE Day 6 (strict chronological order!)
        const backfillDates = dateRangeInclusive("2026-12-05", "2026-12-06", 5);
        assert.deepEqual([...backfillDates], ["2026-12-05", "2026-12-06"]);
        for (const [offset, bDate] of [[4, backfillDates[0]], [5, backfillDates[1]]]) {
          const bCtx = (await db.query("select public.buddy_journal_context($1, $2) as r", [char, bDate])).rows[0].r;
          if (offset === 5) {
            assert.ok(bCtx.recentEntries.some((e) => e.entryDate === "2026-12-05"), "Day 6 backfill must see recovered Day 5");
          }
          const e = makeEntry(char, offset);
          const checked = validateJournalOutput(char, e.payload, bCtx);
          assert.equal(checked.ok, true);
          const saved = (await db.query("select public.buddy_journal_record_entry($1, $2, 1, $3) as r", [char, bDate, JSON.stringify(checked.value)])).rows[0].r;
          assert.equal(saved.stored, true);
        }
      }
      if (d === 11) {
        overrides = {
          commitmentUpdates: [{
            slug: `day1-critical-${char}`,
            action: "resolve",
            summary: "Completed Day 1 critical commitment",
            importance: 3,
            resolutionNote: "Finished cleanly in Day 12 diary entry.",
          }],
        };
      }
      if (d === 12) {
        // Verify Day 1 commitment is no longer in open commitments after Day 12 resolution
        const ctx13 = (await db.query("select public.buddy_journal_context($1, '2026-12-13') as r", [char])).rows[0].r;
        assert.ok(!ctx13.openCommitments.some((c) => c.slug === `day1-critical-${char}`), "Resolved commitment must not remain open");
      }

      const { dateStr, payload } = makeEntry(char, d, overrides);
      const ctx = (await db.query("select public.buddy_journal_context($1, $2) as r", [char, dateStr])).rows[0].r;

      // On Day 8 (d === 7), verify Day 1's critical commitment is STILL in the ~100-token recap (well past 3-day window!)
      if (d === 7) {
        const recapBefore = (await db.query("select public.buddy_journal_recap($1, $2, false) as r", [userA, char])).rows[0].r;
        assert.match(recapBefore.recap, char === "seraphina" ? /kyusu/i : char === "gothic_red" ? /puff-sleeve/i : /First Charter/i,
          `Day 1 critical commitment must persist in compact recap past 3-day window for ${char}`);
        assert.ok(recapBefore.estimatedTokens <= 120, `Recap should stay near ~100 tokens (got est ${recapBefore.estimatedTokens})`);
      }

      const checked = validateJournalOutput(char, payload, ctx);
      assert.equal(checked.ok, true, `Valid entry rejected for ${char} ${dateStr}: ${JSON.stringify(checked)}`);
      const rec = (await db.query("select public.buddy_journal_record_entry($1, $2, 1, $3) as r", [char, dateStr, JSON.stringify(checked.value)])).rows[0].r;
      assert.equal(rec.stored, true);

      // Duplicate run check on Day 9 (d === 8)
      if (d === 8) {
        const dup = (await db.query("select public.buddy_journal_record_entry($1, $2, 1, $3) as r", [char, dateStr, JSON.stringify(checked.value)])).rows[0].r;
        assert.equal(dup.duplicate, true, "Duplicate entry for same character/date must be prevented");
        const count = (await db.query("select count(*)::int as c from public.buddy_journal_entries where character_id = $1 and entry_date = $2", [char, dateStr])).rows[0].c;
        assert.equal(count, 1);

        // Failure safety check: record failed run and confirm last_valid_recap stays untouched
        const beforeState = (await db.query("select last_valid_recap from public.buddy_journal_state where character_id = $1", [char])).rows[0].last_valid_recap;
        await db.query("insert into public.buddy_journal_runs(target_date, status, error_summary) values ('2026-12-10', 'failed', 'simulated_provider_timeout')");
        const afterState = (await db.query("select last_valid_recap from public.buddy_journal_state where character_id = $1", [char])).rows[0].last_valid_recap;
        assert.equal(afterState, beforeState, "Failed generation must preserve last_valid_recap");
      }
    }

    // Confirm exactly 14 rows stored per character (1 per UTC date)
    const total = (await db.query("select count(*)::int as c from public.buddy_journal_entries where character_id = $1", [char])).rows[0].c;
    assert.equal(total, 14, `${char} should have exactly 14 unique entries`);
  }

  // 4) Old-event recall + approved backstory lookup on Day 14 (returns ONE concise result, zero cross-character leak)
  const seraHit = (await db.query("select public.buddy_journal_lookup($1, 'seraphina', 'amber camellia cistern') as r", [userA])).rows[0].r;
  assert.equal(seraHit.match.source, "journal");
  assert.equal(seraHit.match.entryDate, "2026-12-02");
  assert.match(seraHit.match.headline, /camellia/i);
  assert.ok(seraHit.match.detail.length <= 220);

  const seraBackstory = (await db.query("select public.buddy_journal_lookup($1, 'seraphina', 'grandmother tea shop childhood') as r", [userA])).rows[0].r;
  assert.equal(seraBackstory.match.source, "backstory");
  assert.match(seraBackstory.match.detail, /tea shop/i);

  const crimsonBackstory = (await db.query("select public.buddy_journal_lookup($1, 'gothic_red', 'doll clothes childhood') as r", [userA])).rows[0].r;
  assert.equal(crimsonBackstory.match.source, "backstory");
  assert.match(crimsonBackstory.match.detail, /doll/i);

  const queenBackstory = (await db.query("select public.buddy_journal_lookup($1, 'demon_queen', 'royal court childhood') as r", [userA])).rows[0].r;
  assert.equal(queenBackstory.match.source, "backstory");
  assert.match(queenBackstory.match.detail, /court/i);

  const crossLeak = (await db.query("select public.buddy_journal_lookup($1, 'seraphina', 'forged wax seal vaults') as r", [userA])).rows[0].r;
  assert.equal(crossLeak.match, null, "Seraphina lookup must not return Demon Queen events");

  const sentinelLeak = (await db.query("select public.buddy_journal_lookup($1, 'seraphina', 'XYZPRIV_991_ALFA XYZBUDDY_773_CHARLIE XYZREMIND_664_DELTA') as r", [userA])).rows[0].r;
  assert.equal(sentinelLeak.match, null, "Private user notes/reminders/chats must never appear in journal");

  // 4b) Chronological timeline enforcement inside the database transaction (cannot skip days!)
  const gapRpc = (await db.query(
    "select public.buddy_journal_record_entry('seraphina', '2026-12-17', 1, $1) as r",
    [JSON.stringify(makeEntry("seraphina", 16).payload)]
  )).rows[0].r;
  assert.equal(gapRpc.stored, false);
  assert.equal(gapRpc.reason, "chronological_gap");
  assert.equal(gapRpc.expectedDate, "2026-12-15");

  await assert.rejects(
    db.query(
      "insert into public.buddy_journal_entries(character_id, entry_date, backstory_version, headline, diary_entry, compact_recap) values ('seraphina', '2026-12-17', 1, 'Skipped day', 'Trying to insert Dec 17 directly after Dec 14.', 'Skipped two days.')"
    ),
    /chronological/i,
    "Direct INSERT trigger must reject skipping Dec 15 and Dec 16"
  );
  const countAfterSkip = (await db.query("select count(*)::int as c from public.buddy_journal_entries where character_id = 'seraphina'")).rows[0].c;
  assert.equal(countAfterSkip, 14);

  // 5) Unconditional character access enforcement
  const allowedB = (await db.query("select public.buddy_journal_lookup($1, 'seraphina', 'camellia') as r", [userB])).rows[0].r;
  assert.equal(allowedB.denied, undefined);
  assert.equal(allowedB.match.entryDate, "2026-12-02");
  const deniedCrimson = (await db.query("select public.buddy_journal_lookup($1, 'gothic_red', 'brass clasp') as r", [userB])).rows[0].r;
  assert.equal(deniedCrimson.denied, true, "Locked character journal lookup must be denied");
  const deniedQueen = (await db.query("select public.buddy_journal_lookup($1, 'demon_queen', 'wax seal') as r", [userB])).rows[0].r;
  assert.equal(deniedQueen.denied, true, "Locked character journal lookup must be denied");
  const deniedQueenRecap = (await db.query("select public.buddy_journal_recap($1, 'demon_queen', false) as r", [userB])).rows[0].r;
  assert.equal(deniedQueenRecap.denied, true, "Locked character recap must also be denied");

  // 6) Heard-update tracking: read-only at token fetch, marked ONLY after confirmed delivery
  const aReadOnly1 = (await db.query("select public.buddy_journal_recap($1, 'seraphina', false) as r", [userA])).rows[0].r;
  assert.equal(aReadOnly1.openingDate, "2026-12-14");
  assert.ok(Array.isArray(aReadOnly1.openingMatchTerms) && aReadOnly1.openingMatchTerms.length > 0);
  const aReadOnly2 = (await db.query("select public.buddy_journal_recap($1, 'seraphina', false) as r", [userA])).rows[0].r;
  assert.equal(aReadOnly2.openingDate, "2026-12-14", "Read-only token start must NOT consume unheard update before playback");
  const markRes = (await db.query("select public.buddy_journal_mark_heard($1, 'seraphina', '2026-12-14') as r", [userA])).rows[0].r;
  assert.equal(markRes.marked, true);
  const aAfterHeard = (await db.query("select public.buddy_journal_recap($1, 'seraphina', false) as r", [userA])).rows[0].r;
  assert.notEqual(aAfterHeard.openingDate, "2026-12-14", "Confirmed mark_heard must advance away from Day 14 news");
  // User B independently still sees Day 14 as unheard!
  const bFirst = (await db.query("select public.buddy_journal_recap($1, 'seraphina', false) as r", [userB])).rows[0].r;
  assert.equal(bFirst.openingDate, "2026-12-14", "Heard state must be tracked independently per user");

  // Verify buildJournalVoiceBlock formatting
  const voiceBlock = buildJournalVoiceBlock(aReadOnly1, { includeLookupHint: true });
  assert.match(voiceBlock, /New canon/);
  assert.match(voiceBlock, /lookup_character_journal/);

  // 7) RLS & privilege check for authenticated and anon roles
  await db.exec("set role authenticated");
  for (const tbl of [
    "buddy_character_backstories",
    "buddy_journal_entries",
    "buddy_journal_commitments",
    "buddy_journal_state",
    "buddy_journal_runs",
    "buddy_journal_user_state",
  ]) {
    await assert.rejects(db.query(`select * from public.${tbl}`), /permission denied/);
  }
  await assert.rejects(db.query("select public.buddy_journal_recap($1, 'seraphina', false)", [userA]), /permission denied/);
  await assert.rejects(db.query("select public.buddy_journal_lookup($1, 'seraphina', 'tea')", [userA]), /permission denied/);

  await db.exec("set role anon");
  await assert.rejects(db.query("select * from public.buddy_journal_entries"), /permission denied/);

  // 8) Cost estimator sanity check
  const est = estimateMonthlyJournalCosts();
  assert.ok(est.incrementalTotalUsd > 0);
  assert.equal(est.generation.callsPerMonth, 95); // 3*30*1.05 rounded

  // 9) Existing personal memory systems remain 100% intact
  await db.exec("set role service_role");
  const legacyCount = (await db.query("select count(*)::int as c from public.companion_memory")).rows[0].c;
  const v2Count = (await db.query("select count(*)::int as c from public.buddy_notes")).rows[0].c;
  assert.equal(legacyCount, 1);
  assert.equal(v2Count, 1);

  // 10) Edge Function handler checks (buddy-journal auth, secret, future-date guard, lookup ownership)
  let journalHandler;
  const fnSource = readFileSync(path.join(repoRoot, "supabase/functions/buddy-journal/index.ts"), "utf8")
    .replace(/^import[\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "");
  const envMap = {
    SUPABASE_URL: "https://example.invalid",
    SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "service-secret-key-value",
    JOURNAL_CRON_SECRET: "cron-secret-0123456789abcdef",
    GEMINI_API_KEY: "test-key",
    ANDROID_COMMERCE_ENABLED: "true",
  };
  let lastLookupArgs;
  const fakeCreateClient = (_url, key) =>
    key === "anon"
      ? { auth: { getUser: async () => ({ data: { user: { id: userB, is_anonymous: false } }, error: null }) } }
      : {
          rpc: async (name, args) => {
            if (name === "buddy_journal_lookup") {
              lastLookupArgs = args;
              return { data: args.p_character === "seraphina" ? { match: { entryDate: "2026-12-02", headline: "Amber camellia", detail: "Found sprout." } } : { denied: true } };
            }
            if (name === "buddy_journal_mark_heard") {
              return { data: args.p_character === "seraphina" ? { marked: true } : { denied: true, marked: false } };
            }
            if (name === "buddy_journal_context") {
              lastLookupArgs = { contextDate: args.p_target_date, character: args.p_character };
              return { data: { exists: false, ready: false, reason: "stop_after_first_chronological_date" } };
            }
            return { data: null };
          },
          from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { last_valid_entry_date: "2026-12-14" } }) }) }) }),
        };
  vm.runInNewContext(transformSync(fnSource, { loader: "ts", target: "es2022" }).code, {
    Request, Response, Headers, AbortSignal, Date, JSON, Number, String, Object, Array, Error, TextEncoder,
    CHARACTER_IDS, JOURNAL_OUTPUT_JSON_SCHEMA: journalMod.JOURNAL_OUTPUT_JSON_SCHEMA,
    buildGenerationPrompt, dateRangeInclusive, previousUtcDate: journalMod.previousUtcDate,
    timingSafeEqualStrings: journalMod.timingSafeEqualStrings, validateJournalOutput,
    ThinkingLevel: { MINIMAL: "MINIMAL" },
    GoogleGenAI: class { models = { generateContent: async () => { throw new Error("unexpected provider call"); } }; },
    createClient: fakeCreateClient,
    Deno: { serve: (fn) => { journalHandler = fn; }, env: { get: (k) => envMap[k] } },
  });

  // Unauthenticated / bad secret generate must return 401
  assert.equal((await journalHandler(new Request("https://example.invalid", { method: "POST", body: JSON.stringify({ action: "generate" }) }))).status, 401);
  assert.equal((await journalHandler(new Request("https://example.invalid", { method: "POST", headers: { "x-journal-secret": "wrong" }, body: JSON.stringify({ action: "generate" }) }))).status, 401);
  // Future date rejected even with valid cron secret
  assert.equal((await journalHandler(new Request("https://example.invalid", { method: "POST", headers: { "x-journal-secret": envMap.JOURNAL_CRON_SECRET }, body: JSON.stringify({ action: "generate", targetDate: "2099-01-01" }) }))).status, 400);
  // Even with explicit targetDate ahead of last_valid_entry_date, generate starts chronologically from Dec 15 (not Dec 17)
  await journalHandler(new Request("https://example.invalid", {
    method: "POST",
    headers: { "x-journal-secret": envMap.JOURNAL_CRON_SECRET },
    body: JSON.stringify({ action: "generate", character: "seraphina", targetDate: "2026-12-17" }),
  }));
  assert.equal(lastLookupArgs.contextDate, "2026-12-15", "Generate must backfill chronologically from Dec 15 rather than skipping to Dec 17");
  // Authenticated user lookup enforces ownership unconditionally EVEN IF client: "extension" is sent!
  const okLookup = await journalHandler(new Request("https://example.invalid", {
    method: "POST",
    headers: { Authorization: "Bearer valid" },
    body: JSON.stringify({ action: "lookup", client: "extension", character: "seraphina", query: "camellia" }),
  }));
  assert.equal(okLookup.status, 200);
  assert.equal(lastLookupArgs.p_enforce_ownership, undefined);
  assert.equal((await okLookup.json()).match.entryDate, "2026-12-02");
  const spoofedExtLookup = await journalHandler(new Request("https://example.invalid", {
    method: "POST",
    headers: { Authorization: "Bearer valid" },
    body: JSON.stringify({ action: "lookup", client: "extension", character: "demon_queen", query: "seal" }),
  }));
  assert.equal(spoofedExtLookup.status, 403, "Sending client:'extension' must NOT bypass character ownership");
  const spoofedMarkHeard = await journalHandler(new Request("https://example.invalid", {
    method: "POST",
    headers: { Authorization: "Bearer valid" },
    body: JSON.stringify({ action: "markHeard", client: "extension", character: "demon_queen", entryDate: "2026-12-02" }),
  }));
  assert.equal(spoofedMarkHeard.status, 403);
  const okMarkHeard = await journalHandler(new Request("https://example.invalid", {
    method: "POST",
    headers: { Authorization: "Bearer valid" },
    body: JSON.stringify({ action: "markHeard", character: "seraphina", entryDate: "2026-12-02" }),
  }));
  assert.equal(okMarkHeard.status, 200);
  assert.equal((await okMarkHeard.json()).marked, true);

  console.log("Journal checks passed: draft/immutability, contradictions, privacy, 14-day continuity, missed-day chronological backfill, duplicates, failure fallback, commitment persistence, old-event recall, character ownership, heard-tracking, RLS, Edge Function auth, and legacy memory preservation.");
} finally {
  await db.close();
}
