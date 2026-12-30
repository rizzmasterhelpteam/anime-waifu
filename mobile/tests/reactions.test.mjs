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

test("voice cues follow audible speech and a post-pause accent across PCM packets", () => {
  vm.runInContext(readFileSync(new URL("../../popup/voice-audio.js", import.meta.url), "utf8"), scope);
  const { speechTiming } = scope.WAIFU_VOICE_AUDIO;
  const { voiceTiming } = scope.WAIFU_REACTIONS;
  const clock = speechTiming();
  const rate = 24000;
  const samples = new Float32Array(rate);
  samples.fill(.04, rate * .1, rate * .4);
  samples.fill(.1, rate * .6);
  for (let i = 0; i < samples.length; i += 317) {
    clock.add(samples.subarray(i, i + 317), rate, 5 + i / rate);
  }
  assert.equal(clock.target(false, 6, true), 5.1);
  assert.ok(Math.abs(clock.target(true, 6, true) - 5.6) < .001);
  const laugh = voiceTiming("gothic_red", { expression: "laugh", action: "chuckle" });
  assert.equal(laugh.emphasis, true);
  assert.equal(laugh.lead, .5);
  assert.equal(voiceTiming("seraphina", { expression: "smile" }).lead, .175);
  assert.equal(voiceTiming("demon_queen", { expression: "smirk" }).lead, .5);
  const quiet = speechTiming();
  quiet.add(new Float32Array(4800), rate, 1);
  assert.equal(quiet.target(true, 1.2, true), undefined);
  const short = speechTiming();
  short.add(new Float32Array(4800).fill(.05), rate, 2);
  assert.equal(short.target(true, 2.2, true), 2);
  assert.equal(short.target(true, 3, false), 2);
  const streamed = speechTiming();
  streamed.add(samples.subarray(0, rate * .56), rate, 5);
  assert.equal(streamed.target(true, 5.56, false), undefined);
  streamed.add(samples.subarray(rate * .56), rate, 5.56);
  assert.ok(Math.abs(streamed.target(true, 6, true) - 5.6) < .001);
});

test("speech emotion uses the latest phrase and keeps each character's direction", () => {
  const {speechEmotion,speechFace}=scope.WAIFU_REACTIONS;
  for(const [words,expected] of [
    ["Haha! I'm so sorry.","concern"], ["How dare you!","mad"],
    ["Hmm, let me think.","thinking"], ["You're making me blush.","shy"],
    ["まさか！","surprised"],["बहुत बधाई","smile"],["Here's the answer.",null]
  ])assert.equal(speechEmotion(words),expected);
  for(const character of characters){
    assert.equal(speechFace(character,{expression:"laugh"}),character==="demon_queen"?"smirk":"laugh");
    assert.equal(speechFace(character,{expression:"blush",action:"nod"}),"blush");
    assert.equal(speechFace(character,{expression:"neutral"}),"neutral");
    assert.notEqual(speechFace(character,{expression:"wink"}),"wink");
  }
});

test("the jaw follows soft words and releases on pauses without saturating on consonants",()=>{
  const {speechOpening}=scope.WAIFU_VOICE_AUDIO;
  const level=n=>speechOpening(new Float32Array(600).fill(n));
  assert.equal(level(0),0);
  assert.ok(level(.02)>.1 && level(.02)<level(.1) && level(.1)<level(.2));
  assert.ok(speechOpening(Float32Array.from({length:600},(_,i)=>i%2?.1:-.1))<level(.1));
});

test("jaw sampling is independent of packet size and never borrows the next turn",()=>{
  const {playbackOpening}=scope.WAIFU_VOICE_AUDIO;
  const rate=24000,track={};
  const pcm=Float32Array.from({length:4800},(_,i)=>.14*Math.sin(i*.045));
  const part=(a,b)=>({pcm:pcm.subarray(a,b),startAt:a/rate,end:b/rate,rate,track});
  const packets=[part(0,360),part(360,500),part(500,747),part(747,4800)];
  for(const i of [0,193,359,360,499,745]){
    const now=i/rate;
    const result=playbackOpening(packets.filter(f=>f.end>now),now);
    assert.ok(Math.abs(result-playbackOpening([part(0,4800)],now))<.003);
  }
  const quiet={...part(0,360),pcm:new Float32Array(360)};
  assert.equal(playbackOpening([quiet,{...part(360,4800),track:{}}],.01),0);
  assert.equal(playbackOpening([quiet,{...part(360,4800),startAt:.034}],.01),0);
});

test("a single accent settles during a sustained vowel and starts again after a breath",()=>{
  const scene=vm.createContext({WAIFU_SHARED:{SPRITE_POSES:{}}});
  vm.runInContext(readFileSync(new URL("../../content/animator.js",import.meta.url),"utf8"),scene);
  for(const modelKey of characters)for(const fps of [24,30,60]){
    const actor=Object.create(scene.WaifuMeshAnimator.prototype);
    Object.assign(actor,{modelKey,conversationMode:true,reactionPlayer:{},playbackFace:"smile"});
    let max=0,previous=0;
    for(let n=0;n<fps*2;n++){
      const now=n*1000/fps;
      actor.speechMouthOpen=now<1000 || now>=1500 ? .74 : 0;
      actor.updateDelivery(now,1/fps);
      const d=actor.delivery;
      assert.ok(Math.abs(d.roll-previous)<.011);
      if(now<1500)assert.equal(d.accent,0);
      if(now>=1500)assert.ok(d.accent>=1500);
      if(now>=900 && now<1500)assert.ok(Math.abs(d.roll)<.001);
      max=Math.max(max,Math.abs(d.roll));previous=d.roll;
    }
    assert.ok(max>.008 && max<.03);
    actor.reducedMotion={matches:true};
    actor.updateDelivery(2000,1/fps);
    assert.equal(actor.delivery,null);
  }
});

test("a phrase change releases contextual reactions and preserves requested ones",()=>{
  for(const character of characters)for(const provenance of ["contextual","explicit"]){
    const p=player(character);
    p.play("shy",{speechLeadMs:200,duration:3,provenance},0);
    p.releaseSpeechPose(1200);
    assert.equal(!!p.resolve(1550),provenance==="explicit");
  }
});

test("mouth registration covers both transition cels and the moving staff sequence",()=>{
  const {paintedOpen}=scope.WAIFU_REACTIONS;
  const open=(character,id,motionIndex)=>paintedOpen(character,{frame:{id},motionIndex});
  assert.equal(open("seraphina","greeting",5),false);
  assert.equal(open("seraphina","greeting",6),true);
  assert.equal(open("gothic_red","shy",8),true);
  assert.equal(open("gothic_red","shy",12),false);
  assert.equal(open("demon_queen","double_tap",12),true);
  const p=player("demon_queen");
  const meta=JSON.parse(readFileSync(new URL("../assets/compact/reaction-motion/demon_queen/reaction.json",import.meta.url)));
  p.motionMeta=meta;p.motionCache.set("staff_slam",{...meta.clips.staff_slam,image:{}});
  p.play("staff_slam",{duration:3},0);
  for(let i=0;i<17;i++){
    const f=p.motionFrame(p.active,200,i,{reduced:true});
    const [x,y,w,h]=f.frame.mouth;
    assert.ok(x>=0 && y>=0 && x+w<=f.w && y+h<=f.h);
    assert.equal(paintedOpen("demon_queen",f),i>=2 && i<=5);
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

test("the first syllable keeps the listening exit smooth and the staff starts before the speech beat", () => {
  const p=player("demon_queen");
  p.motionMeta={clips:{listen:{},staff_slam:{}}};
  const clip={count:13,columns:4,mouths:Array(13).fill(null),image:{}};
  p.motionCache.set("listen",clip);
  p.motionCache.set("staff_slam",{...clip,forward:true,count:17});
  p.listen(0);
  for(let t=0;t<=650;t+=32) p.resolve(t);
  p.play("staff_slam",{speechLeadMs:250},700);
  let previous=12, started=false;
  for(let t=716;t<=950;t+=16){
    const frame=p.resolve(t,{speaking:true});
    if(frame.frame.id==="staff_slam"){started=true;break;}
    assert.equal(frame.frame.id,"listen");
    assert.ok(previous-frame.motionIndex<=2 && frame.motionIndex<=previous);
    previous=frame.motionIndex;
  }
  assert.ok(previous<=2 && started);
});

function withClips(character){
  const p=player(character);
  p.motionMeta=JSON.parse(readFileSync(new URL(`../assets/compact/reaction-motion/${character}/reaction.json`,import.meta.url)));
  for(const [id,clip] of Object.entries(p.motionMeta.clips))p.motionCache.set(id,{...clip,image:{close(){}}});
  return p;
}

test("brief microphone sounds stay subtle and a prepared reply releases sustained listening",()=>{
  let now=0;
  const scene=vm.createContext({performance:{now:()=>now},WAIFU_SHARED:{SPRITE_POSES:{}}});
  vm.runInContext(readFileSync(new URL("../../content/animator.js",import.meta.url),"utf8"),scene);
  for(const modelKey of characters){
    const actor=Object.create(scene.WaifuMeshAnimator.prototype),p=withClips(modelKey);
    Object.assign(actor,{modelKey,conversationMode:true,reactionPlayer:p,walkAmount:0});
    now=0;actor.showVoiceListening();
    assert.ok(actor.voiceListenUntil>now && !p.active);
    now=375;actor.showVoiceListening();
    assert.ok(p.active.listening);
    for(;now<1000;now+=16.7)p.resolve(now);
    actor.prepareSpeech("laugh");
    assert.ok(p.active.returning && !p.active.listening);
    assert.equal(actor.voiceListenUntil,0);
    for(;now<1350;now+=16.7)p.resolve(now);
    assert.equal(p.active,null);
  }
});

test("contextual gestures finish with a short line, explicit gestures keep their own timing",()=>{
  for(const c of characters)for(const provenance of ["contextual","explicit"]){
    const p=withClips(c);
    p.play("laugh",{speechLeadMs:220,duration:3.5,provenance},0);
    for(let t=0;t<650;t+=16.7)p.resolve(t);
    p.finishPhrase(650);
    for(let t=650;t<1600;t+=16.7)p.resolve(t);
    assert.equal(!!p.active,provenance==="explicit");
  }
});

test("voice playback accepts rounded display timestamps without losing alternating frames",()=>{
  let frame;
  const scene=vm.createContext({WAIFU_SHARED:{SPRITE_POSES:{}},requestAnimationFrame:fn=>{frame=fn;return 1;}});
  vm.runInContext(readFileSync(new URL("../../content/animator.js",import.meta.url),"utf8"),scene);
  const actor=Object.create(scene.WaifuMeshAnimator.prototype),seen=[];
  Object.assign(actor,{rafId:null,conversationMode:true,speechMouthOpen:.5,lastFrameTime:0,
    renderFrame(now){this.lastFrameTime=now;seen.push(now);}});
  actor.start();
  for(let i=1;i<=120;i++)frame(Math.floor(i*1000/120));
  assert.equal(seen.length,60);
  assert.equal(seen.at(-1),1000);
});

test("spoken transitions smooth lateral head travel and preserve the grounded endpoints",()=>{
  for(const c of characters)for(const fps of [24,30,60]){
    const p=withClips(c);
    let rawDistance=0,filteredDistance=0;
    for(const id of p.motionCache.keys()){
      p.play(id,{speechLeadMs:230,duration:2.5,provenance:"contextual",restart:true},0);
      let last,rawMax=0,filteredMax=0;
      for(let i=0;i<fps*3;i++){
        const f=p.resolve(i*1000/fps);
        if(!f)break;
        const [x,y,w,h]=f.frame.mouth;
        const raw=x+w/2;
        const filtered=raw+Math.sin(f.roll)*(f.h-y-h/2);
        assert.ok(Number.isFinite(filtered));
        if(!i)assert.equal(f.roll,0);
        if(last){
          rawMax=Math.max(rawMax,Math.abs(raw-last.raw));
          filteredMax=Math.max(filteredMax,Math.abs(filtered-last.filtered));
        }
        last={raw,filtered};
      }
      assert.ok(Math.abs(last.raw-last.filtered)<.01);
      assert.equal(p.active,null);
      rawDistance+=rawMax;filteredDistance+=filteredMax;
    }
    assert.ok(filteredDistance<rawDistance,c+" "+fps+" fps");
  }
});

test("all spoken strips yield smoothly, including late cues and back-to-back replies",()=>{
  for(const character of characters)for(const fps of [24,30,60]){
    const p=withClips(character);
    for(const id of p.motionCache.keys()){
      p.cancel();
      p.play("listen",{},0);
      const dt=1000/fps;
      for(let i=0;i<=fps;i++)p.resolve(i*dt);
      p.play(id,{speechLeadMs:0,provenance:"explicit"},1000);
      let prev=12,entered=false,peak=false;
      // Include the listening exit, the longest 3.2 s pose and its terminal drawing.
      for(let t=1000+dt;t<4700;t+=dt){
        const f=p.resolve(t,{speaking:true});
        if(!f)break;
        assert.ok(Math.abs(f.motionIndex-prev)<=2,`${character}/${id} skipped cels at ${fps}fps`);
        prev=f.motionIndex;
        if(f.frame.id===id)entered=true;
        else assert.ok(!entered);
        if(entered&&prev===12)peak=true;
      }
      assert.ok(peak && !p.active,`${character}/${id} did not finish at ${fps} fps`);
    }
  }
});

test("a late cue reaches the resting cel before the new drawing and slow holds stay bounded",()=>{
  for(const character of characters){
    const p=withClips(character);
    p.play("shy",{duration:2.5},0);
    for(let t=0;t<=4100 && p.active;t+=100)p.resolve(t);
    assert.equal(p.active,null);
    p.play("thinking",{speechLeadMs:250},5000);
    for(let t=5000;t<=6000;t+=20)p.resolve(t);
    p.active.end=6010;
    p.play("laugh",{speechLeadMs:250},6000);
    let last=12,started=false;
    for(let t=6016;t<=6700;t+=16){
      const frame=p.resolve(t);
      if(frame.frame.id==="laugh"){started=true;break;}
      last=frame.motionIndex;
    }
    assert.equal(last,0);
    assert.ok(started);
  }
});

test("interrupting a reply discards pending actions and releases the visible pose",()=>{
  for(const character of characters){
    const p=withClips(character);
    p.play("upset",{speechLeadMs:220},0);
    for(let t=0;t<=600;t+=20)p.resolve(t);
    p.play("shy",{speechLeadMs:250},600);
    p.settle(620);
    assert.equal(p.pending,null);
    for(let t=640;t<1250;t+=20){
      const frame=p.resolve(t);
      if(frame)assert.equal(frame.frame.id,"upset");
    }
    assert.equal(p.active,null);
  }
});

test("resuming the room does not replay gestures from a finished sentence",()=>{
  for(const character of characters){
    const p=withClips(character);
    p.play("shy",{speechLeadMs:200},0);
    for(let t=0;t<=520;t+=20)p.resolve(t);
    p.play("greeting",{speechLeadMs:200},540);
    assert.equal(p.resolve(8000),null);
    assert.equal(p.pending,null);
    assert.equal(p.active,null);
  }
});

test("short audio gaps close the jaw without flashing the idle face or restarting listening",()=>{
  let now=0;
  const scene=vm.createContext({performance:{now:()=>now},WAIFU_SHARED:{SPRITE_POSES:{}}});
  vm.runInContext(readFileSync(new URL("../../content/animator.js",import.meta.url),"utf8"),scene);
  const actor=Object.create(scene.WaifuMeshAnimator.prototype);
  Object.assign(actor,{conversationMode:true,microMotion:true,walkAmount:0,
    reactionPlayer:{listen(){assert.fail("listening over voice playback");}}});
  actor.setSpeechFrame(.75,"surprised");
  now=300;
  actor.setSpeechFrame(0,null);
  assert.equal(actor.mouthOpenWeight,0);
  assert.equal(actor.playbackFace,"surprised");
  actor.showVoiceListening();
  now+=65;
  actor.setSpeechFrame(.52,"surprised");
  assert.equal(actor.faceReleaseAt,null);
  assert.equal(actor.playbackFace,"surprised");
  actor.resetSpeechFrame();
  assert.equal(actor.playbackFace,null);
  assert.equal(actor.speechMouthOpen,0);
});

test("a cold speech strip joins the preload but never replaces a visible fallback",async()=>{
  for(const late of [false,true]){
    const p=withClips("gothic_red"),clip=p.motionCache.get("laugh");
    p.motionCache.delete("laugh");
    let ready;
    p.loadMotion=()=>new Promise(resolve=>{ready=resolve});
    p.play("laugh",{speechLeadMs:250},0);
    assert.equal(p.resolve(40),null);
    if(late){
      p.resolve(145);
      assert.equal(p.resolve(250).image,p.bitmap);
    }
    ready(clip);await p.active.motionReady;
    assert.equal(p.resolve(335).image,late?p.bitmap:clip.image);
  }
});

test("all uncovered mouths have valid bounds throughout spoken motion strips",()=>{
  for(const character of characters){
    const p=withClips(character);
    for(const [id,clip]of p.motionCache){
      p.play(id,{restart:true},0);
      for(let i=0;i<clip.count;i++){
        const f=p.motionFrame(p.active,0,i,{reduced:true});
        const [x,y,w,h]=f.frame.mouth;
        assert.ok(x>=0&&y>=0&&x+w<=f.w&&y+h<=f.h);
      }
    }
  }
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
  assert.equal(cue("seraphina","I had a rough day. Can you comfort me a little?").action,"reassure");
  assert.equal(cue("gothic_red","Please laugh and tell me something really funny!").expression,"laugh");
  assert.equal(cue("demon_queen","Slam your staff and tell me why you're angry!").action,"staff_slam");
  assert.equal(cue("demon_queen","Don't slam your staff and tell me why you're angry!"),null);
  assert.equal(cue("demon_queen","I saw you slam your staff and tell me a story."),null);
  assert.equal(cue("gothic_red","I love your laugh and tell my friends about it."),null);
  assert.equal(cue("seraphina","clap your hands"),null);
  assert.equal(cue("gothic_red","don't clap"),null);
  assert.equal(contextualCue({character:"seraphina",transcript:"I had a rough day",transcriptAt:Date.now()}).action,"reassure");
  assert(samePerformedMotion({action:"clap"},"laugh"));
  assert(samePerformedMotion({action:"staff_slam"},"mad"));
  assert(!samePerformedMotion({action:"staff_slam"},"jump"));
});

test("Android voice buffers once per reply and starts one motion on the audible clock", async () => {
  const voice = readFileSync(new URL("../../popup/voice.js", import.meta.url), "utf8")
    .replace(/\}\)\(\);\s*$/, "globalThis.startTest=s=>{session=s;return {consume,clearPlayback,playbackFrame}};})();");
  const codec = scope.WAIFU_VOICE_AUDIO;
  const starts = [], actions = [], replies = [];
  const audio = {
    currentTime: 0,
    createBuffer: (_, length, rate) => ({ duration:length/rate, copyToChannel() {} }),
    createBufferSource: () => ({ connect(){}, disconnect(){}, stop(){}, start(at){ starts.push(at); } })
  };
  scope.btoa = btoa;
  scope.atob = atob;
  scope.setTimeout = setTimeout;
  scope.clearTimeout = clearTimeout;
  scope.chrome.runtime.sendMessage = async msg => {
    if (msg.action || msg.expression) actions.push(msg);
    return {ok:true,tabId:1};
  };
  vm.runInContext(voice,scope);
  const c = {
    character:"seraphina", ready:true, cueCancels:new Set(), pendingTools:new Set(), handledTools:new Set(),
    socket:{readyState:1,send:raw=>replies.push(JSON.parse(raw))}
  };
  scope.WebSocket = {OPEN:1};
  const s = {audio, connection:c, sources:new Set(), nextAudio:0, model:"gemini-live-1",character:c.character};
  const {consume,clearPlayback,playbackFrame} = scope.startTest(s);
  const receive = async data => {
    await consume(s,c,{data:JSON.stringify(data)});
    await new Promise(resolve=>setImmediate(resolve));
  };
  const packet = level => receive({serverContent:{modelTurn:{parts:[{inlineData:{
    mimeType:"audio/pcm;rate=24000",data:codec.encodePCM(new Float32Array(2400).fill(level))
  }}]}}});
  const finish = () => receive({serverContent:{turnComplete:true}});
  const tool = (id, name, args) => receive({toolCall:{functionCalls:[{id,name,args}]}});
  try {
    await receive({serverContent:{inputTranscription:{text:"Thank you",finished:true}}});
    await packet(0);
    assert.equal(starts[0],.25);
    assert.equal(actions.length,0);
    await tool("late","perform_companion_cue",{expression:"blush"});
    await packet(.06);
    await finish();
    assert.equal(starts[1],.35);
    assert.equal(actions.length,1);
    assert.equal(actions[0].expression,"blush");
    assert.ok(Math.abs(actions[0].speechLeadMs-350)<1);
    assert.equal(playbackFrame(s,.3).speechFace,null,"silent lead");
    assert.equal(playbackFrame(s,.36).speechFace,"blush","turnComplete must not clear buffered expressions");
    assert.ok(playbackFrame(s,.36).mouthOpen>.45);
    assert.equal(playbackFrame(s,.46).speechFace,null);
    audio.currentTime=1;
    await receive({serverContent:{inputTranscription:{text:"Please wave",finished:true}}});
    await tool("requested","request_avatar_motion",{movement:"wave"});
    assert.equal(replies.at(-1).toolResponse.functionResponses[0].response.queued,true);
    await finish();
    assert.equal(actions.length,1);
    await packet(.08);
    assert.equal(starts[2],1.25);
    assert.equal(actions.length,2);
    assert.equal(actions[1].action,"wave");
    assert.equal(actions[1].provenance,"explicit");
    await finish();
    await tool("interrupted","perform_companion_cue",{expression:"wink"});
    await packet(.09);
    clearPlayback(s);
    assert.equal(c.cueCancels.size,0);
    assert.equal(s.mouthFrames.length,0);
    assert.equal(actions.length,2);
    await finish();
    s.hasSpoken=false;
    audio.currentTime=2;
    await packet(0);
    await finish();
    assert.equal(actions.length,2,"Silence must not start a greeting");
    await packet(.11);
    await finish();
    assert.equal(actions.at(-1).action,"wave");
    assert.equal(actions.length,3,"One greeting without a tool call");
    audio.currentTime=3;
    await receive({serverContent:{inputTranscription:{text:"How was your day?",finished:true}}});
    await packet(.12);
    await finish();
    assert.equal(actions.at(-1).action,"tilt");
    assert.equal(actions.length,4,"A normal spoken reply gets a gesture");
    audio.currentTime=4;
    await receive({serverContent:{inputTranscription:{text:"I had a rough day",finished:true}}});
    await packet(.13);
    await finish();
    assert.equal(actions.at(-1).action,"reassure");
    assert.equal(actions.length,5);
    assert.equal(playbackFrame(s,4.27).speechFace,"concern");
    audio.currentTime=5;
    await receive({serverContent:{outputTranscription:{text:"Wow!"}}});
    await packet(.07);
    await packet(0);
    for(let i=0;i<10;i++) await packet(.08);
    await receive({serverContent:{outputTranscription:{text:" I'm so sorry."}}});
    await packet(.09);
    await finish();
    assert.equal(playbackFrame(s,5.26).speechFace,"surprised");
    assert.equal(playbackFrame(s,5.39).mouthOpen,0);
    assert.equal(playbackFrame(s,5.39).speechFace,"surprised","a brief pause closes only the mouth");
    assert.equal(playbackFrame(s,6.48).speechFace,"concern");
    assert.equal(playbackFrame(s,6.6).speechFace,null);
    assert.equal(actions.length,6,"phrase changes must not replay the gesture");
    audio.currentTime=7;
    await receive({serverContent:{inputTranscription:{text:"Act angry",finished:true}}});
    await packet(.08);
    await receive({serverContent:{outputTranscription:{text:"Haha!"}}});
    await finish();
    assert.equal(playbackFrame(s,7.26).speechFace,"mad","an explicit expression wins");
    clearPlayback(s);
    assert.equal(playbackFrame(s,7.27).speechFace,null);
    assert.equal(playbackFrame(s,7.27).mouthOpen,0);
    await finish();
    audio.currentTime=9;
    const startCount=actions.length;
    await tool("two-faces","perform_companion_cue",{expression:"surprised",nextExpression:"proud",action:"nod"});
    for(let i=0;i<9;i++)await packet(.113);
    await packet(0); await packet(0);
    for(let i=0;i<6;i++)await packet(.09);
    await finish();
    assert.equal(playbackFrame(s,9.3).speechFace,"surprised");
    assert.equal(playbackFrame(s,10.12).speechFace,"surprised");
    assert.equal(playbackFrame(s,10.24).speechFace,"surprised");
    assert.equal(playbackFrame(s,10.37).speechFace,"proud");
    assert.equal(playbackFrame(s,10.8).speechFace,"proud");
    assert.equal(actions.length,startCount+1);
    clearPlayback(s);
    assert.equal(playbackFrame(s,10.81).speechFace,null);
  } finally {
    clearPlayback(s);
  }
});

test("all 27 voice reactions reach the speech beat at 60 and 30 fps with a 250 ms lead", () => {
  for (const character of characters) {
    const meta = JSON.parse(readFileSync(new URL(`../assets/reaction-motion/${character}/reaction.json`,import.meta.url),"utf8"));
    for (const id of ids) for (const fps of [30,60]) {
      const p = player(character);
      p.motionMeta = meta;
      p.motionCache.set(id,{...meta.clips[id],image:{close(){}}});
      p.play(id,{speechLeadMs:250},0);
      const lead = 250;
      let previous=-1,peak;
      for (let i=0;i<=fps;i++) {
        const now=i*1000/fps;
        const frame=p.resolve(now,{speaking:now>=250});
        assert.ok(frame.motionIndex >= previous && frame.motionIndex <= previous+(fps===60?1:2));
        previous=frame.motionIndex;
        if (previous===12) {peak=now;break;}
      }
      assert.ok(Math.abs(peak-lead)<=1000/fps, `${character}/${id} at ${fps} fps reached peak at ${peak}ms`);
    }
  }
});

test("rapid cues drain the visible gesture once and only play the latest destination",()=>{
  for(const character of characters)for(const fps of [24,30,60])for(const spoken of [false,true]){
    const p=withClips(character),step=1000/fps;
    p.play("shy",{duration:3},0);
    for(let i=0;i<fps;i++)p.resolve(i*step);
    let previous=p.active.motionIndex;
    assert.equal(previous,12);
    const cue=spoken?{speechLeadMs:400,provenance:"contextual"}:{};
    p.play("laugh",cue,1000);
    const deadline=p.active.end;
    let started=false;
    for(let i=1;i<=Math.ceil(.6*fps);i++){
      const now=1000+i*step;
      if(i<=3){
        p.play(i===3?"thinking":"upset",cue,now);
        assert.equal(p.active.end,deadline);
      }
      const f=p.resolve(now);
      assert.ok(f && Number.isFinite(f.roll) && Number.isFinite(f.lift));
      if(f.frame.id==="thinking"){
        assert.equal(previous,0);
        assert.equal(f.motionIndex,0);
        if(spoken)assert.ok(Math.abs(p.active.speechLeadMs-Math.max(0,400-(now-(1000+3*step))))<.01);
        started=true;
        break;
      }
      assert.equal(f.frame.id,"shy");
      assert.ok(previous>=f.motionIndex && previous-f.motionIndex<=(spoken?2:1));
      previous=f.motionIndex;
    }
    assert.ok(started,character+" at "+fps+" fps, spoken="+spoken);
  }
});

test("unseen cues can be replaced while repeated cues keep the original entrance timing",()=>{
  for(const character of characters){
    const p=withClips(character);
    p.play(character==="demon_queen"?"staff_slam":"surprised",{},0);
    p.play("shy",{speechLeadMs:250},5);
    assert.equal(p.resolve(5).frame.id,"shy");
    for(let t=21;t<145;t+=16)p.resolve(t);
    const before=p.active.motionIndex;
    p.play("shy",{speechLeadMs:500},145);
    assert.equal(p.active.speechLeadMs,250);
    assert.ok(p.resolve(165).motionIndex>before);
    p.settle(170);
    const deadline=p.active.end;
    for(let t=180;t<500;t+=16){
      if(p.active){p.settle(t);assert.ok(p.active.end<=deadline);}
      p.resolve(t);
    }
    assert.equal(p.active,null);
  }
});
