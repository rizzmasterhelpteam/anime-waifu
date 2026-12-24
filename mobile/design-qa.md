# Android build QA

## Findings and release gates

- **P1 — Live billing verification is blocked by configuration.** No Play product/service-account credentials were supplied. Native checkout, server receipt verification and restore are implemented. Missing configuration returns an error and grants no membership. Complete the setup in `README.md`, then test real Play license-test purchases, refunds and renewals. The debug preview is clearly labeled and absent from release builds.
- **P1 — Voice quota enforcement has a transport gap.** The official app meters connected time with database session leases and ends calls at the allowance cap. Gemini currently connects directly using an ephemeral token. A server relay is required before claiming enforcement against modified clients.
- **P1 — Android auth and voice need physical-device acceptance.** Email/password and Google OAuth use the existing Supabase account. The new Android redirect still needs allowlisting. No real Google login or microphone-to-Gemini conversation was verified on a phone. Foreground voice is implemented. Background microphone use is absent.
- **P3 — Header avatars and splash use existing artwork.** Small avatars use the original full-body sprites, which read less clearly than the face close-ups in the concept. The launcher/splash image also has limited original resolution. Supply dedicated high-resolution portrait/icon assets before store screenshots.

## Visual sources and comparison

Sources of visual truth:

- `C:/extensions/anime wifu/design/android-concepts-20261129/01-onboarding-membership.png`
- `C:/extensions/anime wifu/design/android-concepts-20261129/02-worlds-voice.png`
- `C:/extensions/anime wifu/design/android-concepts-20261129/03-activities-settings-account.png`

Actual implementation evidence is under `C:/extensions/anime wifu/mobile/qa/`. Full comparison: `comparison-world.png`. Focused control comparison: `comparison-controls.png`. These technical montages contain concept and emulator captures together. Original captures include `final-welcome.png`, `final-characters.png`, `final-seraphina.png`, `crimson-world.png`, `queen-world.png`, `dance-active.png`, `final-settings.png`, `final-floating-settings.png`, `final-overlay.png` and `overlay-drag.png`.

The concept board is 1586×992 pixels. Its first world panel is approximately 380×841, cropped at (13,89). Initial emulator captures were 1080×2400, with native system bars excluded from comparison. A second pass used an isolated Android 35 emulator resized to approximately a 380×841 CSS content area at density 420 (2.625 physical pixels per dp). `matched-world.png` captures the 998×2460 display. The comparison crops system chrome and normalizes its 998×2208 content to 380×841. No image is stretched to compensate for a different phone shape. Native status/navigation bars are expected additions to the generated concept.

The current screenshots show calm/idle, playful/walking, active dance, settings, and floating state. The concept's connected-call screen was reviewed as a target, but an actual connected-call screenshot is unavailable. This is a functional Android implementation rather than a browser phone-frame prototype.

## Required fidelity surfaces

- **Fonts and typography.** Bundled Inter 400/500/600/700 keeps offline UI typography consistent. Headings preserve the concept's strong hierarchy and tight tracking. World bubble text and talk controls were enlarged after direct comparison. Dynamic account text can wrap. No remote font request is required.
- **Spacing and layout rhythm.** Dark full-screen pages, large character cards, bottom controls and rounded activity sheets preserve the concept hierarchy. Settings rows respond across the entire row. World composition was adjusted after the first normalized comparison to enlarge/elevate the character and reduce the gap above her head. Walking is bounded to keep the bubble inside the room. Screens scroll where needed.
- **Colors and tokens.** `#141519`/`#19191f` surfaces, `#c1b3ef` accent, pale text and muted dividers follow the approved lilac/dark direction. Native system bars were corrected to use a dark background with visible status icons. Selected Calm/Playful and disabled controls have distinct states.
- **Images.** All three rooms are bundled illustrated raster assets produced for this app. Characters use the original transparent extension sprites and dance atlases. The generated concept's characters were illustrations of the desired direction, so reusing the actual established characters is intentional. No CSS/emoji substitute is used for character or room art. Background crops are responsive and naturally differ from the concept's framing. Existing fine sprite outlines and small avatar resolution are residual polish items.
- **Copy and content.** App name, character names, greetings, prices, month allowance, restore, cancel instructions and permission copy are coherent in the app. Crimson uses a platonic sibling role. Demon Queen uses “puny mortal.” Unavailable billing/voice is explained instead of displaying a false success. Ambient sound and device-notification reading are not advertised as implemented settings.

## Comparison and fix history

1. **P1 — Leaving a world could cause a black screen.** Cleanup accessed a detached actor wrapper. Added null guards and cancellation of stale activity preparation. Retested character selection → each world → settings → character selection. Evidence: three world captures and `final-settings.png`.
2. **P2 — Settings labels were not tappable.** Only the right-side value/caret handled navigation. Replaced navigable rows with full-width semantic buttons. Retested tapping the Floating character label itself. Evidence: `final-floating-settings.png`.
3. **P2 — System chrome had poor contrast.** Initial white bars were inconsistent with dark screens, and a theme-only change produced dark status icons on a dark background. Configured Capacitor SystemBars with explicit DARK style. Evidence: `final-welcome.png`, `final-characters.png`.
4. **P2 — World foreground scale was too small.** The initial normalized comparison showed the character, bubble and talk control smaller than the source. Increased character height, moved her ground position upward, enlarged the bubble/talk typography and limited walking to avoid edge clipping. Final evidence: `comparison-world-final.png` and `comparison-controls-final.png`.
5. **Native overlay lifecycle.** Tested off-by-default state, Android permission flow, display over Home, dragging, and return/hide controls. Added service expiry, bounded size/position, background-start failure handling and sign-out cleanup. Evidence: `final-overlay.png`, `overlay-drag.png`.

## Validation

- Six endpoint contract tests pass. Existing voice-contract regression passes.
- Debug APK, unsigned release APK and unsigned release AAB compile successfully, including release lint-vital checks. Release `BuildConfig.DEBUG` is false.
- Deployed `android-access` returns 401 without authentication. Membership table RLS is enabled, client table grants are revoked, and clients cannot execute the metering RPC directly.
- Database purchase deduplication, renewal reset, lease conflict, connected time charging and expired access were checked in a rolled-back transaction. No test memberships remain.
- All three worlds and existing dance playback were viewed on the Android emulator. Floating mode was viewed on Home and dragged. No Android fatal crash was recorded in the final regression. Expected “billing unavailable” errors occur on this emulator without a configured Play Store/product.

## Final result

**Passed for the tested native UI, packaged builds, local backend contracts and emulator activity/overlay flows. Blocked for public paid release and complete physical-device voice acceptance** by the gates above. This is an installable development build. It is not a published or production-validated app.

## Implementation checklist

- [x] Separate Android project with all three worlds and bundled 2D animations.
- [x] Optional floating character off by default.
- [x] Real account integration and release paywall, with an explicit debug preview.
- [x] Native Play billing and authenticated receipt/meter backend.
- [x] Build/install/regression checks and evidence captured.
- [ ] Play configuration, signed testing-track build and real purchase lifecycle checks.
- [ ] Android OAuth redirect configuration and physical-phone voice checks.
- [ ] Server-enforced voice relay, Play lifecycle notifications, Android-specific published policies and store declarations.

## Anime Buddy intro and saved memories, December 12

Scope of this pass is the WebView UI. The reference is the supplied purple Anime Buddy splash with four feature bubbles. The approved crescent logo and existing Seraphina wave replace its original mascot and illustration.

- Tested on the connected POCO at 392 × 791 CSS pixels. The first capture put Fun Talks too close to the right hand. Moving the lower labels from 71% to 73% cleared the hand. The final [phone capture](qa/actual.png) shows the title, four readable bubbles and ring with no overlap on the character's face. The small floating toolbar belongs to the device.
- The wave canvas rendered and the ready event removed the intro. The Android system launch frame and launcher label still need an installed update.
- Settings opened Saved memories, displayed All characters and Seraphina follow-up labels, saved an edit and deleted a sample entry. The isolated test used fixture data and reported no UI errors. Live cross-call testing requires the configured backend.
- final result: passed
