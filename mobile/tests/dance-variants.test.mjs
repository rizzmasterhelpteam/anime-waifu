import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const ids = ["d115bbc7", "9035a471", "1cedf6d2", "af255d7f"];
const source = await readFile(new URL("../../shared/dance-player.js", import.meta.url), "utf8");

function setup(fail = false) {
  const context = { canvas: { width: 640, height: 840 }, save() {}, restore() {}, drawImage() {} };
  const scope = vm.createContext({
    AbortSignal,
    Blob,
    chrome: { runtime: { getURL: path => path } },
    document: { createElement: () => ({ getContext: () => context }) },
    createImageBitmap: async () => ({ close() {} }),
    fetch: async path => {
      if (path.endsWith("variants.json")) return { ok: true, json: async () => ids };
      const parts = path.split("/");
      const id = parts.at(-2);
      const variant = ids.includes(id);
      const wide = id === ids[2] || id === ids[3];
      const directory = parts.slice(0, -1).join("/");
      if (fail && variant) return { ok: false };
      return {
        ok: true,
        json: async () => ({
          id, registeredToIdle: variant, width: wide ? 720 : 640, height: 840, fps: 24,
          frameCount: 240, duration: 10, columns: wide ? 2 : 3, framesPerPage: wide ? 4 : 6,
          pages: Array.from({ length: wide ? 60 : 40 }, (_, i) => directory + "/dance-" + i + ".webp"),
        }),
        arrayBuffer: async () => new ArrayBuffer(1),
      };
    },
  });
  vm.runInContext(source, scope);
  return { Dance: scope.WAIFU_DANCE.SpriteDance, context };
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
  const { Dance } = setup(true);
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
