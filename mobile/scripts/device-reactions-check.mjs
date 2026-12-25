// Device QA on the installed debug app through its local Android WebView.
// Does not call Gemini or change the account. Clicks the same visible controls
// as the user and exercises the real Android bridge's voice cue handler.
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import {characters} from "../src/characters.js";

const adb=path.join(process.env.LOCALAPPDATA,"Android/Sdk/platform-tools/adb.exe");
const output=fileURLToPath(new URL("../qa/reactions/device/",import.meta.url));
await mkdir(output,{recursive:true});
const shell=(...args)=>execFileSync(adb,args,{encoding:"utf8"}).trim();
const pid=shell("shell","pidof","com.vantalum.animebuddy").split(/\s+/)[0];
assert(pid,"Launch Anime Assistant first");
const port=9231;
shell("forward",`tcp:${port}`,`localabstract:webview_devtools_remote_${pid}`);
const tabs=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const tab=tabs.find(t=>t.url==="https://localhost/")||tabs.find(t=>t.title==="Anime Assistant");
assert(tab,"App WebView not available");
const ws=new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
let seq=0;const pending=new Map();
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const {resolve,reject}=pending.get(m.id);pending.delete(m.id);m.error?reject(Error(m.error.message)):resolve(m.result);}};
function call(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});}
async function js(expression){const r=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(expression,ms=12000){for(const end=Date.now()+ms;Date.now()<end;){if(await js(expression))return;await sleep(85);}throw Error(`Device wait timed out: ${expression}`);}
async function click(text){assert(await js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b||b.disabled)return false;b.click();return true})()`),`Missing button: ${text}`);}
async function screenshot(file){const png=execFileSync(adb,["exec-out","screencap","-p"],{maxBuffer:16*1024*1024});await writeFile(path.join(output,file),png);}
const names=characters.map(c=>c.name),keys=characters.map(c=>c.id);
const ids=["listen","laugh","shy","surprised","confused","upset","thinking","greeting","signature"];
const results=[];
const alignment=process.argv.includes("--alignment");
let initialCharacter,initialMode;
async function enter(name){
  if(await js("!!document.querySelector('.world')"))await js("document.querySelector('[aria-label=\"Switch character\"]').click()");
  await waitFor("!!document.querySelector('.character-list')");
  assert(await js(`(()=>{const b=[...document.querySelectorAll('.character-card')].find(x=>x.querySelector('strong').textContent===${JSON.stringify(name)});b?.click();return !!b})()`));
  await click(`Enter ${name}'s world`);
  await waitFor("!!document.querySelector('.world') && [...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Activities'&&!b.disabled)");
  await click("Calm");
  await click("Activities");
  await waitFor("document.querySelectorAll('[data-reaction]').length===9");
  await js("document.querySelector('[aria-label=\"Close activities\"]').click()");
}
async function canvasCapture(file){
  const data=await js("document.querySelector('.actor-space canvas').toDataURL('image/png')");
  await writeFile(path.join(output,file),Buffer.from(data.split(',')[1],'base64'));
}
async function checkAlignment(name,key){
  await waitFor(`window.__alignmentActor?.modelKey==='${key}'&&!!window.__alignmentActor?.touchGeometry`);
  const stage=await js("__alignmentActor.registrationStage().height");
  await canvasCapture(`${key}-aligned-idle.png`);
  for(const [action,waitAt,expected] of [["Walk",1,"walk"],["Dance",3,"dance"],["Garden",5,"garden"],["Relax",4,"tea"]]){
    await js(`window.__alignmentQA={character:'${key}',min:Infinity,max:0,frames:0,warps:0,keys:{},danceDraws:0,gardenDraws:0}`);
    await click("Activities");await click(action);
    await waitFor(expected==="walk"?"__alignmentActor.walkTarget===1":expected==="tea"?"__alignmentActor.currentPose==='tea'":`__alignmentActor.behavior?.id==='${expected}'`);
    await sleep(waitAt*1000);await canvasCapture(`${key}-aligned-${action.toLowerCase()}.png`);
    if(action==="Garden"){await waitFor("performance.now()-__alignmentActor.behavior.start>13000",12000);await canvasCapture(`${key}-aligned-grown.png`);}
    await waitFor("!__alignmentActor.behavior&&__alignmentActor.walkAmount<.02&&__alignmentActor.currentPose==='idle'",18000);
    const stats=await js("__alignmentQA");assert(stats.frames>0);assert(Math.abs(stats.min-stage)<.01&&Math.abs(stats.max-stage)<.01);assert.equal(stats.warps,0);
    if(action==="Dance")assert(stats.danceDraws>0||Object.keys(stats.keys).some(k=>k.startsWith('dance_')));
    if(action==="Garden")assert(stats.gardenDraws>0);
    if(action==="Walk")assert(Object.keys(stats.keys).some(k=>k.startsWith('walk_')));
    if(action==="Relax")assert(Object.keys(stats.keys).some(k=>k.startsWith('tea')));
    results.push({character:key,action,stage,stats});console.log(`${name} / ${action}: ${stats.frames} rendered frames, fixed height, no body scale distortion`);
  }
  await js(`window.__alignmentQA={character:'${key}',min:Infinity,max:0,frames:0,warps:0,keys:{},danceDraws:0,gardenDraws:0};window.__reactionQA={draws:0,keys:{},last:0,maxGap:0}`);
  const cue=await js(`chrome.runtime.sendMessage({type:'WAIFU_AI_ACTION',character:'${key}',expression:'mad',provenance:'explicit',duration:2.3})`);assert(cue.ok);
  await waitFor("!!__reactionQA.keys.reaction_upset_2");await js(`chrome.runtime.sendMessage({type:'WAIFU_AI_ACTION',character:'${key}',mouthOpen:.65})`);await sleep(160);await canvasCapture(`${key}-aligned-speaking.png`);
  await js(`chrome.runtime.sendMessage({type:'WAIFU_AI_ACTION',character:'${key}',mouthOpen:0})`);await waitFor("!__alignmentActor.reactionPlayer.active",6000);
  const stats=await js("__alignmentQA");assert.equal(stats.warps,0);assert(Math.abs(stats.min-stage)<.01&&Math.abs(stats.max-stage)<.01);results.push({character:key,action:"voice",stage,stats});console.log(`${name} / voice expression: matching stage and local mouth animation`);
}
try{
  await waitFor("!!globalThis.WAIFU_REACTIONS && (!!document.querySelector('.character-list')||!!document.querySelector('.world'))");
  initialCharacter=await js("document.querySelector('.world-header strong')?.textContent || document.querySelector('.character-card.selected strong')?.textContent");
  initialMode=await js("document.querySelector('.behavior-switch .selected')?.textContent || null");
  await js(`(()=>{const R=WAIFU_REACTIONS.ReactionPlayer.prototype;if(!R.__qaDraw){R.__qaDraw=R.draw;R.draw=function(ctx,frame,w,h,openness){const a=globalThis.__reactionQA;if(a){const now=performance.now();a.draws++;if(a.last)a.maxGap=Math.max(a.maxGap,now-a.last);a.last=now;const key=frame.key;a.keys[key]=(a.keys[key]||0)+1;}return R.__qaDraw.call(this,ctx,frame,w,h,openness);};}return true})()`);
  if(alignment)await js(`(()=>{const A=WaifuMeshAnimator.prototype,D=WAIFU_DANCE.SpriteDance.prototype;A.__alignRender=A.renderFrame;A.renderFrame=function(...args){window.__alignmentActor=this;const out=A.__alignRender.apply(this,args),q=window.__alignmentQA;if(q?.character===this.modelKey){const height=this.registrationStage().height;q.min=Math.min(q.min,height);q.max=Math.max(q.max,height);q.frames++;const g=this.touchGeometry;if(g&&(Math.abs(Math.abs(g.sx)-1)>.0001||Math.abs(g.sy-1)>.0001||Math.abs(g.h-height)>.01))q.warps++;}return out;};A.__alignResolve=A.resolveActiveFrame;A.resolveActiveFrame=function(...args){const frame=A.__alignResolve.apply(this,args),q=window.__alignmentQA;if(q?.character===this.modelKey&&frame?.key)q.keys[frame.key]=(q.keys[frame.key]||0)+1;return frame;};A.__alignGarden=A.drawGardenFrame;A.drawGardenFrame=function(...args){if(window.__alignmentQA?.character===this.modelKey)window.__alignmentQA.gardenDraws++;return A.__alignGarden.apply(this,args);};D.__alignDraw=D.draw;D.draw=function(...args){const ok=D.__alignDraw.apply(this,args);if(ok&&window.__alignmentQA)window.__alignmentQA.danceDraws++;return ok;};})()`);
  for(let i=0;i<3;i++){
    const name=names[i],key=keys[i];await enter(name);
    if(alignment){await checkAlignment(name,key);continue;}
    for(const id of ids){
      await click("Activities");
      await js("globalThis.__reactionQA={draws:0,keys:{},last:0,maxGap:0}");
      assert(await js(`(()=>{const b=document.querySelector('[data-reaction="${id}"]');b?.click();return !!b})()`));
      const peak=`reaction_${id}_2`;
      await waitFor(`!!__reactionQA.keys.${peak}`);
      const data=await js("document.querySelector('.actor-space canvas').toDataURL('image/png')");
      await writeFile(path.join(output,`${key}-${id}.png`),Buffer.from(data.split(',')[1],'base64'));
      if(id==='upset'||id==='greeting')await screenshot(`${key}-${id}-screen.png`);
      await waitFor("__reactionQA.last>0 && performance.now()-__reactionQA.last>280",7000);
      const stats=await js("__reactionQA");
      for(let phase=0;phase<3;phase++)assert(stats.keys[`reaction_${id}_${phase}`]>0,`${key}/${id} missing phase ${phase}`);
      results.push({character:key,id,draws:stats.draws,phases:Object.keys(stats.keys),maxGapMs:Math.round(stats.maxGap)});
      console.log(`${name} / ${id}: ${stats.draws} drawn frames, all 3 authored phases and idle recovery`);
    }
    // Test the actual runtime dispatch for each character's unique gesture.
    const action=["reassure","clap","staff_slam"][i],expected=["signature","laugh","upset"][i];
    await js("globalThis.__reactionQA={draws:0,keys:{},last:0,maxGap:0}");
    const reply=await js(`chrome.runtime.sendMessage({type:'WAIFU_AI_ACTION',character:'${key}',action:'${action}',provenance:'explicit',duration:1.8})`);
    assert(reply.ok,JSON.stringify(reply));
    await waitFor(`!!__reactionQA.keys.reaction_${expected}_2`);
    // Drive the same mouth-opening messages used by the live audio pipeline.
    await js(`chrome.runtime.sendMessage({type:'WAIFU_AI_ACTION',character:'${key}',mouthOpen:.75})`);
    await sleep(180);
    await screenshot(`${key}-voice-cue-screen.png`);
    await js(`chrome.runtime.sendMessage({type:'WAIFU_AI_ACTION',character:'${key}',mouthOpen:0})`);
    await js(`chrome.runtime.sendMessage({type:'WAIFU_VOICE_SESSION_INTERRUPT',character:'${key}'})`);
    console.log(`${name} / voice dispatch ${action}: accepted, rendered, and interrupted`);
  }
  await writeFile(path.join(output,alignment?"alignment-report.json":"report.json"),JSON.stringify(results,null,2));
  console.log(alignment?`PASS: ${results.length}/15 on-device alignment checks`:`PASS: ${results.length}/27 on-device animations and 3/3 unique voice cue dispatches`);
}finally{
  try{if(initialCharacter){await enter(initialCharacter);if(initialMode==="Playful")await click("Playful");}}catch(e){console.log("Restore selection:",e.message);}
  try{await js("(()=>{const R=WAIFU_REACTIONS.ReactionPlayer.prototype;if(R.__qaDraw){R.draw=R.__qaDraw;delete R.__qaDraw;}delete globalThis.__reactionQA;})()");}catch{}
  if(alignment)try{await js("(()=>{const A=WaifuMeshAnimator.prototype,D=WAIFU_DANCE.SpriteDance.prototype;for(const [method,original] of [['renderFrame','__alignRender'],['resolveActiveFrame','__alignResolve'],['drawGardenFrame','__alignGarden']])if(A[original]){A[method]=A[original];delete A[original];}if(D.__alignDraw){D.draw=D.__alignDraw;delete D.__alignDraw;}delete window.__alignmentActor;delete window.__alignmentQA;})()");}catch{}
  ws.close();shell("forward","--remove",`tcp:${port}`);
}
