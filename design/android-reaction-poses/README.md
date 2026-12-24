# Android expression animation sources

Nine transparent sprite sheets generated from the shipped character artwork and the approved action references. Each contains 9 poses in the same order: listen, laugh/scoff, shy/flustered, surprised, confused, upset, thinking, greeting, and the character's signature gesture. The `prep`, `entry`, and `peak` sheets are separate phases. The exact original idle sprite provides the beginning and ending poses.

Use `python mobile/scripts/pack-reaction-poses.py` from the repository root to rebuild the registered atlases in `mobile/assets/reactions`. The packer removes detached alpha spill, aligns every phase to the feet of the shipped idle drawing, registers small mouth regions, and encodes three WebP files. The Demon Queen has a wider canvas so the fully spread wings and staff remain visible. These PNGs are source art; only the compact atlases and their JSON metadata are shipped in the Android app.

`mobile/public/reaction-poses.js` plays the phases with individual timings and personality-specific pulse speeds. The activity menu provides a direct preview of all nine actions. The voice handler chooses a matching animation from the same player and sends the same reactions to the floating character when present. No video clips are involved.

Run `npm test` inside `mobile` for the asset, timeline, and voice routing checks. The installed debug APK can be checked on a connected Android phone using `node scripts/device-reactions-check.mjs`. Its canvas captures, phone screenshots, and per-action report are saved under `mobile/qa/reactions/device`.
