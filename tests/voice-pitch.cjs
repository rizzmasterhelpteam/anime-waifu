const assert = require("node:assert/strict");
const source = require("node:fs").readFileSync(require.resolve("../popup/voice.js"),"utf8");
const perform = require("node:vm").runInNewContext("("+source.slice(source.indexOf("function performPCM("),source.indexOf("function play(s, data")).trim()+")");
for (const pitch of [.98,1,1.07,1.10]) for(const speed of [.85,1,1.18]) {
  const track={owner:{character:"demon_queen"},beat:{start:0,intensity:40,aggression:0,volume:2,pitch}};
  let last=0, cycles=0;
  for(let packet=0;packet<100;packet++){
    const input=Float32Array.from({length:960},(_,i)=>Math.sin((packet*960+i)*Math.PI*2*200/24000));
    const out=perform(track,input,24000,speed,packet*.04/speed);
    assert.equal(out.length,input.length);
    for(const sample of out){
      assert.ok(Math.abs(sample)<.981);
      if(packet>=50 && last<=0 && sample>0) cycles++;
      last=sample;
    }
  }
  const hz=cycles*speed/2;
  console.log(pitch,speed,hz);
  assert.ok(Math.abs(hz-200*pitch)<5);
}

const run = (intensity, aggression) => {
  const track={owner:{character:"demon_queen"},beat:{intensity,aggression,volume:1,pitch:1.07}};
  const x=Float32Array.from({length:24000},(_,i)=>.12*Math.sin(i*Math.PI/6));
  const out=perform(track,x,24000,1,0);
  assert.ok(out.every(x=>Number.isFinite(x)&&Math.abs(x)<=.981));
  return Math.sqrt(out.reduce((a,b)=>a+b*b,0)/out.length);
};
assert.ok(run(100,100)>1.4*run(45,0),"anger should audibly increase presence");
