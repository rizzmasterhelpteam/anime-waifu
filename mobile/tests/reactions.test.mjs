import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../public/reaction-poses.js", import.meta.url), "utf8");
const catalog = readFileSync(new URL("../../shared/voice-action-catalog.js", import.meta.url), "utf8");
const scope = vm.createContext({ performance: { now: () => 0 }, fetch: () => {} });
vm.runInContext(source, scope); vm.runInContext(catalog, scope);
const { ids, cuePose, ReactionPlayer } = scope.WAIFU_REACTIONS;
const characters = ["seraphina", "gothic_red", "demon_queen"];
function player(character) {
  const meta = JSON.parse(readFileSync(new URL(`../assets/reactions/${character}.json`, import.meta.url), "utf8"));
  const actor = new ReactionPlayer(character, x => x);
  actor.meta = meta; actor.bitmap = { close() {} };
  return actor;
}

test("each character has 27 registered authored sprite cells and all nine actions", () => {
  for (const character of characters) {
    const {meta} = player(character);
    assert.equal(meta.frames.length, 27);
    assert.equal(meta.character, character);
    assert(meta.width * 3 <= 4096 && meta.height * 9 <= 4096);
    assert(statSync(new URL(`../assets/reactions/${character}.webp`, import.meta.url)).size > 100000);
    for (const [j, phase] of ["prep","entry","peak"].entries()) {
      for (const [i,id] of ids.entries()) {
        const cell=meta.frames[j*9+i]; assert.equal(cell.id,id); assert.equal(cell.phase,phase);
        assert.equal(cell.x,i%3*meta.width); assert.equal(cell.y,(j*3+Math.floor(i/3))*meta.height);
        if (cell.mouth) { const [x,y,w,h]=cell.mouth; assert(x>=0 && x+w<=meta.width && y>=0 && y+h<=meta.height); }
      }
    }
  }
});

test("all 27 actions progress from idle through preparation and main pose to idle", () => {
  for (const character of characters) for (const id of ids) {
    const p=player(character); assert.equal(p.play(id,{duration:3},100),true);
    assert.equal(p.resolve(100),null);
    const phases=[];let lastRoll=0,lastLift=0;
    for(let t=117;t<3100;t+=1000/60){
      const f=p.resolve(t);
      if(f){assert.equal(f.frame.id,id);if(phases.at(-1)!==f.frame.phase)phases.push(f.frame.phase);}
      assert(Math.abs((f?.roll||0)-lastRoll)<.016,`${character}/${id}: abrupt rotation`);
      assert(Math.abs((f?.lift||0)-lastLift)<.012,`${character}/${id}: abrupt vertical displacement`);
      lastRoll=f?.roll||0;lastLift=f?.lift||0;
    }
    assert.equal(phases[0],"prep");assert(phases.indexOf("entry")>0);assert(phases.indexOf("peak")>phases.indexOf("entry"));assert.equal(phases.at(-1),"prep");
    assert.equal(p.resolve(3100),null);
  }
});

test("voice listening yields to explicit gestures, interrupts on speech, and is cancellable", () => {
  const p=player("gothic_red"); p.listen(100); p.listen(500);
  assert.equal(p.resolve(700).frame.id,"listen");
  assert.equal(p.resolve(800,{speaking:true}).frame.phase,"peak");
  assert.equal(p.resolve(970,{speaking:true}).frame.phase,"prep");
  assert.equal(p.resolve(1080,{speaking:true}),null);
  p.play("upset",{duration:3},1000); p.listen(1300);
  assert.equal(p.resolve(1700).frame.id,"upset"); p.cancel(); assert.equal(p.resolve(1800),null);
  p.destroy(); assert.equal(p.play("laugh"),false);
});

test("voice expressions choose the matching pose instead of a conflicting gesture", () => {
  for (const character of characters) {
    assert.equal(cuePose(character,{action:"nod",expression:"blush"}),"shy");
    assert.equal(cuePose(character,{action:"nod",expression:"blush",provenance:"explicit"}),"listen");
    assert.equal(cuePose(character,{action:"nod",expression:"smile"}),null);
    for(const expression of ["smile","wink","eye_roll","neutral","proud"])assert.equal(cuePose(character,{expression}),null);
    assert.equal(cuePose(character,{expression:"mad"}),"upset");
    assert.equal(cuePose(character,{action:"wave"}),"greeting");
    assert.equal(cuePose(character,{action:"jump",expression:"surprised"}),null);
  }
  assert.equal(cuePose("demon_queen",{expression:"smirk"}),"laugh");
  assert.equal(cuePose("seraphina",{action:"reassure"}),"signature");
  assert.equal(cuePose("gothic_red",{action:"clap"}),"laugh");
  assert.equal(cuePose("demon_queen",{action:"staff_slam"}),null); // actual staffStamp action, not the upset drawing
  assert.equal(cuePose("seraphina",{action:"staff_slam"}),null);
  const C=scope.WAIFU_VOICE_ACTIONS.VoiceActionController;
  for (const character of characters) {
    const controller=new C(); controller.setVoiceSessionActive(true,character,"2d");
    assert.equal(controller.validate({action:"staff_slam",provenance:"explicit"}).ok,character==="demon_queen");
    assert.equal(controller.validate({action:"staff_slam",provenance:"contextual"}).ok,false);
    assert.equal(controller.validate({action:"reassure"}).ok,character==="seraphina");
    assert.equal(controller.validate({action:"clap"}).ok,character==="gothic_red");
    assert.equal(controller.validate({action:"impatient"}).ok,character!=="seraphina");
  }
});

test("foot taps have planted contacts, no extra lift in recovery, and no raised foot in reduced motion",()=>{
  for(const character of ["gothic_red","demon_queen"]){
    const p=player(character);p.play("signature",{duration:3},100);
    const main=Array.from({length:90},(_,i)=>p.resolve(600+i*20)?.frame.phase);
    assert(main.includes("peak")&&main.includes("prep"),`${character} foot never touched down`);
    assert.equal(p.resolve(2750).frame.phase,"prep");
    assert.equal(p.resolve(2800,{reduced:true}).frame.phase,"prep");
  }
});

test("repeated expressions extend the visible hold instead of restarting preparation",()=>{
  for(const character of characters){
    const p=player(character);p.play("shy",{duration:2},100);
    assert.equal(p.resolve(1000).frame.phase,"peak");
    p.play("shy",{duration:2.5},1000);
    assert.equal(p.active.start,100);assert.equal(p.active.end,3500);
    assert.equal(p.resolve(1017).frame.phase,"peak");
  }
});

test("a changed conversation cue finishes the recovery before displaying a new drawing",()=>{
  const p=player('seraphina');p.play('laugh',{duration:3},100);
  assert.equal(p.resolve(1000).frame.id,'laugh');p.play('thinking',{duration:2},1000);
  assert.equal(p.active.id,'laugh');assert.equal(p.pending.id,'thinking');assert.equal(p.endAt,3300);
  assert.equal(p.resolve(1170).frame.phase,'prep');
  assert.equal(p.resolve(1300),null);assert.equal(p.resolve(1410).frame.id,'thinking');
  p.play('upset',{restart:true},1500);assert.equal(p.active.id,'upset');assert.equal(p.pending,null);
});

test("new spoken gestures work with the older provider tool schema and are character-gated", () => {
  const voice = readFileSync(new URL("../../popup/voice.js", import.meta.url), "utf8")
    .replace(/\}\)\(\);\s*$/, "globalThis.__motionParser={directCue,contextualCue,samePerformedMotion};})();");
  scope.chrome={runtime:{onMessage:{addListener(){}}}};
  scope.window={addEventListener(){}};
  vm.runInContext(voice,scope);
  const {directCue,contextualCue,samePerformedMotion}=scope.__motionParser;
  const cue=(character,transcript)=>directCue({character,transcript,transcriptAt:Date.now()});
  assert.equal(cue("gothic_red","Can you clap your hands for me?").action,"clap");
  assert.equal(cue("demon_queen","Please slam your staff!").action,"staff_slam");
  assert.equal(cue("demon_queen","Riha, please slam your staff!").action,"staff_slam");
  assert.equal(cue("demon_queen","Demon Queen, please slam your staff!").action,"staff_slam");
  assert.equal(cue("demon_queen","Tap your foot").action,"impatient");
  assert.equal(cue("seraphina","Could you comfort me?").action,"reassure");
  assert.equal(cue("seraphina","clap your hands"),null);
  assert.equal(cue("gothic_red","don't clap"),null);
  assert.equal(contextualCue({character:"seraphina",transcript:"I had a rough day",transcriptAt:Date.now()}).action,"reassure");
  assert(samePerformedMotion({action:"clap"},"laugh"));
  assert(samePerformedMotion({action:"staff_slam"},"mad"));
  assert(!samePerformedMotion({action:"staff_slam"},"jump"));
});
