# Supabase setup — Anime Assistant

Project: `kzagpsiqmpxohpwjlmuo` (Singapore). No Vercel deployment is required.

## Deployed

- Profiles and companion preferences, owned by the authenticated user.
- Conversations and messages with indexed ownership constraints and cascade deletion.
- Row-level security on all app tables; anonymous access is denied.
- The server enforces 20 token issuances per minute and 100 per UTC day per account. A limited response includes the time until the quota resets in the `Retry-After` header.
- `companion-voice`: validates the bearer session with Supabase Auth and issues a single-use Gemini token, valid for ten minutes, with a one-minute connection-start window. Model, voice, persona, audio output and context compression are constrained on the server. The model is fixed to `gemini-3.8-live`; Extended Thinking is not used.
- `companion-chat`: retired; authenticated requests return HTTP 410 with an instruction to upgrade. It makes no AI calls.
- `auth-complete`: a public static email-confirmation landing page.

The voice gateway setting `verify_jwt=false` is intentional: the function performs its own authentication with `/auth/v1/user` before any quota or provider operation. This also allows CORS preflight and modern signing keys. It is not an unauthenticated token API.

## Finish provider configuration

1. In **Edge Functions → Secrets**, set **`GEMINI_API_KEY`**. No `GEMINI_MODEL` secret is required: the voice model is fixed in the backend. Any old `GEMINI_MODEL` value is ignored. Enable Gemini API access/billing for `gemini-3.8-live` in the Google project owning the key. Never put the private key in extension code or Git.
2. Create a Google OAuth **Web application** client in Google Cloud. Its authorized callback URI is `https://kzagpsiqmpxohpwjlmuo.supabase.co/auth/v1/callback`. Configure the consent screen and test users as required by Google.
3. In **Supabase Authentication → Sign-in providers → Google**, enable the provider and enter that client ID/secret. Keep the client secret there.
4. In **Authentication → URL Configuration**, allow:
   - `https://kzagpsiqmpxohpwjlmuo.supabase.co/functions/v1/auth-complete`
   - Your extension's exact `chrome.identity.getRedirectURL('supabase')` URL. For the unpacked project at the current development path this is `https://damdpmphkjmbipobpnkcfmgdlhnhlgii.chromiumapp.org/supabase`. Verify the extension ID in Chrome before saving; a Store release or different unpacked path can have a different ID.
5. Set the Site URL to an appropriate account landing page (the `auth-complete` URL above works for this initial setup). Keep email confirmation enabled.
6. Configure custom SMTP for production email confirmation/delivery. Supabase's default sender is restricted and is not a production email service. Do not disable confirmation merely to bypass email setup.

## Extension

Reload the extension and refresh existing tabs. Open **Account** to sign in with email and password or save and restore preferences. Preference sync is manual. Browser positions, hidden domains, and custom model files stay local.

Click **Voice off** in the extension popup or the microphone on the companion. If the button changes to **Allow mic**, open the setup page and choose the browser's persistent Allow option. The setup page closes once background capture works. Voice continues when you close the dashboard or switch tabs. The extension renews the connection and retries temporary failures. Click the mic again or sign out to end the call.

The extension streams 16 kHz mono PCM in 50 ms frames directly to Gemini over a constrained WebSocket. Gemini returns speech audio, which drives the character's mouth. Seraphina uses Sulafat, Crimson uses Leda, and Demon Queen uses Kore. Server-side prompts guide accent and delivery.

This extension does not save voice recordings or transcripts. Google's processing/retention terms still apply. Context compression bounds retained audio context; it does not make the API free or establish a hard dollar budget. Before public release, measure actual billed usage and set commercial minute limits/budget controls; the current session-start quota is only an abuse guard.

Voice personalities are selected on the server for each new call. Seraphina is around 25: mature, carefree and confident, teasing like a close friend with understated hints of attraction. Crimson is 24: impulsive, attention-seeking and dramatically affectionate, with brief playful jealousy and mock indignation. Both respect boundaries and real relationships; Crimson accepts a busy user or an ended call without guilt or pressure. Verify their delivery with real voice calls: a compliment, mention of another woman, a request to stop flirting, and "I need to go" should produce distinct but respectful responses. Existing calls keep their original persona until restarted.

Sessions and PKCE verifiers live in extension-origin IndexedDB, not page-accessible storage. Cloud operations accept requests only from the extension popup. Only the public project URL and publishable key are shipped. Auth dependencies are bundled locally for Manifest V3; there is no remote JavaScript loading. The small auth bundle is registered at worker startup because Chrome disallows loading previously unregistered worker scripts after installation.

## Development and validation

`npm run test:voice` covers permission recovery, cancelled starts, quota responses, short-lived tokens, renewal, and audio cleanup with simulated device and transport responses. `npm run test:cloud` checks the deployed functions and verifies that the project rejects unauthenticated requests. Use a test account and an unpacked build to verify browser permission behavior and live Gemini playback.

References: [Supabase Google login](https://supabase.com/docs/guides/auth/social-sign-in/auth-google), [function secrets](https://supabase.com/docs/guides/functions/secrets), [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp), [Gemini Live API](https://aistudio.google.com/docs/live-api), [ephemeral tokens](https://aistudio.google.com/docs/live-api/ephemeral-tokens).
