// Gesture QA through the real Android debug WebView. Uses DevTools touch
// input where supported, actual rendered pixels/pose IDs, and local dialogue.
import {execFileSync} from "node:child_process";
import {mkdir,writeFile} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {characters as roster} from "../src/characters.js";
const adb=path.join(process.env.LOCALAPPDATA,"Android/Sdk/platform-tools/adb.exe");
const output=fileURLToPath(new URL("../qa/touch/device/",import.meta.url));await mkdir(output,{recursive:true});
const shell=(...args)=>execFileSync(adb,args,{encoding:"utf8"}).trim();
const port=9233;
let tabs;
for(let i=0;i<5;i++){
 try{const pid=shell("shell","pidof","com.vantalum.animebuddy").split(/\s+/)[0];shell("forward",`tcp:${port}`,`localabstract:webview_devtools_remote_${pid}`);tabs=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();if(tabs.some(t=>t.url==="https://localhost/"))break;}catch{}
 await new Promise(r=>setTimeout(r,600));
}
assert(tabs?.some(t=>t.url==="https://localhost/"),"Android WebView debugging target is unavailable");
const ws=new WebSocket(tabs.find(t=>t.url==="https://localhost/").webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
let seq=0;const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const {resolve,reject}=pending.get(m.id);pending.delete(m.id);m.error?reject(Error(m.error.message)):resolve(m.result);}};
function call(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});}
async function js(expression){const r=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(expression,ms=12000){for(const end=Date.now()+ms;Date.now()<end;){if(await js(expression))return;await sleep(55);}throw Error(`Device wait timed out: ${expression}`);}
async function click(text){assert(await js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b||b.disabled)return false;b.click();return true})()`),`Missing button: ${text}`);}
async function screenshot(name){await writeFile(path.join(output,name),execFileSync(adb,["exec-out","screencap","-p"],{maxBuffer:16*1024*1024}));}
const characters=roster.map(({name,id})=>[name,id]);
const selectedCharacter=process.argv.find(arg=>arg.startsWith('--character='))?.split('=')[1];
const checkedCharacters=selectedCharacter?characters.filter(([,id])=>id===selectedCharacter):characters;
assert(checkedCharacters.length,'Unknown character for gesture check');
const points={seraphina:{head:[230,110],hand:[171,392],body:[230,420]},gothic_red:{head:[230,125],hand:[145,425],body:[230,430]},demon_queen:{head:[230,140],hand:[336,333],body:[230,390]}};
let inputMode="CDP touch",pointer=0,downPoint=null;
async function input(type,p){
 if(type==="touchStart"){pointer++;downPoint=p;}
 if(inputMode==="CDP touch"){
  try{await call("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"||type==="touchCancel"?[]:[{x:p[0],y:p[1],id:pointer,radiusX:2,radiusY:2}]});return;}
  catch(e){if(type!=="touchStart")throw e;inputMode="WebView pointer events";console.log("CDP input unavailable; using actual renderer pointer handlers:",e.message);}
 }
 const eventType={touchStart:"pointerdown",touchMove:"pointermove",touchEnd:"pointerup",touchCancel:"pointercancel"}[type];
 await js(`document.querySelector('.actor-space canvas').dispatchEvent(new PointerEvent('${eventType}',{bubbles:true,cancelable:true,pointerId:${pointer},pointerType:'touch',isPrimary:true,button:0,buttons:${type==="touchEnd"?0:1},clientX:${p[0]},clientY:${p[1]}}))`);
}
async function zonePoint(character,zone){
 const [x,y]=points[character][zone];
 const result=await js(`(()=>{const a=window.__touchActor,g=a.touchGeometry,r=a.canvas.getBoundingClientRect();for(let dy of [0,-4,4,-8,8])for(let dx of [0,-4,4,-8,8]){const xx=(${x}+dx-230)*g.h/600*g.sx,yy=((${y}+dy)/600-1)*g.h*g.sy;const px=g.x+xx*Math.cos(g.roll)-yy*Math.sin(g.roll),py=g.y+xx*Math.sin(g.roll)+yy*Math.cos(g.roll);const cx=r.left+px*r.width/a.canvas.width,cy=r.top+py*r.height/a.canvas.height;if(a.getTouchZone(cx,cy)===${JSON.stringify(zone)})return [cx,cy];}return null})()`);
 assert(result,`Could not find visible ${zone} for ${character}`);return result;
}
async function tapAt(p){await input("touchStart",p);await sleep(35);await input("touchEnd",p);}
async function enter(name){
 if(await js("!!document.querySelector('.world')"))await js("document.querySelector('[aria-label=\"Switch character\"]').click()");
 await waitFor("!!document.querySelector('.character-list')");
 assert(await js(`(()=>{const b=[...document.querySelectorAll('.character-card')].find(x=>x.querySelector('strong').textContent===${JSON.stringify(name)});b?.click();return !!b})()`));
 await click(`Enter ${name}'s world`);await waitFor(`!!document.querySelector('.world')&&window.__touchActor?.modelKey===${JSON.stringify(characters.find(c=>c[0]===name)[1])}&&window.__touchActor?.touchPlayer?.bitmap&&window.__touchActor?.touchGeometry&&!document.querySelector('.loading')`);await click("Calm");await sleep(120);
}
let initialCharacter,initialMode;
const results=[],dragOnly=process.argv.includes("--drag-only"),slowJumps=process.argv.includes("--slow-jumps");
async function begin(){await js("window.__touchQA={keys:{},last:0,draws:0,indices:[]};window.__touchEvents=[]");}
async function record(character,id,{finish=true}={}){
 try{await waitFor(`!!window.__touchQA.keys.touch_${id}_2`,6500);}catch(e){console.log(`Failed ${character}/${id}`,await js(`JSON.stringify({qa:window.__touchQA,events:window.__touchEvents,hidden:document.hidden,bubble:document.querySelector('.speech-bubble')?.textContent})`));throw e;}
 const text=await js("document.querySelector('.speech-bubble').textContent");
 assert(await js(`WAIFU_TOUCH.dialogue['${character}']['${id}'].includes(${JSON.stringify(text)})`),`${character}/${id} incorrect dialogue: ${text}`);
 const data=await js("document.querySelector('.actor-space canvas').toDataURL('image/png')");await writeFile(path.join(output,`${character}-${id}.png`),Buffer.from(data.split(',')[1],'base64'));
 if(["head_pat","repeated_taps","release"].includes(id))await screenshot(`${character}-${id}-screen.png`);
 if(finish)await waitFor("!__touchActor.touchPlayer.active",12000);
 const stats=await js("window.__touchQA");results.push({character,id,text,draws:stats.draws,keys:Object.keys(stats.keys)});
 if(finish){assert.equal(new Set(stats.indices).size,13);assert.equal(stats.indices.at(-1),0);assert(stats.indices.every((v,i)=>!i||Math.abs(v-stats.indices[i-1])===1));}
 assert(stats.keys[`touch_${id}_2`]);console.log(`${character} / ${id}: ${text} (${stats.draws} rendered frames)`);
}
try{
 await waitFor("!!globalThis.WAIFU_TOUCH&&(!!document.querySelector('.world')||!!document.querySelector('.character-list'))");
 initialCharacter=await js("document.querySelector('.world-header strong')?.textContent||document.querySelector('.character-card.selected strong')?.textContent");
 initialMode=await js("document.querySelector('.behavior-switch .selected')?.textContent||'Playful'");
 await js(`(()=>{for(const type of ["pointerdown","pointerup","pointercancel","lostpointercapture","pointermove"])document.addEventListener(type,e=>{if(window.__touchEvents&&e.target.matches?.(".actor-space canvas"))window.__touchEvents.push([type,Math.round(performance.now()),e.pointerId,e.clientX,e.clientY]);},true);const A=WaifuMeshAnimator.prototype,R=WAIFU_TOUCH.TouchPosePlayer.prototype;A.__touchQARender=A.renderFrame;A.renderFrame=function(...a){window.__touchActor=this;if(${slowJumps}&&this.touchPlayer?.active&&Number.isFinite(a[0])){if(a[0]-(this.__qaLastRender||0)<65)return;this.__qaLastRender=a[0];}return A.__touchQARender.apply(this,a)};A.__touchQAFrame=A.resolveActiveFrame;A.resolveActiveFrame=function(...args){const frame=A.__touchQAFrame.apply(this,args);if(window.__touchQA&&frame?.key?.startsWith('walk_'))window.__touchQA.walk=true;return frame;};R.__touchQADraw=R.draw;R.draw=function(ctx,frame,...args){const q=window.__touchQA;if(q){q.keys[frame.key]=(q.keys[frame.key]||0)+1;q.last=performance.now();q.draws++;if(frame.motionIndex!==undefined&&q.indices.at(-1)!==frame.motionIndex)q.indices.push(frame.motionIndex);}return R.__touchQADraw.call(this,ctx,frame,...args)};})()`);
 for(const [name,character] of checkedCharacters){
  await enter(name);
  for(const [id,zone] of dragOnly?[]:slowJumps?[["double_tap","body"]]:[["tap","body"],["head_pat","head"],["hand_tap","hand"],["double_tap","body"],["hold","body"],["repeated_taps","body"],["swipe","body"]]){
   const p=await zonePoint(character,zone);await begin();
   if(id==="hold"){await input("touchStart",p);await sleep(650);await record(character,id,{finish:false});await input("touchEnd",p);await waitFor("!__touchActor.touchPlayer.active");const q=await js("__touchQA");assert.equal(new Set(q.indices).size,13);assert.equal(q.indices.at(-1),0);continue;}
   if(id==="double_tap"||id==="repeated_taps"||id==="swipe"){
    // Wireless CDP round trips can exceed the gesture recognition window.
    // Run these rapid sequences on the device clock through the same canvas handlers.
    await js(`(async()=>{const canvas=document.querySelector('.actor-space canvas'),p=${JSON.stringify(p)},sleep=ms=>new Promise(r=>setTimeout(r,ms));const fire=(type,id,x,y)=>canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:id,pointerType:'touch',isPrimary:true,button:0,buttons:type==='pointerup'?0:1,clientX:x,clientY:y}));if(${JSON.stringify(id)}==='swipe'){fire('pointerdown',100,p[0],p[1]);await sleep(45);fire('pointermove',100,p[0]-52,p[1]+2);await sleep(25);fire('pointerup',100,p[0]-52,p[1]+2);}else{for(let i=0;i<${id==="double_tap"?2:3};i++){fire('pointerdown',100+i,p[0],p[1]);await sleep(35);fire('pointerup',100+i,p[0],p[1]);await sleep(55);}}return true})()`);
   }
   else await tapAt(p);
   await record(character,id);
  }
  if(slowJumps)continue;
  const p=await zonePoint(character,"body"),before=await js("document.querySelector('.actor-space').style.transform");await begin();
  await input("touchStart",p);await sleep(210);const dest=[p[0]+15,p[1]-38];await input("touchMove",dest);
  await waitFor("__touchQA.walk&&__touchActor.dragging");
  assert.equal(await js("Object.keys(__touchQA.keys).some(k=>k.startsWith('touch_drag'))"),false);
  const dragText=await js("document.querySelector('.speech-bubble').textContent");assert(await js(`WAIFU_TOUCH.dialogue['${character}'].drag.includes(${JSON.stringify(dragText)})`));results.push({character,id:"drag",text:dragText,walking:true});
  const moved=await js("document.querySelector('.actor-space').style.transform");assert.notEqual(moved,before,`${character} did not change position`);
  await begin();await input("touchEnd",dest);await waitFor("!__touchActor.dragging&&__touchActor.walkAmount<.02");
  const releaseText=await js("document.querySelector('.speech-bubble').textContent");assert(await js(`WAIFU_TOUCH.dialogue['${character}'].release.includes(${JSON.stringify(releaseText)})`));
  assert.equal(await js("Object.keys(__touchQA.keys).some(k=>k.startsWith('touch_release'))"),false);
  assert.equal(await js("document.querySelector('.actor-space').style.transform"),moved,"character snapped after release");results.push({character,id:"release",text:releaseText,settled:true});console.log(`${character} / native walk during drag and smooth idle after release`);
  // The exact same actor must still honor an explicit voice cue while the
  // local touch bubble system is enabled (no microphone or paid call needed).
  const cue=await js(`chrome.runtime.sendMessage({type:'WAIFU_AI_ACTION',character:'${character}',expression:'mad',provenance:'explicit',duration:1.2})`);assert(cue.ok,JSON.stringify(cue));
  await sleep(1400);console.log(`${character} / explicit voice cue preserved`);
 }
 const report=slowJumps?"slow-jumps-report":dragOnly?"drag-report":"report";
 await writeFile(path.join(output,`${selectedCharacter?`${selectedCharacter}-`:''}${report}.json`),JSON.stringify({inputMode,results},null,2));console.log(`PASS ${results.length}/${checkedCharacters.length*(slowJumps?1:dragOnly?2:9)} on-device gesture/pose/dialogue checks (${inputMode} and device-clock pointer sequences)`);
}finally{
 try{if(initialCharacter){await enter(initialCharacter);if(initialMode==="Playful")await click("Playful");}}catch(e){console.log("Restore selection:",e.message);}
 try{await js("(()=>{const A=WaifuMeshAnimator.prototype,R=WAIFU_TOUCH.TouchPosePlayer.prototype;if(A.__touchQARender){A.renderFrame=A.__touchQARender;delete A.__touchQARender;}if(A.__touchQAFrame){A.resolveActiveFrame=A.__touchQAFrame;delete A.__touchQAFrame;}if(R.__touchQADraw){R.draw=R.__touchQADraw;delete R.__touchQADraw;}delete window.__touchQA;delete window.__touchActor;})()") }catch{}
 ws.close();shell("forward","--remove",`tcp:${port}`);
}
