import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import vm from "node:vm";

const scope=vm.createContext({performance:{now:()=>0},setTimeout,clearTimeout,WAIFU_SHARED:{SPRITE_POSES:{}}});
for(const file of ["../public/reaction-poses.js","../public/touch-interactions.js","../public/touch-poses.js","../../content/animator.js"])
 vm.runInContext(readFileSync(new URL(file,import.meta.url),"utf8"),scope);
const {ids,timings,dialogue,DialoguePicker,TouchGestureRecognizer,BubbleController,TouchPosePlayer}=scope.WAIFU_TOUCH;
const characters=["seraphina","gothic_red","demon_queen"];
function clock(){let now=0,seq=0;const timers=new Map();return {now:()=>now,schedule(fn,delay){timers.set(++seq,{fn,at:now+delay});return seq;},cancel(id){timers.delete(id)},advance(ms){const end=now+ms;while(true){const next=[...timers.entries()].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;timers.delete(next[0]);now=next[1].at;next[1].fn();}now=end;}};}
function fixture(){const t=clock(),events=[];const r=new TouchGestureRecognizer(e=>events.push(e),t);let id=0;const down=(zone="body",x=100,y=100)=>r.down({id:++id,x,y,zone});const up=(x=100,y=100)=>r.up({id,x,y});const tap=(zone="body")=>{down(zone);t.advance(35);up();};return {t,r,events,down,up,tap,move:(x,y)=>r.move({id,x,y}),kinds:()=>events.filter(e=>!["press","end","drag_move"].includes(e.kind)).map(e=>e.kind)};}

test("a single tap picks its actual touch zone and waits for the double-tap window",()=>{
 for(const [zone,action] of [["head","head_pat"],["hand","hand_tap"],["body","tap"]]){
  const f=fixture();f.tap(zone);f.t.advance(timings.tapWindow-1);assert.deepEqual(f.kinds(),[]);f.t.advance(1);assert.deepEqual(f.kinds(),[action]);
 }
 const f=fixture();assert.equal(f.r.down({id:1,x:0,y:0,zone:null}),false);f.t.advance(1000);assert.deepEqual(f.kinds(),[]);
});
test("double taps and bursts play one action, not a chain of overlapping bubbles",()=>{
 const f=fixture();f.tap();f.t.advance(90);f.tap("head");f.t.advance(250);assert.deepEqual(f.kinds(),["double_tap"]);
 const g=fixture();for(let i=0;i<6;i++){g.tap();g.t.advance(55);}g.t.advance(600);assert.deepEqual(g.kinds(),["repeated_taps"]);g.tap();g.t.advance(250);assert.deepEqual(g.kinds(),["repeated_taps","tap"]);
});
test("a tap that starts inside the chain window can finish after it",()=>{
 const f=fixture();f.tap();f.t.advance(80);f.tap();
 f.t.advance(timings.tapWindow-10);f.down();f.t.advance(90);
 assert.deepEqual(f.kinds(),[]);
 f.up();f.t.advance(timings.tapWindow);
 assert.deepEqual(f.kinds(),["repeated_taps"]);
});
test("holds fire once, quick horizontal swipes do not become drags, and long drags release",()=>{
 const f=fixture();f.down();f.t.advance(499);assert.deepEqual(f.kinds(),[]);f.t.advance(1);f.t.advance(2000);f.up();assert.deepEqual(f.kinds(),["hold"]);
 for(const direction of [-1,1]){const g=fixture();g.down();g.t.advance(80);g.move(100+direction*60,105);g.t.advance(40);g.up(100+direction*60,105);assert.deepEqual(g.kinds(),["swipe"]);assert.equal(g.events.find(e=>e.kind==="swipe").direction,direction);}
 const h=fixture();h.down();h.t.advance(70);h.move(145,101);h.t.advance(125);h.move(160,112);h.up(160,112);assert.deepEqual(h.kinds(),["drag_start","release"]);assert.equal(h.events.findLast(e=>e.kind==="drag_move").dx,60);
 const j=fixture();j.down();j.t.advance(50);j.move(101,130);j.r.abort(1);j.t.advance(1000);assert.deepEqual(j.kinds(),["drag_start","cancel"]);
});
test("all character dialogue banks have six distinct lines per gesture and avoid the last two",()=>{
 for(const character of characters){const picker=new DialoguePicker(character,()=>0);for(const id of ids){assert.equal(new Set(dialogue[character][id]).size,6);const lines=Array.from({length:12},()=>picker.pick(id));for(let i=2;i<lines.length;i++){assert.notEqual(lines[i],lines[i-1]);assert.notEqual(lines[i],lines[i-2]);}}}
});
test("bubble priority, expiry and replacement are stable during rapid touches and voice captions",()=>{
 const t=clock(),shown=[];const manager=new BubbleController(text=>shown.push(text),t);manager.show("hello","greeting");t.advance(300);manager.show("high five","touch");assert.equal(manager.show("replying","voice"),false);t.advance(1000);assert.equal(manager.show("high five","touch"),false);manager.show("again","touch");t.advance(2999);assert.equal(shown.at(-1),"again");t.advance(1001);assert.equal(shown.at(-1),"");manager.destroy();
});
test("default timers keep their browser global receiver",()=>{
 const browser=vm.createContext({performance:{now:()=>0}});
 vm.runInContext(`globalThis.setTimeout=function(){"use strict";if(this!==globalThis)throw new TypeError("Illegal invocation");return 1;};globalThis.clearTimeout=function(){"use strict";if(this!==globalThis)throw new TypeError("Illegal invocation");};`,browser);
 vm.runInContext(readFileSync(new URL("../public/touch-interactions.js",import.meta.url),"utf8"),browser);
 vm.runInContext(`const b=new WAIFU_TOUCH.BubbleController(()=>{});b.show("hello");b.destroy();const g=new WAIFU_TOUCH.TouchGestureRecognizer(()=>{});g.down({id:1,x:0,y:0,zone:"body"});g.up({id:1,x:0,y:0});g.destroy();`,browser);
});
test("all 81 production frames are registered, and the seven reaction timelines recover without drag poses",()=>{
 for(const character of characters){const meta=JSON.parse(readFileSync(new URL(`../assets/touch-poses/${character}.json`,import.meta.url),"utf8"));assert.equal(meta.frames.length,27);assert(meta.width*3<=4096&&meta.height*9<=4096);assert(statSync(new URL(`../assets/touch-poses/${character}.webp`,import.meta.url)).size>100000);
  for(const [i,id] of ids.entries()){
   const p=new TouchPosePlayer(character,x=>x);p.meta=meta;p.bitmap={close(){}};
   if(id==="drag"||id==="release"){assert.equal(p.play(id,{duration:2},100),false);assert.equal(p.resolve(1000),null);}
   else {assert.equal(p.play(id,{duration:2},100),true);assert.equal(p.resolve(100),null);assert.equal(p.resolve(200).frame.phase,"prep");assert.equal(p.resolve(340).frame.phase,"entry");assert.equal(p.resolve(1000,{reduced:true}).frame.phase,id==="double_tap"&&character!=="demon_queen"?"entry":"peak");assert.equal(p.resolve(1800).frame.phase,"entry");assert.equal(p.resolve(2000).frame.phase,"prep");assert.equal(p.resolve(2100),null);}
   for(const [j,phase] of ["prep","entry","peak"].entries()){const frame=meta.frames[j*9+i];assert.equal(frame.id,id);assert.equal(frame.phase,phase);assert.equal(frame.x,i%3*meta.width);assert.equal(frame.y,(j*3+Math.floor(i/3))*meta.height);if(frame.mouth){const [x,y,w,h]=frame.mouth;assert(x>=0&&y>=0&&x+w<=meta.width&&y+h<=meta.height);}}
  }
 }
});
test("touch jumps leave the floor once, land on their feet and the Queen recoils instead",()=>{
 for(const character of characters){
  const p=new TouchPosePlayer(character,x=>x);p.meta=JSON.parse(readFileSync(new URL(`../assets/touch-poses/${character}.json`,import.meta.url),"utf8"));p.bitmap={close(){}};
  p.play("double_tap",{duration:1.6},100);
  const frames=Array.from({length:95},(_,i)=>p.resolve(100+i*1000/60));const lifts=frames.map(f=>f?.lift||0);
  if(character==="demon_queen")assert(lifts.every(x=>x===0));
  else {const apex=lifts.indexOf(Math.max(...lifts));assert(lifts[apex]>.04);assert.equal(frames[apex].frame.phase,"peak");assert.equal(lifts.at(-1),0);for(let i=1;i<lifts.length;i++)assert(Math.abs(lifts[i]-lifts[i-1])<.008);}
 }
});
test("dragging always uses the existing walk cycle, then settles to idle",()=>{
 const proto=scope.WaifuMeshAnimator.prototype;
 for(const modelKey of characters){
  const actor=Object.create(proto);
  Object.assign(actor,{modelKey,dragging:true,microMotion:true,walkAmount:1,walkPhase:0,walkDir:-1,canWalk:()=>true,
   touchPlayer:{resolve:()=>{throw Error("Drag must never use touch art");}},reactionPlayer:{resolve:()=>{throw Error("Drag must never use reaction art");}}});
  assert.equal(actor.resolveActiveFrame(100).key,"walk_left");
  actor.walkPhase=Math.PI/2;assert.equal(actor.resolveActiveFrame(200).key,"walk_pass_left");
  actor.walkAmount=0;actor.currentPose="idle";actor.sprites=new Map();
  assert.equal(actor.resolveActiveFrame(300).key,"idle");
 }
});
test("Android rendering uses one fixed scale for standing, voice actions and both authored banks",()=>{
 for(const modelKey of characters)for(const height of [110,240,430]){
  const draws=[],transforms=[];
  const ctx={clearRect(){},translate(){},rotate(){},save(){},restore(){},scale:(x,y)=>transforms.push([x,y]),drawImage:(...args)=>draws.push(args)};
  const canvas={style:{},getContext:()=>ctx};
  const a=new scope.WaifuMeshAnimator(canvas,{modelKey,height,aspect:modelKey==="demon_queen"?1.15:460/600,stableMotion:true,depth25D:false,physicsEnabled:false});
  a.sprites.set("idle",{width:460,height:600});
  a.renderFrame(100);const expected=a.registrationStage().height;
  assert.equal(a.touchGeometry.h,expected);
  a.voiceAction={name:"turn_away",start:100,until:1100,duration:1000,intensity:1};
  a.renderFrame(600);assert.equal(a.touchGeometry.h,expected);assert.equal(a.touchGeometry.sx,1);assert.equal(a.touchGeometry.sy,1);
  const player={resolve:()=>({key:"reaction_test",image:{width:1485,height:4050},frame:{x:0,y:0},w:modelKey==="demon_queen"?495:345,h:450,reaction:true,offsetX:0,offsetY:0,roll:0,lift:0}),draw(){}};
  a.reactionPlayer=player;a.renderFrame(700);assert.equal(a.touchGeometry.h,expected);assert.equal(a.touchGeometry.sx,1);assert.equal(a.touchGeometry.sy,1);
  a.touchPlayer=player;a.renderFrame(800);assert.equal(a.touchGeometry.h,expected);assert.equal(canvas.height,Math.round(height));
  assert(transforms.every(([x,y])=>Math.abs(x)===1&&y===1));
 }
});
test("Android dance manifests use the original registered 24 fps video recordings",()=>{
 for(const character of ["seraphina","gothic_red"]){
  const meta=JSON.parse(readFileSync(new URL(`../assets/animations/${character}/dance.json`,import.meta.url),"utf8"));
  assert.equal(meta.registered,true);assert.equal(meta.duration,10);
  assert.equal(meta.continuousEndpoints,true);
  assert.equal(meta.frameCount,240);assert.equal(meta.fps,24);
  assert.deepEqual([meta.width,meta.height,meta.columns,meta.framesPerPage],[640,840,3,6]);
  assert(meta.source.endsWith(".mp4"));
  assert.equal(meta.pages.length,Math.ceil(meta.frameCount/meta.framesPerPage));
  for(const page of meta.pages)assert(statSync(new URL(`../${page}`,import.meta.url)).size>100000);
 }
});
test("held poses stay active until release and reduced motion has no jump or roll",()=>{
 for(const character of characters){const p=new TouchPosePlayer(character,x=>x);p.meta={width:345,height:450,frames:Array.from({length:27},()=>({}))};p.bitmap={close(){}};p.play("hold",{held:true},100);assert(p.resolve(5000));p.release(5000);assert(p.resolve(5220));assert.equal(p.resolve(5420),null);p.play("double_tap",{},6000);assert.equal(p.resolve(6600,{reduced:true}).lift,0);assert.equal(p.resolve(6600,{reduced:true}).roll,0);}
});
test("authored jumps reach every cel and land even during slow Android rendering",()=>{
 for(const character of characters){
  const manifest=JSON.parse(readFileSync(new URL(`../assets/reaction-motion/${character}/touch.json`,import.meta.url),"utf8"));
  for(const frameInterval of [1000/60,1000/15,1000/10]){
   const p=new TouchPosePlayer(character,x=>x);p.meta={width:manifest.width,height:manifest.height};p.bitmap={close(){}};p.motionMeta=manifest;
   p.motionCache.set("double_tap",{...manifest.clips.double_tap,image:{close(){}}});
   assert(p.play("double_tap",{},100));
   const seen=[];let lift=0,finish=null;
   for(let now=100;p.active&&now<10000;now+=frameInterval){
    const frame=p.resolve(now);if(!frame)continue;
    if(seen.at(-1)!==frame.motionIndex)seen.push(frame.motionIndex);
    lift=Math.max(lift,frame.lift||0);finish=frame.lift;
   }
   assert.equal(p.active,null,`${character} did not finish at ${frameInterval}ms`);
   assert.equal(new Set(seen).size,13,`${character} missed a cel at ${frameInterval}ms: ${seen}`);
   assert.equal(seen.at(-1),0);assert(seen.every((i,k)=>!k||Math.abs(i-seen[k-1])===1));
   assert.equal(finish,0);if(character!=="demon_queen")assert(lift>.04);
  }
 }
});
test("short voice jumps land before cleanup and a second touch can interrupt the flight",()=>{
 for(const character of ["seraphina","gothic_red"]){
  const meta=JSON.parse(readFileSync(new URL(`../assets/reaction-motion/${character}/touch.json`,import.meta.url),"utf8"));
  const p=new TouchPosePlayer(character,x=>x);
  p.meta=meta;p.bitmap={};p.motionMeta=meta;
  for(const id of ["tap","double_tap"])p.motionCache.set(id,{...meta.clips[id],image:{}});
  const duration=scope.WAIFU_TOUCH.jumpDuration(character,.92);
  assert.equal(duration,1.55);
  for(const interrupted of [false,true]){
   p.play("double_tap",{duration},0);
   let last,landed=false,finished=false;
   for(let t=0;t<4000 && p.active;t+=1000/60){
    if(interrupted && t>550 && !p.pending && p.active.id==="double_tap")p.play("tap",{},t);
    const frame=p.resolve(t);
    if(!frame)break;
    if(frame.frame.id==="tap")assert.equal(last,0);
    else{
      if(frame.motionIndex===0 && t>600)landed=true;
      if(t>600 && !interrupted)assert.ok(t<duration*1000+80);
      last=frame.motionIndex;
    }
    if(frame.frame.id==="tap")finished=true;
   }
   assert.ok(landed);
   assert.equal(finished,interrupted);
   assert.equal(p.active,null);
  }
 }
});
test("the renderer rejects transparent pixels and classifies standing head and hand regions",()=>{
 const proto=scope.WaifuMeshAnimator.prototype;
 const poses={seraphina:{head:[230,110],hand:[170,380],body:[230,420]},gothic_red:{head:[230,120],hand:[146,425],body:[230,430]},demon_queen:{head:[230,140],hand:[336,330],body:[230,420]}};
 for(const character of characters){let opaque=true;const a=Object.create(proto);Object.assign(a,{modelKey:character,canvas:{width:460,height:600,getBoundingClientRect:()=>({left:0,top:0,width:460,height:600})},ctx:{getImageData:()=>({data:Uint8Array.from({length:36},(_,i)=>opaque&&i%4===3?255:0)})},touchGeometry:{x:230,y:600,w:460,h:600,roll:0,sx:1,sy:1,sw:460,sh:600}});for(const [zone,xy] of Object.entries(poses[character]))assert.equal(a.getTouchZone(...xy),zone);opaque=false;assert.equal(a.getTouchZone(...poses[character].head),null);}
});

test("a late first swipe frame allows release, while continued movement commits a drag",()=>{
 const f=fixture();f.down();f.t.advance(156);f.move(48,102);f.t.advance(88);f.up(48,102);
 assert.deepEqual(f.kinds(),["swipe"]);
 const g=fixture();g.down();g.t.advance(156);g.move(48,102);g.t.advance(50);g.move(30,102);g.up(30,102);
 assert.deepEqual(g.kinds(),["drag_start","release"]);
});

test("vertical drags ignore lateral jitter but sustained travel turns the walk",()=>{
  const actor=Object.create(scope.WaifuMeshAnimator.prototype);
  Object.assign(actor,{dragging:true,displayHeight:240,walkDir:-1,walkAmount:0,walkTarget:0,nextBlinkAt:0,canWalk:()=>true});
  for(let i=0;i<60;i++){
    actor.dragStep(i%2?-1:1,4,70);
    assert.equal(actor.walkDir,-1);
    assert.equal(actor.walkTarget,1);
  }
  actor.dragStep(2,0,60);
  actor.dragStep(2,0,60);
  assert.equal(actor.walkDir,-1);
  actor.dragStep(2,0,60);
  assert.equal(actor.walkDir,1);
  actor.dragStep(-5,0,60);
  assert.equal(actor.walkDir,1);
  actor.dragStep(-1,0,60);
  assert.equal(actor.walkDir,-1);
  actor.dragStep(5,0,60);
  actor.setWalking(false);
  actor.dragStep(1,0,60);
  assert.equal(actor.walkDir,-1);
  actor.setDragging(false);
  actor.setWalking(false);
  actor.dragStep(50,0,60);
  assert.equal(actor.walkTarget,0);
  actor.setWalking(true,1,55);
  assert.equal(actor.walkDir,1);
});
