# Review and correction brief — 2026-11-16

Review scope: all current tracked changes, the new voice catalog/controller and GLBs, asset-generation scripts, tests, reference sheets, and representative live renders of both characters. This was a review, not an implementation pass. No application code, model, animation or existing sprite was edited during this review.

Verdict: the existing dance corrections have improved, but the new voice-action feature is incomplete and has reproducible functional and visual defects. Passing local tests does not establish that a spoken request can trigger an action.

## Findings, in priority order

### 1. [P1] Spoken requests have no route to actions

`popup/voice.js:45–55` sets up audio and consumes PCM parts, but declares/handles no structured action calls and returns no tool responses. The constrained server configuration in `supabase/functions/companion-voice/index.ts` likewise has no action tools. The only outgoing `WAIFU_AI_ACTION` messages from the voice UI contain `mouthOpen`.

Independent test: injected a structured function-call message into the existing mocked live socket. No action was forwarded and no tool response was sent. Thus asking for jump, blush, bow, etc. currently cannot trigger the new feature through the actual voice path. Stop requests and natural reactions are also not connected to it.

### 2. [P1] Push-ups have discontinuous motion and unsupported contact

`pipeline/build_voice_actions.py:278–323` concatenates Lie_Down, Push_Ups and Lie_StandUp without matching transition poses or root trajectories. `export_voice_glb` then applies the standing foot-only `fit_floor` function to this floor exercise. It has no planted-hand constraint.

Independent real-rig simulation found a hips rotation rate of **88.07 radians/second at 3.0167 seconds**, on both characters. The existing non-voice full-rig test rejects rates above 22 radians/second. Side-view live renders also show poor hand support and an awkward horizontal body/garment pose. These clips need real repair; valid quaternion data is insufficient.

### 3. [P1] Action deadlines truncate recovery and repetitions

`shared/voice-action-catalog.js:42` defaults pushup to 6.5 seconds, but each shipped pushup clip is **7.4 seconds**. `content/companion.js:1672–1677` cancels at the catalog deadline. It cuts the standing recovery short. Jump is 2.3333 seconds per clip; two requested repetitions need 4.6667 seconds, while the default action deadline is 3.2 seconds. Pushup repetitions replay the entire entry/exercise/exit sequence, not just the exercise cycle.

Tie completion to the actual playback lifecycle and separately budget entry, requested repetitions and exit. Never silently cut a floor routine to idle.

### 4. [P1] 2D availability claims many missing actions and expressions

`shared/voice-action-catalog.js:72–81` marks every expression and gesture supported for both 2D characters. `content/animator.js:455–490` only stores most expression IDs, maps several unrelated gestures to the existing think pose, and has no heart-pose implementation. `apiExpression` affects blush but does not render distinct mad, pout, wink, smile, eye-roll, etc. faces. The full-body nod/shake/bow/stretch transforms at lines 850–879 are whole-sprite movements/scaling, not the referenced articulated actions.

Live 2D Crimson heart_pose + mad remained the normal standing character. The speech overlay adds a fixed ellipse over the artwork without frame-specific mouth registration or removal of the original mouth.

Provide source-consistent assets/layers for supported actions; otherwise mark them unavailable. Do not claim all-true support or return success for a standing placeholder. Keep original existing sprites and dances intact.

### 5. [P2] New 3D key poses do not match their labels

`pipeline/build_voice_actions.py` authors new arm poses using fixed Euler values, without checking the resulting hand positions on the actual rigs. In fresh live renders with the harness clock aligned, both heart poses leave the hands far apart beside the shoulders; no heart is formed. The supplied boards also label open-arm poses as clasped/folded arms. The stretch pose is a wide raised-arm pose rather than a convincing overhead reach.

Repair the authored poses using measured rig geometry and actual clothed-model previews. Check hands, elbows, fingers, support and cloth from front/side. Export the corrected motion rather than hiding errors with runtime joint clamps.

### 6. [P1] A cancelled action can restart when loading finishes

`content/vrm-animator.js:743–752` retries an action after asynchronous loading, without checking whether its original request/session/model is still current. Independently reproduced: request an unloaded bow, cancel it, resolve loading; `voiceAction.name` becomes bow again.

Use request generations/session IDs and model identity checks. Deduplicate in-flight loads. A disposed animator or cancelled request must never replay. Propagate actual load/playback failure to the caller instead of always reporting success.

### 7. [P2] Voice actions do not suspend automatic movement or fully honor lifecycle/settings

The new action handler does not stop an active stroll/garden/dance or pause the automatic director. `scheduleAutoBehavior`'s busy test at `content/companion.js:527` ignores active voice actions, so the page can move the avatar during a floor action. A face cue sent as `action: blush` also becomes a body-action request, unnecessarily competing with body state.

Native `content/authored-motion.js:81–92` selects voice clips before its animation-disabled guard. Independent selection test returned jump with `microMotion=false`. Hidden-page handling and in-place model changes do not invalidate pending voice actions; the controller's renderer/model availability is only set at session start and may become stale after a switch.

Use explicit face/body layers and a temporary behavior lock. Cancel safely on stop/disconnect/hide/drag/model or renderer switch. Respect animation settings. Restore the user's previous Calm/Playful choice without restarting stale activity.

### 8. [P2] Mouth state and ignore/user-speech handling are incorrect

`popup/voice.js:23` sends a constant mouth value immediately when audio is scheduled, including queued future chunks, rather than deriving it from audible playback. On call end, playback callbacks are gated out by `call=null`; native `cancelVoiceAction` at `content/vrm-animator.js:769` does not clear `mouthOpenWeight`. Independently reproduced renderer cleanup leaves a value of 0.8.

There is no authored ignore clip, and no mapping to turn_away/fold_arms, though the catalog marks ignore available. `content/companion.js:1629` treats the companion's own output mouth opening as user speech. Actual user-spoke events are not emitted by the voice UI. Ignore can therefore remain only an angry face, or be cancelled by the companion's own speech.

Keep listening, distinguish incoming user speech from output audio, cancel ignore on genuine user activity, and reset speech state on end/disconnect. Drive mouth movement from audible PCM timing/envelope and preserve it during body actions.

### 9. [P2] Expression-only requests bypass cooldown; invalid provenance passes

`shared/voice-action-catalog.js:166–170` checks cooldown only for action IDs. The handler records only `val.action`. An expression-only blush remains accepted immediately after recording a blush cooldown. A nod with `provenance: bogus` is also accepted. Validate provenance against its allowlist and apply/record cooldown on the actual semantic face/body events independently.

### 10. [P2] Current visual/test evidence misses these defects

`tests/capture_voice_actions.html:49,89` starts actions using performance.now(), then renders timestamps from zero (lines 54,112). Its advertised time is not the actual clip time and varies with load duration. Some supplied facial-board cells are blank. Fix the harness clock and require painted model/asset readiness before capture.

The 2D tests assert stored IDs/weights and success returns rather than visible distinctions. The new native tests check expression values without verifying that the intended body clip is actually selected at those timestamps. They do not cover the real live socket action path, contact quality, default completion, delayed cancellation or automatic movement arbitration. Keep the existing tests and add meaningful coverage for these gaps.

## What passed / improved

- `npm run test:motion`, `npm run test:dance`, `npm run test:behavior`, `npm run test:voice` all passed.
- `node tests/voice-actions.cjs`, `node tests/test_runtime_dance_playback.cjs`, and `node tests/targeted-regression-checks.cjs` also passed, subject to the coverage limitations above.
- Seraphina's previously incorrect wide-arm pose at dance 7.2 seconds now has lowered arms. The facing/acting still does not exactly match the 2D source, so this is an improvement, not approval of exact choreography parity.
- Crimson's 5.5-second hands-on-hips phrase is present in the live 3D render.
- Fresh Seraphina blush rendered on the face; wink composition and active-action mouth values have local regression coverage. These do not establish a complete expression catalog or live conversation integration.
- Existing walking/gardening tests remain green. Existing 2D sprite and dance artwork was not replaced by this patch.
- Twerk is explicitly unavailable; 2D pushup is explicitly unavailable. Keep that honesty until valid assets exist.

The legacy dashboard/performance/opacity/size/coverage browser scripts could not start because the local Playwright module is missing. No dependency was installed and no live authenticated Gemini/Supabase call was made. This review does not certify dashboard performance, deployed backend state, or exhaustive all-angle garment coverage.

## Copy this task to Antigravity

Work in `C:\extensions\anime wifu`. Read this entire report and the original `ANTIGRAVITY_PROMPT.md` beside it before changing anything. Preserve all current uncommitted work and existing good dance/model fixes. Leave changes local; do not commit or push.

Repair the findings above in this order:

1. Wire real live voice structured action calls through the existing constrained server configuration, voice websocket handler, shared validation and renderer. Use the provider's official current tool-call contract. Do not add a separate STT/TTS service or expose private credentials. Match tool IDs with responses and return truthful unsupported/failure results. Limit events to the active call, intended companion and current session; do not indiscriminately drive every tab.
2. Fix controller lifecycle, behavior arbitration, actual clip completion, bounded repetitions, animation settings and cancellation generations before enabling major routines. Keep face-only cues independent of body playback. Validate explicit requests using current voice-turn context, not an arbitrary model-supplied provenance string alone. Exercise routines must not originate from autonomous Playful scheduling.
3. Repair pushup contacts, root motion and segment transitions, including stand-to-floor and return to standing. Correct heart/stretch/bow/turn poses on both actual rigs. Retain unsupported status for any routine that cannot be made convincing in the existing costume. Do not fake a different routine or enable an unusable clip.
4. Implement truthful 2D expression/gesture coverage with original-style registered assets/layers; remove all-true support for unfinished entries. Correct mouth/cheek registration per source frame and preserve existing sprites/dances.
5. Fix ignore, incoming user-speech events, audible mouth timing, call-end cleanup, expression cooldowns and provenance validation.
6. Fix the visual fixture's clock/readiness, regenerate nonblank evidence, and add integration/regression checks for every reproduced failure. Do not weaken existing thresholds to pass new broken motion.

Required validation: both characters × both render modes; explicit and contextual voice calls; missing/unknown actions; actual tool responses; active-action speaking/silence; face cue during a body routine; both Calm and Playful; walk/garden interruption; stop during loading; stop during floor exercise; model/renderer changes; hidden and disabled animation; call reconnect/end; repeated actions and full recovery. Measure pushup hand/foot contact and angular discontinuities. Capture synchronized full-body front/side video and face close-ups with consistent clocks. Confirm the prior dance fixes and all existing motion/behavior/voice checks still pass.

Return changed files, honest per-renderer action availability, tests with their real coverage, visual evidence, and remaining limitations. Do not claim the feature complete until a real spoken request demonstrably reaches the correct rendered action and returns safely.
