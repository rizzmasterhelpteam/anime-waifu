import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const mobile = fileURLToPath(new URL("../", import.meta.url));
const repo = path.resolve(mobile, "..");
const output = path.join(mobile, "public");
const compact = path.join(mobile, "assets/compact");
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
  if (file === "shared/defaults.js" || file === "content/animator.js") {
    const script = await readFile(path.join(repo, file), "utf8");
    await writeFile(target, script.replaceAll(".png", ".webp"));
  } else {
    await cp(path.join(repo, file), target);
  }
}
await mkdir(path.join(output, "assets"), { recursive: true });
for (const dir of ["sprites", "animations", "reaction-motion"]) {
  await rm(path.join(output, "assets", dir), { recursive: true, force: true });
}
await cp(path.join(compact, "sprites"), path.join(output, "assets/sprites"), { recursive: true });
await cp(path.join(compact, "worlds"), path.join(output, "worlds"), { recursive: true });
await cp(path.join(repo, "assets/icons"), path.join(output, "assets/icons"), {
  recursive: true,
});
for (const dir of ["reactions", "touch-poses"]) {
  const target = path.join(output, "assets", dir);
  await cp(path.join(mobile, "assets", dir), target, {
    recursive: true,
    filter: source => !source.endsWith(".webp"),
  });
  await cp(path.join(compact, dir), target, { recursive: true });
}
// A tap needs the entire strip for forward and reverse playback. On Android
// a cold H.264 decoder can take longer to open than the press itself. Decode
// the authored WebP directly and keep video streaming for the longer dances.
await cp(path.join(mobile, "assets/reaction-motion"), path.join(output, "assets/reaction-motion"), {
  recursive: true,
  filter: source => !path.extname(source) || /\.(webp|json)$/.test(source),
});
await cp(path.join(mobile, "assets/paywall"), path.join(output, "assets/paywall"), { recursive: true });
const animationRoot = path.join(mobile, "assets/animations");
const readVariants = async character => {
  const file = path.join(animationRoot, character, "variants.json");
  const data = JSON.parse(await readFile(file, "utf8").catch(() => "[]"));
  return Array.isArray(data) ? data : Array.isArray(data?.variants) ? data.variants : [];
};
const seraphinaVariants = await readVariants("seraphina");
const crimsonVariants = await readVariants("gothic_red");
const animationTargets = [
  "seraphina",
  "gothic_red",
  ...seraphinaVariants.map(id => "seraphina/" + id),
  ...crimsonVariants.map(id => "gothic_red/" + id),
];
for (const character of animationTargets) {
  const dir = path.join(output, "assets/animations", character);
  await mkdir(dir, { recursive: true });
  const source = path.join(mobile, "assets/animations", character);
  const manifest = JSON.parse(
    await readFile(path.join(source, "dance.json"), "utf8"),
  );
  const encoded = path.join(compact, "animations", character);
  const hash = createHash("sha256");
  for (const page of manifest.pages) hash.update(await readFile(path.join(mobile, page)));
  const expected = await readFile(path.join(encoded, "source.sha256"), "utf8");
  if (hash.digest("hex") !== expected.trim()) {
    throw Error(`Rebuild the ${character} dance with scripts/pack-compact.py`);
  }
  await cp(path.join(encoded, "dance.bin"), path.join(dir, "dance.bin"));
  manifest.video = `assets/animations/${character}/dance.bin`;
  await writeFile(dir + "/dance.json", JSON.stringify(manifest));
}
for (const character of ["seraphina", "gothic_red"]) {
  const variantsFile = path.join(animationRoot, character, "variants.json");
  await cp(variantsFile, path.join(output, "assets/animations", character, "variants.json")).catch(() => {});
}
console.log("Shared 2D characters, animations and voice engine synchronized.");
