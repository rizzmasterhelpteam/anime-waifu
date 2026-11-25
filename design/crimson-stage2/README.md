# Crimson refinement — 17 November 2026

Continued both appearance and authored animation work from the existing local files. Changes are local and uncommitted.

## Appearance

- Coordinated, modest waist shaping and softer coat-tail flare, retaining the current outfit, lining, gold detailing, face, hair and rig.
- Interpolated boot cross sections for smoother ankle/vamp contours; retained soles and heels. Matched lace positions and skin weights to the new boot surface.
- Recomputed affected garment normals and softened the burgundy toon shading.
- Shipped asset: `assets/models/companion_alt.vrm` (17,603,236 bytes).

## Motion

- Rebuilt Crimson heart, bow, stretch, fold-arms, turn-away, look-back and ignore gestures using measured rig geometry and offline two-bone IK.
- Authored a new 7.6-second pushup with crouch/kneel setup, two presses and standing recovery. Wrist positions remain planted through the exercise cycle; palms use the actual imported finger plane.
- Added smooth framing for floor actions and overhead reach to keep the avatar in view.
- Preserved both existing dance assets and Seraphina's model/animation assets. No 2D artwork was changed.
- Shipped Crimson voice library: 15 clips, 337,916 bytes.

## Playback fixes

- Complete authored clips before timing out; cap full-clip repetitions to the 12-second playback budget.
- Automatic activities yield while a requested body action plays. Stop an existing stroll and garden/dance props before a new body action.
- Face-only expression IDs no longer request a nonexistent body clip.
- Removed asynchronous request replay after asset loading; cancelling cannot revive a queued request. Deduplicated voice-library loading and guarded disposed players.
- Clear mouth state when the voice session ends; retain speech during body-action completion.
- Respect the animation-disabled setting during authored selection and request handling.

## Validation

Passing: test:motion, test:dance, test:behavior, test:voice, tests/voice-actions.cjs and tests/targeted-regression-checks.cjs. JavaScript syntax checks and changed-runtime whitespace checks pass. Existing unrelated whitespace errors remain in the previously edited dance-conditioning script.

New tests assert the actual Crimson pushup clip is selected, mouth movement remains active, planted-wrist drift stays below 1 mm, wrist height remains near the support plane, joint rates stay below 22 rad/s, full recovery is budgeted, requested heart hands meet, disabled animation prevents playback, and cancelled loading does not resurrect an action. Automatic wandering is also tested to yield to an active voice action. The isolated wink test now disables random blinking during its assertion.

Measured peak joint speed for the new pushup is approximately 10.5 rad/s, compared with approximately 88.1 rad/s in the previous concatenated clip. This is a kinematic/contact check, not a physical cloth simulation.

Live renderer previews checked front/three-quarter appearance, walking from another angle, heart gesture, overhead stretch and pushup side view. See `front.jpg`, `stretch.jpg`, `pushup.jpg`.

No reserved underscore-prefixed directories remain inside the extension. Python was run with `-B` to prevent recreating the extension-load problem.

## Rebuild / recovery

Pre-pass model and voice-library backups are preserved outside the extension at `C:\extensions\anime-wifu-dev-data\crimson-stage2-20261117`.

From the project root:

```powershell
python -B pipeline/finish_crimson_stage2.py --source 'C:\extensions\anime-wifu-dev-data\crimson-stage2-20261117\companion_alt.vrm' --output assets/models/companion_alt.vrm
python -B pipeline/finish_crimson_motion.py
```

The model script requires its original pre-pass source to avoid applying the tailoring twice. It does not reset the working tree. The motion script replaces Crimson's voice library only.

## Remaining work

The live Gemini websocket still needs its structured action-call integration; this pass prepares and verifies rendered motion, and does not claim spoken commands are connected. The broader findings in `../voice-action-references/v1/REVIEW_AND_FIX_PROMPT.md` remain applicable except for issues repaired here. The 2D action catalog and Seraphina-specific voice animation defects were outside this Crimson pass. Twerk remains unavailable. No backend configuration, deployment, payment changes, commit or push was performed.

Clothing still uses skinned geometry and existing spring bones, not full cloth collision simulation. These previews and tests do not certify every garment angle or every possible interruption. This is an incremental refinement, not a claim of completed studio-grade character production.
