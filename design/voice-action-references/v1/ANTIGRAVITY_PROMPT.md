# Voice-only expressions and actions

Work in `C:\extensions\anime wifu`.

Implement voice-triggered expressions, gestures and actions for Seraphina and Crimson in both existing render modes. The reference sheets and action catalog are in `C:\extensions\anime wifu\design\voice-action-references\v1`.

Preserve the current uncommitted model/dance fixes. Back up local changes and capture the current passing checks before starting; do not reset or replace the working tree.

The PNG sheets are design/key-pose references. They are NOT ready-to-use animation atlases or complete motion capture. Preserve each renderer's established character identity and proportions: existing 2D art stays 2D; native 3D characters keep adult proportions. Use the supplied original sprites when producing any additional 2D assets. Preserve the current models, outfits, coverage and accessories.

The movement sheets illustrate jump, push-up, bow and stretch. The image service rejected the requested twerk storyboard, so that action has a text specification only; do not claim that a visual reference or finished clip for it is supplied.

## Trigger rules

- New reactions run only during an active voice conversation. They must never be added to Playful's automatic activity weights, attention timers, page notifications or startup behavior.
- Natural conversational reactions can include smile, blush, shy glance, smirk, laughter, surprise, confusion, thinking, a mild pout or mock anger, a wink, nodding and head shaking.
- Jump, push-up, twerk, bow, stretch, heart pose and other major body routines require a clear user request. An assistant's own line or unrelated webpage text must not start them.
- `ignore` is a brief visual turn-away/folded-arms reaction. Keep listening; stop or acknowledge when the user speaks again. Never disable the microphone or ignore a stop request.
- Seraphina's acting is restrained, mature and teasing. Crimson's is more energetic and playfully dramatic. Keep both identifiable as adult fictional characters.

## Integration and controller

Inspect the existing voice flow, including `C:\extensions\anime wifu\popup\voice.js`, and the `WAIFU_AI_ACTION` handler in `C:\extensions\anime wifu\content\companion.js`. Reuse the application's existing secure message transport. Add structured, allowlisted action calls to the live voice integration; keep credentials server-side.

Use one shared semantic action catalog/controller, with renderer-specific adapters and assets. A request can contain an action ID, expression ID, bounded intensity, bounded duration/repetitions, and explicit/contextual trigger provenance. Validate it against the active voice session and per-renderer availability. Keep intensity and timing out of arbitrary model-generated code. Never execute generated JavaScript or arbitrary joint angles.

Support a face layer plus at most one major body action. Voice actions temporarily interrupt automatic activity and restore the previous Calm/Playful state afterward; they must not permanently change the user's selected mode. Respect animation-disabled settings. Starting voice mode alone must not launch a physical routine.

Use short cooldowns for contextual reactions to prevent repetition. Large actions should play once or for a small requested repetition count, with bounded duration. Avoid a growing queue of stale reactions. Align reactions with the relevant speech segment rather than waiting until the whole answer ends. Reuse the current live audio pipeline rather than adding separate speech recognition or TTS services.

## Animation quality

- Implement facial reactions with supported, bounded expressions. Attach blush shading to the cheeks in the renderer's actual face coordinate system; do not tint the whole model or webpage.
- Compose blinking/winks without doubling eyelid closure. Preserve voice-driven mouth/viseme animation during EVERY body action. A neutral facial base must not mute speech lip sync.
- Make gestures coordinated across head, shoulders, elbows, wrists, torso and balance. Use prepared animation assets rather than unrelated sine waves and repeated isolated limb lifts.
- Native 3D actions need properly authored/retargeted skeletal clips. Preserve the current authored-motion path and all existing non-voice clips. Review in the actual clothed VRMs with the existing materials and spring bones.
- 2D actions need registered source-consistent drawings, layered articulation where appropriate, or proper sprite sequences. Do not warp the full character bitmap to fake a push-up or use a 3D screenshot as a replacement for the existing 2D character.
- Jump requires anticipation, takeoff, a modest airborne arc, soft landing and recovery. Keep the avatar within the viewport and land on the same virtual ground.
- Push-up requires a safe standing-to-floor setup, hands under shoulders, coordinated plank/lower/press movement, planted hands and feet, and a return to standing. The sheet depicts the exercise cycle; entry and exit must be authored separately.
- Twerk is a short, explicitly requested adult standing hip-pulse routine, with modest knee/pelvis motion and stable feet. Keep the exact covered outfit, hems and camera framing. Test both costumes; no lifted skirts, exposed underwear or clipping.
- Stretch requires balanced overhead reach and gentle side bends. Bow requires a controlled torso inclination, stable footing and recovery.
- If a requested physical action cannot yet be animated properly for a renderer or costume, report it as unavailable and keep the character stable. Do not map it to a different action, claim it played, or present a standing placeholder as finished.

Provide smooth entry/exit transitions and cancellation. A spoken "stop", voice-session end/disconnect, renderer/model switch, dragging or hiding the companion must cancel safely, clear temporary layers and return to an appropriate supported pose. Floor actions need a short safe recovery, not a snap from prone to standing. Keep the rest of the extension responsive.

## Scope and delivery

Add new assets and the minimum routing/controller code required. Preserve existing 2D sprites/dances, both current model assets, walking, gardening, the corrected dance endings, dashboard, auth and payments. Do not push or commit; leave the work local for review.

Implement in stages: expressions and small gestures first, then jump/stretch/bow, then the more demanding floor and hip-pulse routines. Keep an honest per-model/per-renderer availability list. Complete the requested catalog where possible; report any unfinished actions explicitly.

## Verification

1. Verify each supported action on BOTH characters in BOTH render modes using the actual renderer. Include close-up facial and full-body recordings.
2. Confirm every new action remains absent from automatic Playful scheduling and never triggers outside an active voice session.
3. Test explicit requests, natural contextual reactions, unknown IDs, cooldowns, repeated requests, interruptions, cancellation and voice reconnection.
4. Assert speaking mouth movement while the selected body action is ACTIVE, including during dance and push-up; also test silent expressions and overlapping blink/wink cues.
5. Test floor contacts, viewport boundaries, costume clipping, action recovery and model switching.
6. Run `npm run test:motion`, `npm run test:dance`, `npm run test:behavior` and relevant existing voice tests. Add focused tests for this new controller without weakening existing checks.

Deliver implemented local changes, a changed-file list, an action-availability matrix, test results and synchronized reference/runtime recordings. Identify remaining visual mismatches and missing assets plainly.
