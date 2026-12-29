import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const ids = ["d115bbc7", "9035a471", "1cedf6d2", "af255d7f"];
const source = await readFile(new URL("../../shared/dance-player.js", import.meta.url), "utf8");

const crimsonBase = "76c716b8";
const crimsonVariants = ["a64b8322", "8901eac9", "995ea51f"];
const crimsonAll = [crimsonBase, ...crimsonVariants];

function setup(fail = false, { crimsonFail = false } = {}) {
  const draws = [];
  const context = { canvas: { width: 640, height: 840 }, save() {}, restore() {}, drawImage(...args) { draws.push(args[0]); } };
  const scope = vm.createContext({
    AbortSignal,
    Blob,
    chrome: { runtime: { getURL: path => path } },
    document: { createElement: () => ({ getContext: () => context }) },
    createImageBitmap: async () => ({ close() {} }),
    fetch: async path => {
      if (path.endsWith("seraphina/variants.json")) return { ok: true, json: async () => ids };
      if (path.endsWith("gothic_red/variants.json")) {
        if (crimsonFail) return { ok: false };
        return { ok: true, json: async () => ({ base: crimsonBase, variants: crimsonVariants }) };
      }
      const parts = path.split("/");
      const id = parts.at(-2);
      const isCrimsonBase = id === "gothic_red";
      const isCrimsonVariant = crimsonVariants.includes(id);
      const variant = ids.includes(id) || isCrimsonVariant;
      const wide = id === ids[2] || id === ids[3];
      const directory = parts.slice(0, -1).join("/");
      if ((fail && ids.includes(id)) || (crimsonFail && isCrimsonVariant)) return { ok: false };
      return {
        ok: true,
        json: async () => ({
          id,
          registeredToIdle: variant || isCrimsonBase,
          exactIdleEndpoints: isCrimsonBase ? false : variant,
          width: wide ? 720 : 640,
          height: 840,
          fps: 24,
          frameCount: 240,
          duration: 10,
          columns: wide ? 2 : 3,
          framesPerPage: wide ? 4 : 6,
          pages: Array.from({ length: wide ? 60 : 40 }, (_, i) => directory + "/dance-" + i + ".webp"),
        }),
        arrayBuffer: async () => new ArrayBuffer(1),
      };
    },
  });
  vm.runInContext(source, scope);
  return { Dance: scope.WAIFU_DANCE.SpriteDance, context, draws };
}

test("shuffles two rounds across room changes and leaves a canceled clip in the round", async () => {
  const { Dance, context } = setup();
  let player = new Dance();
  await player.prepare("seraphina", true);
  const canceled = player.variant;
  player.release();
  const order = [];
  for (let i = 0; i < 8; i++) {
    player = new Dance();
    await player.prepare("seraphina", true);
    order.push(player.variant);
    const window = { start: 0, until: 10000 };
    const draw = now => player.draw(context, window, now, 0, 0, 640, 840, null, true, {});
    draw(0);
    draw(9960);
    await Promise.all([...player.pending.values()]);
    assert(draw(9980), "Final frame was presented");
    assert.equal(player.celIndex, 239);
    player.release();
  }
  assert.equal(order[0], canceled);
  assert.deepEqual(order.slice(0, 4).sort(), ids.slice().sort());
  assert.deepEqual(order.slice(4).sort(), ids.slice().sort());
  assert.notEqual(order[3], order[4]);
});

test("reuses the original clip when the four variants are unavailable", async () => {
  const { Dance } = setup(true, { crimsonFail: true });
  const player = new Dance();
  assert.equal(await player.prepare("seraphina", true), 10);
  assert.equal(player.meta.id, "seraphina");
  await player.prepare("gothic_red", true);
  assert.equal(player.meta.id, "gothic_red");
});


test("explicit dance changes advance even before the last frame", async () => {
  const { Dance } = setup();
  const player = new Dance();
  const order = [];
  for (let i = 0; i < 5; i++) {
    await player.prepare("seraphina", true);
    order.push(player.variant);
    player.advanceVariant();
    player.release();
  }
  assert.deepEqual(order.slice(0, 4).sort(), ids.slice().sort());
  assert.notEqual(order[3], order[4]);
});

test("Riha keeps Dance enabled to harshly refuse with her sprite-motion clip while keeping staff controls intact", async () => {
  const { Dance } = setup();
  const dancePlayer = new Dance();
  await assert.rejects(() => dancePlayer.prepare("demon_queen", true), /Riha refuses to dance/);

  const animatorSrc = await readFile(new URL("../../content/animator.js", import.meta.url), "utf8");
  const worldSrc = await readFile(new URL("../src/World.jsx", import.meta.url), "utf8");
  const reactionMeta = JSON.parse(await readFile(new URL("../assets/compact/reaction-motion/demon_queen/reaction.json", import.meta.url), "utf8"));
  assert.ok(reactionMeta.clips.refuse_dance, "compact refuse_dance clip is registered");
  assert.equal(reactionMeta.clips.refuse_dance.count, 13);
  assert.equal(reactionMeta.clips.refuse_dance.video, true);
  assert.doesNotMatch(animatorSrc, /dance_\$\{beat\[/);
  assert.match(worldSrc, /playReaction\(clip, \{ \.\.\.options, duration: 2\.4/);
  assert.match(worldSrc, /A queen does not dance for mortals/);
  assert.doesNotMatch(worldSrc, /disabled=\{unavailable\}/);

  const animScope = vm.createContext({
    performance: { now: () => 100 },
    WAIFU_SHARED: { SPRITE_POSES: {} },
    WAIFU_DANCE: { SpriteDance: Dance },
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ clearRect() {}, save() {}, restore() {}, drawImage() {} }) }) },
  });
  vm.runInContext(animatorSrc, animScope);
  const canvas = { width: 460, height: 600, style: {}, getContext: () => ({ clearRect() {}, save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, drawImage() {} }) };
  const actor = new animScope.WaifuMeshAnimator(canvas, { modelKey: "demon_queen", height: 400, aspect: 1.15, microMotion: true, stableMotion: true });
  await assert.rejects(() => actor.prepareDance(), /Riha refuses to dance/);
  actor.behavior = { id: "dance", start: 100, until: 8100 };
  assert.equal(actor.resolveActiveFrame(500).key, "idle");
  actor.behavior = { id: "staffStamp", start: 100, until: 1750 };
  assert.equal(actor.resolveActiveFrame(600).key, "staffStamp_1");
});

test("Crimson shuffles all four dances independently from Seraphina without duplicating 76c716b8", async () => {
  const { Dance, context, draws } = setup();
  const idleToken = { tag: "idle" };
  const order = [];
  for (let i = 0; i < 8; i++) {
    const player = new Dance();
    await player.prepare("gothic_red", true);
    order.push(player.shuffleId);
    if (i === 0) {
      // Switching to Seraphina mid-round keeps Crimson's shuffle deck untouched.
      const seraphina = new Dance();
      await seraphina.prepare("seraphina", true);
      seraphina.advanceVariant();
      seraphina.release();
    }
    draws.length = 0;
    const window = { start: 0, until: 10000 };
    player.draw(context, window, 0, 0, 0, 640, 840, null, true, idleToken);
    if (player.shuffleId === crimsonBase) {
      assert.equal(player.meta.id, "gothic_red");
      assert.equal(player.variant, "");
      assert.ok(!draws.includes(idleToken), "76c716b8 must not hard-swap F0 to idle");
    } else {
      assert.ok(draws.includes(idleToken), "exactIdleEndpoints variants paint exact idle on F0");
    }
    player.advanceVariant();
    player.release();
  }
  assert.deepEqual(order.slice(0, 4).sort(), crimsonAll.slice().sort());
  assert.deepEqual(order.slice(4).sort(), crimsonAll.slice().sort());
  assert.notEqual(order[3], order[4]);
});
