# Voice action reference pack v1

This pack contains six AI-generated visual direction sheets: emotions, standing gestures and movement keyframes for Seraphina and Crimson. Images were generated with the built-in image generation tool using existing project character renders as identity/costume references. Exact generation prompts and source paths are recorded in `generation-prompts.json`.

These images guide animation authoring. They are not executable animation assets, measured motion capture, normalized sprite atlases, or a guarantee of anatomically accurate in-between movement. Keep the runtime's current character identities/proportions and validate every authored action on the actual clothed models.

Read `ANTIGRAVITY_PROMPT.md` for the implementation request and `action-catalog.json` for IDs and trigger policies. No application runtime was changed while creating this pack.

## Sheets

- `seraphina-emotions.png`: 16 conversational facial acting references.
- `seraphina-gestures.png`: 12 standing gesture key poses.
- `seraphina-movement-sequences.png`: six key poses each for jump, push-up, bow and stretch.
- `crimson-emotions.png`: 16 facial references with Crimson's more animated personality.
- `crimson-gestures.png`: 12 standing gesture key poses.
- `crimson-movement-sequences.png`: the same four movement categories fitted to Crimson's identity/outfit.

The requested twerk storyboard was rejected by the built-in image generation service. It is not included in the images. The action remains a text-only, explicit-request-only item in the implementation brief and catalog, pending a suitable separately authored motion reference.

Push-up sheets show a cycle already on the floor. Safe entry and recovery need separate authored transitions. Physical movements are explicit-request-only voice actions; they must not be scheduled automatically in Playful.
