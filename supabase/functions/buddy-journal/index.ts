import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { GoogleGenAI, ThinkingLevel } from "npm:@google/genai@3.3.0";
import {
  CHARACTER_IDS,
  type CharacterId,
  JOURNAL_OUTPUT_JSON_SCHEMA,
  buildGenerationPrompt,
  dateRangeInclusive,
  previousUtcDate,
  timingSafeEqualStrings,
  validateJournalOutput,
} from "../_shared/character-journal.ts";

const model = "gemini-3.1-flash-lite";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-journal-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });

function isValidIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + "T00:00:00Z")) &&
    new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ error: "Journal service is not configured." }, 503);

  const raw = await request.text();
  if (raw.length > 4096) return json({ error: "Request is too large." }, 413);
  let body: Record<string, unknown> = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { return json({ error: "Invalid JSON." }, 400); }

  const db = createClient(url, service, { auth: { persistSession: false } });

  // Path 1: Authenticated user actions (on-demand lookup & playback-confirmed heard tracking).
  // Server enforces character ownership unconditionally regardless of any client label.
  if (body.action === "lookup" || body.action === "markHeard") {
    const authorization = request.headers.get("authorization") || "";
    if (!/^Bearer \S+$/.test(authorization)) return json({ error: "Sign in first." }, 401);
    const authClient = createClient(url, anon, {
      auth: { persistSession: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data, error } = await authClient.auth.getUser();
    if (error || !data.user || data.user.is_anonymous) {
      return json({ error: "Use a registered account." }, 401);
    }
    const character = body.character;
    if (typeof character !== "string" || !CHARACTER_IDS.includes(character as CharacterId)) {
      return json({ error: "Choose a built-in companion." }, 400);
    }
    if (body.action === "markHeard") {
      if (!isValidIsoDate(body.entryDate)) return json({ error: "Valid entryDate required." }, 400);
      const marked = await db.rpc("buddy_journal_mark_heard", {
        p_user: data.user.id,
        p_character: character,
        p_entry_date: body.entryDate,
      });
      if (marked.error) return json({ error: "Journal state is temporarily unavailable." }, 503);
      if (marked.data?.denied) return json({ error: "This character is locked." }, 403);
      return json({ journalVersion: 1, marked: Boolean(marked.data?.marked) });
    }
    const query = typeof body.query === "string" ? body.query.slice(0, 100) : "";
    const lookup = await db.rpc("buddy_journal_lookup", {
      p_user: data.user.id,
      p_character: character,
      p_query: query,
    });
    if (lookup.error) return json({ error: "Journal lookup is temporarily unavailable." }, 503);
    if (lookup.data?.denied) return json({ error: "This character is locked." }, 403);
    return json({ journalVersion: 1, match: lookup.data?.match ?? null });
  }

  // Path 2: Secured scheduled generation / backfill (requires cron secret or service role key).
  const cronSecret = Deno.env.get("JOURNAL_CRON_SECRET") || "";
  const suppliedSecret = request.headers.get("x-journal-secret") || "";
  const bearer = (request.headers.get("authorization") || "").match(/^Bearer (\S+)$/)?.[1] || "";
  let authorized =
    (cronSecret.length >= 16 && suppliedSecret.length > 0 && timingSafeEqualStrings(suppliedSecret, cronSecret)) ||
    (service.length > 0 && bearer.length > 0 && timingSafeEqualStrings(bearer, service));

  if (!authorized && !cronSecret && /^[a-f0-9]{64}$/.test(suppliedSecret)) {
    const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(suppliedSecret));
    const p_digest = Array.from(new Uint8Array(hash), x=>x.toString(16).padStart(2,"0")).join("");
    const check = await db.rpc("buddy_check_schedule",{p_digest});
    authorized = check.data === true && !check.error;
  }
  if (!authorized) return json({ error: "Unauthorized." }, 401);
  if (body.action !== "generate" && body.action !== undefined) {
    return json({ error: "Invalid journal action." }, 400);
  }

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) return json({ error: "GEMINI_API_KEY is not configured." }, 503);

  const yesterday = previousUtcDate(new Date());
  const requestedTarget = isValidIsoDate(body.targetDate) ? body.targetDate : yesterday;
  if (requestedTarget > yesterday) {
    return json({ error: "Cannot generate future UTC dates." }, 400);
  }
  const backfillMaxDays = Math.min(7, Math.max(1, Number.isInteger(body.backfillMaxDays) ? Number(body.backfillMaxDays) : 5));
  const selectedCharacters: CharacterId[] =
    typeof body.character === "string" && CHARACTER_IDS.includes(body.character as CharacterId)
      ? [body.character as CharacterId]
      : [...CHARACTER_IDS];

  const ai = new GoogleGenAI({ apiKey });
  const summary: Record<string, unknown>[] = [];

  // Characters are independent. Keep each character's missing dates sequential.
  const deadline = Date.now() + 115000;
  await Promise.all(selectedCharacters.map(async (character) => {
    const stateRes = await db
      .from("buddy_journal_state")
      .select("last_valid_entry_date")
      .eq("character_id", character)
      .maybeSingle();
    if (stateRes.error) {
      summary.push({ character, status: "failed", reason: "state_unavailable" });
      return;
    }

    let datesToRun: string[] = [requestedTarget];
    const lastValid = stateRes.data?.last_valid_entry_date;
    if (isValidIsoDate(lastValid) && lastValid < requestedTarget) {
      const nextAfterLast = new Date(Date.parse(lastValid + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
      datesToRun = dateRangeInclusive(nextAfterLast, requestedTarget, backfillMaxDays);
    }

    for (const targetDate of datesToRun) {
      if (Date.now() + 10000 > deadline) {
        summary.push({ character, targetDate, status: "deferred" });
        break;
      }
      const ctxRes = await db.rpc("buddy_journal_context", {
        p_character: character,
        p_target_date: targetDate,
      });
      if (ctxRes.error) {
        summary.push({ character, targetDate, status: "failed", reason: "context_unavailable" });
        break;
      }
      const ctx = ctxRes.data;
      if (ctx?.exists) {
        summary.push({ character, targetDate, status: "skipped", reason: "already_exists" });
        continue;
      }
      if (!ctx?.ready) {
        summary.push({ character, targetDate, status: "skipped", reason: ctx?.reason || "not_ready" });
        break;
      }

      const runInsert = await db.from("buddy_journal_runs").insert({
        target_date: targetDate,
        status: "running",
        characters_completed: [],
      }).select("id").single();
      const runId = runInsert.data?.id;

      let stored = false;
      let attemptsUsed = 0;
      let totalIn = 0, totalOut = 0, totalThink = 0;
      let lastErrors: string[] = [];
      let rejectionHint: string | undefined;

      // Retry once with explicit validation feedback if the first output has schema/continuity issues.
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (attempt > 1) await new Promise(resolve => setTimeout(resolve, 1200 + Math.random()*1800));
        const remaining = deadline - Date.now();
        if (remaining < 8000) break;
        attemptsUsed = attempt;
        try {
          const prompt = buildGenerationPrompt(ctx, rejectionHint);
          const schema = structuredClone(JOURNAL_OUTPUT_JSON_SCHEMA);
          if (!ctx.openCommitments.length) {
            Object.assign(schema.properties.commitmentUpdates.items.properties.action, {enum:["open"]});
          }
          const response = await ai.models.generateContent({
            model,
            contents: prompt.contents,
            config: {
              abortSignal: AbortSignal.timeout(Math.min(50000, remaining)),
              systemInstruction: prompt.systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
              maxOutputTokens: 900,
              responseMimeType: "application/json",
              responseJsonSchema: schema,
            },
          });
          const usage = response.usageMetadata || {};
          totalIn += Number(usage.promptTokenCount || 0);
          totalOut += Number(usage.candidatesTokenCount || 0);
          totalThink += Number(usage.thoughtsTokenCount || 0);

          const parsed = JSON.parse(response.text || "{}");
          const checked = validateJournalOutput(character, parsed, ctx);
          if (!checked.ok) {
            lastErrors = checked.errors;
            rejectionHint = checked.errors.join(" ");
            continue;
          }

          const saveRes = await db.rpc("buddy_journal_record_entry", {
            p_character: character,
            p_entry_date: targetDate,
            p_backstory_version: ctx.backstory.version,
            p_payload: {
              ...checked.value,
              model,
              inputTokens: Number(usage.promptTokenCount || 0),
              outputTokens: Number(usage.candidatesTokenCount || 0),
              thinkingTokens: Number(usage.thoughtsTokenCount || 0),
            },
          });
          if (saveRes.error) {
            lastErrors = ["database_write_failed"];
            continue;
          }
          stored = true;
          summary.push({
            character,
            targetDate,
            status: saveRes.data?.duplicate ? "skipped" : "stored",
            attempt,
            inputTokens: totalIn,
            outputTokens: totalOut,
            thinkingTokens: totalThink,
            estimatedRecapTokens: saveRes.data?.estimatedRecapTokens,
          });
          break;
        } catch (error) {
          lastErrors = [error instanceof Error ? error.name : "generation_error"];
        }
      }

      if (runId) {
        await db.from("buddy_journal_runs").update({
          status: stored ? "completed" : "failed",
          characters_completed: stored ? [character] : [],
          attempt_count: attemptsUsed,
          input_tokens: totalIn,
          output_tokens: totalOut,
          thinking_tokens: totalThink,
          error_summary: stored ? null : lastErrors.join("; ").slice(0, 600),
          finished_at: new Date().toISOString(),
        }).eq("id", runId);
      }

      if (!stored) {
        summary.push({
          character,
          targetDate,
          status: "failed",
          errors: lastErrors,
          inputTokens: totalIn,
          outputTokens: totalOut,
          thinkingTokens: totalThink,
        });
        // Preserve chronological order: stop backfilling later days for this character if an earlier day fails.
        break;
      }
    }
  }));
  const ok = !summary.some(r => r.status === "failed" || r.status === "deferred");
  return json({ ok, results: summary }, ok ? 200 : 503);
});
