// Runs an isolated 14-day simulation against Gemini 3.1 Flash-Lite using an
// in-memory PGlite DB (NO Supabase project connection, NO user data writes).
// Measures ACTUAL input/output/thinking tokens and real countTokens sizes for
// recaps, lookups, baseline voice systemInstruction, and monthly cost projections.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import vm from "node:vm";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const requireRoot = createRequire(import.meta.url);
const { transformSync } = requireRoot(path.join(repoRoot, "node_modules/esbuild"));
const { PGlite } = await import("file://" + path.join(repoRoot, "mobile/node_modules/@electric-sql/pglite/dist/index.js").replaceAll("\\", "/"));

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error("GEMINI_API_KEY is required for live simulation.");
  process.exit(1);
}

const outArg = process.argv.indexOf("--out");
const outPath = outArg >= 0 && process.argv[outArg + 1]
  ? process.argv[outArg + 1]
  : path.join(repoRoot, "tests/journal-sim-output.json");

const MODEL = "gemini-3.1-flash-lite";
const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

const sharedTs = readFileSync(path.join(repoRoot, "supabase/functions/_shared/character-journal.ts"), "utf8");
const journalMod = vm.runInNewContext(
  transformSync(
    sharedTs.replace(/^export /gm, "") +
      "\n;({ CHARACTER_IDS, JOURNAL_OUTPUT_JSON_SCHEMA, buildGenerationPrompt, buildJournalVoiceBlock, dateRangeInclusive, estimateMonthlyJournalCosts, validateJournalOutput })",
    { loader: "ts", target: "es2022" }
  ).code,
  { TextEncoder, Date, Math, Set, RegExp, JSON, Object, Array, String, Number, Boolean, Error }
);
const {
  CHARACTER_IDS,
  JOURNAL_OUTPUT_JSON_SCHEMA,
  buildGenerationPrompt,
  buildJournalVoiceBlock,
  dateRangeInclusive,
  estimateMonthlyJournalCosts,
  validateJournalOutput,
} = journalMod;

async function callGemini(systemInstruction, contents) {
  let lastErr;
  for (let tries = 1; tries <= 3; tries++) {
    try {
      const res = await fetch(`${API_BASE}/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: "user", parts: [{ text: contents }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseJsonSchema: JOURNAL_OUTPUT_JSON_SCHEMA,
            maxOutputTokens: 900,
            thinkingConfig: { thinkingLevel: "MINIMAL" },
          },
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (res.status === 429 || res.status >= 500) {
        const errText = await res.text();
        lastErr = new Error(`Gemini ${res.status}: ${errText.slice(0, 300)}`);
        await new Promise((r) => setTimeout(r, 1500 * tries));
        continue;
      }
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Gemini ${res.status}: ${errText.slice(0, 400)}`);
      }
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "{}";
      return { text, usage: data.usageMetadata || {} };
    } catch (err) {
      lastErr = err;
      if (tries < 3 && (err?.name === "TimeoutError" || err?.name === "AbortError" || err?.code === "UND_ERR_CONNECT_TIMEOUT")) {
        await new Promise((r) => setTimeout(r, 1500 * tries));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function countTokens(text, targetModel = MODEL) {
  const res = await fetch(`${API_BASE}/${targetModel}:countTokens`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text }] }],
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return Number(data.totalTokens || 0);
}

const db = new PGlite();
const userA = "10000000-1111-1111-1111-111111111111";
const userB = "20000000-1111-1111-1111-111111111111";

try {
  await db.exec(`
    create schema auth;
    create table auth.users(id uuid primary key);
    create role anon; create role authenticated; create role service_role bypassrls;
    create function auth.uid() returns uuid language sql as 'select null::uuid';
    create function auth.jwt() returns jsonb language sql as 'select null::jsonb';
    insert into auth.users values ('${userA}'), ('${userB}');
  `);
  for (const name of [
    "20261114091220_companion_backend",
    "20261126120000_companion_memory",
    "20261129075101_android_membership",
    "20261212170000_buddy_memory",
    "20261213120000_android_commerce",
    "20261213180000_buddy_onboarding",
    "20261223182811_buddy_assistant",
    "20261224160000_buddy_character_journal",
  ]) {
    await db.exec(readFileSync(path.join(repoRoot, "supabase/migrations", name + ".sql"), "utf8").replace(/^\uFEFF/, ""));
  }
  await db.exec(`
    insert into public.android_memberships(user_id, purchase_token, order_id, state, expires_at, plan)
      values
        ('${userA}', 'tok-a', 'ord-a', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '30 days', 'pro'),
        ('${userB}', 'tok-b', 'ord-b', 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '30 days', 'plus');
    insert into public.android_items(token, user_id, product, order_id, credit_ms)
      values ('item-a-cr', '${userA}', 'buddy_crimson', 'ord-cr', 0),
             ('item-a-dq', '${userA}', 'buddy_demon_queen', 'ord-dq', 0);
    insert into public.buddy_notes(user_id, scope, note, follow_up)
      values ('${userA}', 'seraphina', 'PRIVATE_SIM_NOTE_DO_NOT_LEAK', true);
  `);
  await db.exec(readFileSync(path.join(repoRoot, "supabase/seeds/buddy_character_backstories_v1_draft.sql"), "utf8"));
  await db.exec(`
    update public.buddy_character_backstories
      set status = 'approved', approved_by = 'sim-review', approved_at = now()
      where version = 1 and status = 'draft';
    set role service_role;
  `);

  const report = {
    model: MODEL,
    ranAt: new Date().toISOString(),
    characters: {},
    totals: { calls: 0, retries: 0, failures: 0, duplicatesPrevented: 0, inputTokens: 0, outputTokens: 0, thinkingTokens: 0 },
    checks: {},
    tokenMeasurements: {},
    monthlyCosts: {},
  };

  for (const character of CHARACTER_IDS) {
    const entries = [];
    const perCharUsage = { calls: 0, retries: 0, inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };

    // Simulate 14 consecutive UTC days (2026-12-01 .. 2026-12-14).
    // Deliberately skip Days 5-6 on first pass, then backfill chronologically before Day 7!
    const startMs = Date.UTC(2026, 11, 1);
    const isoDay = (i) => new Date(startMs + i * 86400000).toISOString().slice(0, 10);

    async function generateOne(targetDate) {
      const ctx = (await db.query("select public.buddy_journal_context($1, $2) as r", [character, targetDate])).rows[0].r;
      if (ctx.exists) {
        report.totals.duplicatesPrevented++;
        return { skipped: true };
      }
      let rejectionHint;
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (attempt > 1) { perCharUsage.retries++; report.totals.retries++; }
        const prompt = buildGenerationPrompt(ctx, rejectionHint);
        const res = await callGemini(prompt.systemInstruction, prompt.contents);
        const inTok = Number(res.usage.promptTokenCount || 0);
        const outTok = Number(res.usage.candidatesTokenCount || 0);
        const thinkTok = Number(res.usage.thoughtsTokenCount || 0);
        perCharUsage.calls++; perCharUsage.inputTokens += inTok; perCharUsage.outputTokens += outTok; perCharUsage.thinkingTokens += thinkTok;
        report.totals.calls++; report.totals.inputTokens += inTok; report.totals.outputTokens += outTok; report.totals.thinkingTokens += thinkTok;

        let parsed;
        try { parsed = JSON.parse(res.text); } catch { rejectionHint = "Return strict valid JSON matching schema."; continue; }
        const checked = validateJournalOutput(character, parsed, ctx);
        if (!checked.ok) {
          rejectionHint = checked.errors.join(" ");
          console.warn(`[${character} ${targetDate}] attempt ${attempt} rejected: ${rejectionHint}`);
          continue;
        }
        // Double-check no private user sentinel leaked
        assert.ok(!JSON.stringify(checked.value).includes("PRIVATE_SIM_NOTE"), "Private user data leaked!");
        const saved = (await db.query("select public.buddy_journal_record_entry($1, $2, 1, $3) as r", [
          character,
          targetDate,
          JSON.stringify({ ...checked.value, model: MODEL, inputTokens: inTok, outputTokens: outTok, thinkingTokens: thinkTok }),
        ])).rows[0].r;
        assert.equal(saved.stored, true);
        const row = {
          entryDate: targetDate,
          attempt,
          inputTokens: inTok,
          outputTokens: outTok,
          thinkingTokens: thinkTok,
          headline: checked.value.headline,
          diaryEntry: checked.value.diaryEntry,
          compactRecap: checked.value.compactRecap,
          structuredChanges: checked.value.structuredChanges,
          commitmentUpdates: checked.value.commitmentUpdates,
          keywords: checked.value.keywords,
          packedRecap: saved.compactRecap,
        };
        entries.push(row);
        console.log(`[${character} ${targetDate}] stored (attempt ${attempt}, in=${inTok}, out=${outTok}, think=${thinkTok})`);
        return row;
      }
      report.totals.failures++;
      throw new Error(`Failed validation twice for ${character} ${targetDate}: ${rejectionHint}`);
    }

    for (let d = 0; d < 14; d++) {
      if (d === 4 || d === 5) continue; // simulated outage on Days 5-6
      if (d === 6) {
        // Recover missed Days 5-6 chronologically before Day 7
        for (const missedDate of dateRangeInclusive(isoDay(4), isoDay(5), 5)) {
          await generateOne(missedDate);
        }
      }
      await generateOne(isoDay(d));
      // Verify duplicate run on Day 9 skips cleanly without calling Gemini
      if (d === 8) {
        const dup = await generateOne(isoDay(8));
        assert.equal(dup.skipped, true);
      }
    }

    const recapStart = (await db.query("select public.buddy_journal_recap($1, $2, false) as r", [userA, character])).rows[0].r;
    if (recapStart.openingDate) {
      await db.query("select public.buddy_journal_mark_heard($1, $2, $3)", [userA, character, recapStart.openingDate]);
    }
    const recapRepeat = (await db.query("select public.buddy_journal_recap($1, $2, false) as r", [userA, character])).rows[0].r;
    const voiceBlock = buildJournalVoiceBlock(recapStart, { includeLookupHint: true });
    const recapActualTokens = await countTokens(recapStart.recap);
    const voiceBlockActualTokens = await countTokens(voiceBlock);

    // Pick a keyword from Day 2 (outside 3-day window!) for old-event recall check
    const oldEntry = entries.find((e) => e.entryDate === isoDay(1));
    const oldQuery = oldEntry.keywords.slice(0, 2).join(" ");
    const oldLookup = (await db.query("select public.buddy_journal_lookup($1, $2, $3) as r", [userA, character, oldQuery])).rows[0].r;
    const lookupText = oldLookup.match ? JSON.stringify(oldLookup.match) : "";
    const lookupActualTokens = lookupText ? await countTokens(lookupText) : 0;

    // Fetch open commitments surviving to Day 14
    const openCommitments = (await db.query(
      "select slug, summary, importance, opened_date, due_date from public.buddy_journal_commitments where character_id = $1 and status = 'open' order by importance desc, opened_date asc",
      [character]
    )).rows;
    const retainedInRecap = openCommitments.filter((c) => {
      const words = c.summary.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 4).slice(0, 4);
      return words.some((w) => recapStart.recap.toLowerCase().includes(w));
    });

    report.characters[character] = {
      usage: perCharUsage,
      entryCount: entries.length,
      openCommitmentsCount: openCommitments.length,
      openCommitmentsRetainedInRecap: retainedInRecap.length,
      openCommitments,
      recap: recapStart.recap,
      recapActualTokens,
      voiceBlockActualTokens,
      firstGreetingDate: recapStart.openingDate,
      secondGreetingDate: recapRepeat.openingDate,
      oldEventQuery: oldQuery,
      oldEventLookup: oldLookup.match,
      lookupActualTokens,
      sampleEntries: [entries[0], entries[6], entries[13]],
    };
  }

  // Verify character ownership isolation on locked characters for userB
  report.checks.userBSeraphinaAllowed = !(await db.query("select public.buddy_journal_lookup($1, 'seraphina', 'tea') as r", [userB])).rows[0].r.denied;
  report.checks.userBCrimsonDenied = (await db.query("select public.buddy_journal_lookup($1, 'gothic_red', 'sleeve') as r", [userB])).rows[0].r.denied === true;
  report.checks.userBQueenDenied = (await db.query("select public.buddy_journal_lookup($1, 'demon_queen', 'seal') as r", [userB])).rows[0].r.denied === true;
  report.checks.privacySentinelFound = JSON.stringify(report.characters).includes("PRIVATE_SIM_NOTE");

  // Measure actual baseline voice prompt tokens (companion-voice static instruction + tool schema estimate)
  const toolSchemaText = JSON.stringify({
    name: "lookup_character_journal",
    description: "Look up one concise backstory detail or older canon event.",
    parametersJsonSchema: { type: "object", properties: { query: { type: "string", description: "1-3 keywords" } }, required: ["query"] }
  });
  const toolSchemaTokens = await countTokens(toolSchemaText);
  const avgGenIn = report.totals.inputTokens / report.totals.calls;
  const avgGenOut = report.totals.outputTokens / report.totals.calls;
  const avgGenThink = report.totals.thinkingTokens / report.totals.calls;
  const avgRecapTok = Math.round(CHARACTER_IDS.reduce((s, c) => s + (report.characters[c].recapActualTokens || 0), 0) / 3);
  const avgVoiceBlockTok = Math.round(CHARACTER_IDS.reduce((s, c) => s + (report.characters[c].voiceBlockActualTokens || 0), 0) / 3);
  const avgLookupTok = Math.round(CHARACTER_IDS.reduce((s, c) => s + (report.characters[c].lookupActualTokens || 0), 0) / 3);

  report.tokenMeasurements = {
    avgGenInputTokensPerChar: Number(avgGenIn.toFixed(1)),
    avgGenOutputTokensPerChar: Number(avgGenOut.toFixed(1)),
    avgGenThinkingTokensPerChar: Number(avgGenThink.toFixed(1)),
    avgRecapOnlyTokens: avgRecapTok,
    avgFullVoiceBlockTokens: avgVoiceBlockTok,
    toolSchemaTokens,
    avgLookupResultTokens: avgLookupTok,
    tokenizerUsed: MODEL,
  };

  // Compute monthly costs across uncached (worst-case), 50% cache hit, and 95% implicit cache hit scenarios
  const common = {
    users: 1000,
    exchangesPerUser: 100,
    dailyGenerationInputTokensPerChar: avgGenIn,
    dailyGenerationOutputTokensPerChar: avgGenOut,
    dailyGenerationThinkingTokensPerChar: avgGenThink,
    recapTokens: avgVoiceBlockTok,
    toolSchemaTokens,
    lookupResultTokens: avgLookupTok,
  };
  report.monthlyCosts = {
    uncached_10sessions_x_10turns: estimateMonthlyJournalCosts({ ...common, sessionsPerUser: 10, lookupsPerUserPerMonth: 10, live1CacheHitRatio: 0.0 }),
    uncached_5sessions_x_20turns: estimateMonthlyJournalCosts({ ...common, sessionsPerUser: 5, lookupsPerUserPerMonth: 10, live1CacheHitRatio: 0.0 }),
    uncached_1session_x_100turns: estimateMonthlyJournalCosts({ ...common, sessionsPerUser: 1, lookupsPerUserPerMonth: 10, live1CacheHitRatio: 0.0 }),
    cached_90pct_10sessions_x_10turns: estimateMonthlyJournalCosts({ ...common, sessionsPerUser: 10, lookupsPerUserPerMonth: 10, live1CacheHitRatio: 0.90 }),
  };

  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`Simulation complete! Wrote ${outPath}`);
  console.log(JSON.stringify({
    totals: report.totals,
    checks: report.checks,
    tokenMeasurements: report.tokenMeasurements,
    uncached10x10Usd: report.monthlyCosts.uncached_10sessions_x_10turns.incrementalTotalUsd,
    cached90pct10x10Usd: report.monthlyCosts.cached_90pct_10sessions_x_10turns.incrementalTotalUsd,
    uncached1x100Usd: report.monthlyCosts.uncached_1session_x_100turns.incrementalTotalUsd,
  }, null, 2));
} finally {
  await db.close();
}
