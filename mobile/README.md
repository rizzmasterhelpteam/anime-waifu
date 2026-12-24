# Anime Assistant for Android

An Android app alongside the existing browser extension. Built with React, Capacitor and native Android services. Package `com.vantalum.animebuddy`, minimum Android 8.0. The extension remains separate.

## Test the app

Install the debug build for version `0.0.1` with `android/gradlew :app:installDebug` from `mobile`. Android may ask you to allow installation from the app opening the APK. Choose **Developer preview · test build** on the welcome screen to test all three worlds, movement, activities and floating mode without purchasing anything. This preview exists only in debug builds and does not grant voice access or create a membership.

Floating mode is off by default. Open Settings → Floating character → Enable floating mode, then allow Android's display-over-other-apps permission. Return and enable it once more after granting access. Press Home to see the character. Drag to move her with a walking animation or tap her to return to the app. **Playful** lets her walk on her own and **Calm** keeps her in place. To turn floating mode off, use **Hide floating character** in Settings or **Hide** in the app's notification.

Playful automatically selects activities, favoring walking. Calm keeps her peaceful. Activities also let you explicitly choose walking, dancing, gardening and relaxing. Existing character sprites, dance atlases and the animation engine are synchronized from the extension at build time. No 3D assets are shipped.

## Build locally

Requires Node 22+, Android Studio, JDK 21, Android SDK platform/build tools 36, and a current Android System WebView on the test device.

```powershell
cd 'C:\extensions\anime wifu\mobile'
npm ci
npm test
npm run android:sync
$env:JAVA_HOME='C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"
cd android
.\gradlew.bat assembleDebug assembleRelease bundleRelease --console=plain
```

`npm run android:open` opens this project in Android Studio. `npm run dev -- --port 5177` provides a browser layout preview. Native billing and floating mode require Android. The APK in `android/app/build/outputs/apk/debug/` is installable. Release APK/AAB outputs are unsigned until a production signing configuration is supplied. Keep keystores and credentials outside source control.

## Membership and Google Play setup

The Android draft uses a hard membership paywall, with no free release bypass. Assumed offer: all three character worlds and 120 connected voice minutes per paid month, displayed as $12.99 until Google Play supplies the localized price. This is independent of the extension's character purchases and voice plan. Confirm the Android offer before launch.

1. Create the Play Console app with package `com.vantalum.animebuddy` and a subscription product `anime_assistant_plus`. Create a monthly base plan with the intended prices. No trial offer is selected by this implementation.
2. Configure a Google Cloud service account with Android Publisher access and the relevant Play Console permission for this app. Store its JSON as the **server-side Supabase Edge Function secret** `GOOGLE_PLAY_SERVICE_ACCOUNT`. Never put the private key in Android assets or source control.
3. Upload a signed bundle to a Play testing track and add license testers. Native checkout requires the Play-installed testing build and a configured, active product. A sideloaded debug APK is for UI testing.
4. Verify purchase, restore, cancellation, renewal, refund and expired-membership behavior using actual Play test purchases before opening checkout to customers.

`supabase/functions/android-access/index.ts` is deployed to the existing Anime Assistant Supabase project. Its migration is `supabase/migrations/20261129075101_android_membership.sql`. It authenticates the Supabase account, checks the receipt with Google, binds the receipt to the account's hashed ID, acknowledges confirmed payments, and updates a service-only membership table. Client code cannot grant membership. Status refreshes verify cached receipts after two minutes. Real-time developer notifications are still needed before launch for prompt lifecycle handling when the app is closed.

Connected voice is metered with a database row lock and one active session lease. Heartbeats run every 15 seconds. Renewals reset the allowance, duplicate receipt verification retains usage, and a competing session is rejected. The official app ends calls when time is exhausted. **The current Gemini transport connects directly from the client using an ephemeral token. A server relay is still required to enforce a hard cutoff against a modified client. Do not treat client heartbeats alone as production billing enforcement.**

## Accounts and live voice

Uses the existing Supabase accounts and Gemini Edge Function. Add this exact URL to Supabase Authentication → URL Configuration → Redirect URLs:

```text
com.vantalum.animebuddy://auth-callback
```

Email confirmation, password recovery and Google OAuth return through that deep link. Google also requires the existing Google provider configuration. Email/password requests use the existing Auth configuration. Account deletion is available in the app and explicitly warns that Play subscriptions must be canceled separately.

Live voice uses the existing character personalities, Japanese delivery instructions, listening cues, mouth animation, contextual expressions and requested movements. Android asks for microphone access on first use. With floating mode enabled, an active call can continue when you go Home or switch apps. The floating **Mic** button brings the app forward to start a new call, since Android requires a visible activity to start microphone capture in this flow. Once connected, use **End** on the overlay or **End voice** in the microphone notification to stop. Leaving the world inside the app also ends the call. Background voice still needs testing on a physical Android phone.

Conversation memory defaults on for new settings. The existing saved preference is respected. Open Settings → Notes to edit or delete individual paragraphs. Characters can save up to 12 short notes about useful, nonsensitive details from voice conversations. Turning memory off disables note saving and excludes stored notes from new voice sessions. Notes use the existing user-owned Supabase memory row. No raw audio is stored by the Android app.

## Verification and release gaps

Completed locally: JS tests (6), shared voice contract regression, Android debug/release compilation, release bundle compilation, database lease/renewal/expiry checks inside a rolled-back transaction, emulator checks of all worlds, dance playback, screen switching, settings, and Android floating permission/overlay.

Not verified end-to-end: Google Play purchases, Google OAuth through the new redirect, or live microphone → Gemini → speaker on a physical Android phone. The required Play account/product/service-account configuration is not available in this workspace. No fake successful payment or free production voice allowance is installed.

Before public release: supply signing, finish Play configuration and receipt lifecycle notifications, deploy server-enforced voice transport, test auth/voice on a real phone, update published privacy/refund/support policies for Android, complete Play Data Safety/foreground-service declarations and content review. This app does not currently read device/app notifications. The notification used by floating mode is its own foreground-service control.

The new membership table deliberately has RLS enabled and no client policies, with grants revoked from `anon` and `authenticated`. Supabase's [“RLS enabled, no policy” informational advisory](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy) is expected for this server-only table. Pre-existing [anonymous-account policy advisories](https://supabase.com/docs/guides/database/database-advisors?queryGroups=lint&lint=0012_auth_allow_anonymous_sign_ins) and [disabled leaked-password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) were not changed as part of this Android build.
