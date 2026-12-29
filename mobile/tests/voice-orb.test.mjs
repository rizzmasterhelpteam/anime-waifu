import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

function indicator() {
  const orb = {dataset:{state:"off"}, style:{setProperty(name,value){ this[name]=value; }}};
  const timers = new Set();
  const window = {};
  vm.runInNewContext(readFileSync(new URL("../public/voice-orb.js",import.meta.url),"utf8"), {
    window, document:{getElementById:()=>orb},
    setTimeout(fn){ timers.add(fn); return fn; },
    clearTimeout(fn){ timers.delete(fn); }
  });
  return {signal:window.floatingSignal, state:()=>orb.dataset.state, pulse:()=>Number(orb.style["--pulse"]),
    expire(){ for(const fn of [...timers]) fn(); }};
}

test("late audio cannot override disconnect, errors or connection attempts",()=>{
  for (const status of ["starting","reconnecting","off","failed"]) {
    const {signal,state,expire}=indicator();
    signal("on"); signal("speaking",.8); signal(status);
    signal("listening"); signal("thinking"); signal("speaking",.6);
    expire();
    assert.equal(state(),status);
  }
});

test("turn events update the orb and settle back to connected",()=>{
  const {signal,state,pulse,expire}=indicator();
  signal("on"); signal("listening",.2);
  assert.equal(state(),"listening");
  const low=pulse();
  signal("listening",.9);
  assert.ok(pulse()>low);
  signal("thinking");
  assert.equal(state(),"thinking");
  signal("speaking",.7); signal("thinking");
  assert.equal(state(),"speaking");
  expire();
  assert.equal(state(),"on");
});
