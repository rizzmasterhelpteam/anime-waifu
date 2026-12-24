import { cp, mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const mobile = fileURLToPath(new URL("../", import.meta.url));
const repo = path.resolve(mobile, "..");
const output = path.join(mobile, "public");
for (const file of [
  "shared/defaults.js",
  "shared/cloud-config.js",
  "shared/voice-action-catalog.js",
  "shared/dance-player.js",
  "content/animator.js",
  "popup/voice.js",
  "popup/voice-audio.js",
  "popup/voice-capture.js",
]) {
  const target = path.join(output, "runtime", file);
  await mkdir(path.dirname(target), { recursive: true });
  await cp(path.join(repo, file), target);
}
await mkdir(path.join(output, "assets"), { recursive: true });
await cp(
  path.join(repo, "assets/sprites"),
  path.join(output, "assets/sprites"),
  { recursive: true },
);
await cp(path.join(repo, "assets/icons"), path.join(output, "assets/icons"), {
  recursive: true,
});
await cp(path.join(mobile, "assets/reactions"), path.join(output, "assets/reactions"), {
  recursive: true,
});
await cp(path.join(mobile, "assets/touch-poses"), path.join(output, "assets/touch-poses"), {
  recursive: true,
});
await cp(path.join(mobile, "assets/reaction-motion"), path.join(output, "assets/reaction-motion"), {recursive:true});
await cp(path.join(mobile, "assets/paywall"), path.join(output, "assets/paywall"), { recursive: true });
const animationRoot = path.join(mobile, "assets/animations");
const seraphinaVariants = JSON.parse(await readFile(path.join(animationRoot, "seraphina/variants.json"), "utf8"));
for (const character of ["seraphina", "gothic_red", ...seraphinaVariants.map(id => "seraphina/" + id)]) {
  const dir = path.join(output, "assets/animations", character);
  await mkdir(dir, { recursive: true });
  const source = path.join(mobile, "assets/animations", character);
  const manifest = JSON.parse(
    await readFile(path.join(source, "dance.json"), "utf8"),
  );
  await cp(path.join(source, "dance.json"), path.join(dir, "dance.json"));
  for (const page of manifest.pages)
    await cp(path.join(mobile, page), path.join(output, page));
}
await cp(path.join(animationRoot, "seraphina/variants.json"), path.join(output, "assets/animations/seraphina/variants.json"));
console.log("Shared 2D characters, animations and voice engine synchronized.");
