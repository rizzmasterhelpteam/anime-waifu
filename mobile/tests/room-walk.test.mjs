import test from "node:test";
import assert from "node:assert/strict";
import { roomWalk } from "../src/roomWalk.mjs";

test("walks from the center and dragged edges stay inside the room and return exactly", () => {
  for(const bound of [5, 32, 67, 110]) {
    for (const origin of [-bound, -bound + 1, 0, bound - 1, bound]) {
      const walk = roomWalk(origin, -bound, bound, 71, 6.5);
      assert.equal(walk(0).x, origin);
      let previous=origin;
      for (let frame = 1; frame <= 390; frame++) {
        const {x,speed} = walk(frame/390);
        assert.ok(x >= -bound && x <= bound && Number.isFinite(speed));
        assert.ok(Math.abs(x-previous)<1.2, "no teleport");
        assert.notEqual(x,previous,"no stalled steps");
        previous=x;
      }
      assert.deepEqual(walk(1),{x:origin,speed:0});
    }
  }
});
test("walks do not run in a room without travel space", () => {
  assert.equal(roomWalk(0,0,0,71,6.5), null);
});
