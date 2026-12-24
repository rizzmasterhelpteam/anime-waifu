# Android shop deployment

## Configuration

- Apply `20261213120000_android_commerce.sql` after the existing Android membership migrations. Deploy `android-access` and `companion-voice`. Keep `ANDROID_COMMERCE_ENABLED` unset while verifying the migration and existing Plus access.
- Keep `anime_assistant_plus` with its monthly base plan. Add `anime_buddy_pro` as a separate monthly subscription. Create one-time products `buddy_crimson`, `buddy_demon_queen`, `buddy_voice_1h`, `buddy_voice_3h` and `buddy_voice_6h`. Enable one purchase per checkout. Configure localized prices in Play Console.
- Run `deno run --allow-env --allow-net supabase/voice-relay/main.ts` from a long-lived Deno host with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Serve it behind TLS with WebSocket upgrades and no purchase-ticket query strings in access logs. Set `ANDROID_VOICE_RELAY_URL` to its `wss://…/voice` URL on the voice function. Check the relay's `/health` endpoint.
- Point Play's Pub/Sub push subscription at `/functions/v1/android-access/play-events` using an authenticated push identity. Configure `PLAY_PUBSUB_AUDIENCE` and `PLAY_PUBSUB_EMAIL` to match the push token. Enable one-time product and subscription notifications. The endpoint accepts Google-signed ID tokens for that identity and uses Play's API for the current subscription state.
- Turn on commerce in the test project using `ANDROID_COMMERCE_ENABLED=true`. Verify real Play license-test purchases, upgrade price and renewal date, retry/restore, voided purchases, and voice reconnect/expiry before enabling it in production.

## Checks

Run `npm test` and `npm run test:commerce` from the mobile directory. The latter runs the migration against a local PostgreSQL instance in PGlite. Inspect the Play subscription receipt and server balance after a partial Plus cycle upgrade. Test a call with less than 15 seconds of credit, a top-up during a call, and a second device trying the same account.

The Android shop preview currently uses device speech synthesis. Supply approved recordings of the three character voices before using the preview as a representation of the live voice.

## Onboarding rollout

Apply `20261213180000_buddy_onboarding.sql` after the memory and commerce migrations. Deploy `buddy-onboarding` and redeploy `android-access`. Supply the existing Gemini API key to the project. The Android onboarding flag is `ANDROID_ONBOARDING_ENABLED=true` and the server also requires commerce checkout to be configured. Keep the flag unset until a verified Play checkout and restore have both succeeded. Debug installs expose Preview onboarding without saving account data or opening checkout.

Run `node scripts/check-buddy-onboarding.mjs` from `mobile` to verify consent, idempotency, and rate limiting in a local database.
