// Device-only continuity audit. Drives the same animator used by the real
// Android world, without contacting Gemini or changing the user's account.
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {characters as roster} from '../src/characters.js';

const adb=path.join(process.env.LOCALAPPDATA,'Android/Sdk/platform-tools/adb.exe');
const shell=(...args)=>execFileSync(adb,args,{encoding:'utf8'}).trim(),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const output=fileURLToPath(new URL('../qa/reaction-motion/device/',import.meta.url));await mkdir(output,{recursive:true});
const port=9254,pid=shell('shell','pidof','com.vantalum.animebuddy').split(/\s+/)[0];assert(pid,'Start the updated application first');
shell('forward',`tcp:${port}`,`localabstract:webview_devtools_remote_${pid}`);
let ws,initialCharacter,initialMode;
const reportPath=path.join(output,'report.json');
const reports=process.argv.includes('--resume')?JSON.parse(await readFile(reportPath,'utf8')):[];
try{
  let tab;
  for(let i=0;i<80&&!tab;i++){try{tab=(await(await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t=>t.url==='https://localhost/');}catch{}if(!tab)await sleep(125);}
  assert(tab,'Android WebView unavailable');ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  let seq=0;const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data),p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
  function call(method,params){return new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});}
  async function js(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
  async function waitFor(expr,ms=20000){for(const end=Date.now()+ms;Date.now()<end;){if(await js(expr))return;await sleep(75);}throw Error('Device timeout: '+expr);}
  async function click(text){assert(await js(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)});if(!b||b.disabled)return false;b.click();return true})()`),'Missing '+text);}
  await waitFor('!!globalThis.WAIFU_REACTIONS&&(!!document.querySelector(".world")||!!document.querySelector(".character-list"))');
  initialCharacter=await js("document.querySelector('.world-header strong')?.textContent||document.querySelector('.character-card.selected strong')?.textContent");
  initialMode=await js("document.querySelector('.behavior-switch .selected')?.textContent||'Calm'");
  await js(`(()=>{const A=WaifuMeshAnimator.prototype;if(A.__motionContinuity)return true;A.__motionContinuity=A.renderFrame;A.__motionResolve=A.resolveActiveFrame;
    A.resolveActiveFrame=function(now){const f=A.__motionResolve.call(this,now),q=window.__continuity;if(q&&q.character===this.modelKey&&f?.reaction&&f.frame.id===q.id){
      if(f.motionIndex===undefined)q.fallback++;else if(q.indices.at(-1)!==f.motionIndex){q.indices.push(f.motionIndex);q.times.push(now);}
      q.draws++;q.maxLift=Math.max(q.maxLift,f.lift||0);
    }return f;};
    A.renderFrame=function(now){window.__motionActor=this;const r=A.__motionContinuity.call(this,now),q=window.__continuity;if(q&&q.character===this.modelKey){const g=this.touchGeometry,stage=this.registrationStage();
      if(g){q.minH=Math.min(q.minH,g.h);q.maxH=Math.max(q.maxH,g.h);if(Math.abs(g.h-stage.height)>.01||Math.abs(g.x-stage.x)>.01||Math.abs(Math.abs(g.sx)-1)>.001||Math.abs(g.sy-1)>.001)q.positionErrors++;}
      if(q.draws&&q.draws%7===0&&q.lastAudit!==q.draws){q.lastAudit=q.draws;const probe=window.__motionProbe??=Object.assign(document.createElement('canvas'),{width:12,height:18});const c=probe.getContext('2d',{willReadFrequently:true});c.clearRect(0,0,12,18);c.drawImage(this.canvas,0,0,12,18);const bytes=c.getImageData(0,0,12,18).data;q.pixelChecks++;let opaque=false;for(let i=3;i<bytes.length;i+=4)if(bytes[i]>4){opaque=true;break;}if(!opaque)q.blank++;}
    }return r;};return true;})()`);
  const characters=roster.map(({name,id})=>[name,id]);
  async function enter(name,key){
    if(await js("!!document.querySelector('.world')"))await js("document.querySelector('[aria-label=\"Switch character\"]').click()");
    await waitFor("!!document.querySelector('.character-list')");
    assert(await js(`(()=>{const b=[...document.querySelectorAll('.character-card')].find(x=>x.querySelector('strong')?.textContent===${JSON.stringify(name)});b?.click();return !!b})()`));
    await click(`Enter ${name}'s world`);
    await waitFor(`window.__motionActor?.modelKey===${JSON.stringify(key)}&&!!__motionActor.reactionPlayer?.motionMeta&&!!__motionActor.touchPlayer?.motionMeta&&[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Activities'&&!b.disabled)`);
    await click('Calm');
  }
  async function measure(character,bank,id,ui=false){
    const target=bank==='reaction'?'reactionPlayer':'touchPlayer';
    const stage=await js('__motionActor.registrationStage().height'),position=await js("document.querySelector('.actor-space').style.transform");
    await js(`window.__continuity={character:${JSON.stringify(character)},id:${JSON.stringify(id)},indices:[],times:[],fallback:0,draws:0,minH:1e9,maxH:0,positionErrors:0,pixelChecks:0,blank:0,maxLift:0,lastAudit:0};`);
    if(ui){await click('Activities');await waitFor(`!!document.querySelector('[data-reaction="${id}"]')`);await js(`document.querySelector('[data-reaction="${id}"]').click()`);}
    else assert(await js(`__motionActor.${target}.play(${JSON.stringify(id)},{duration:${id==='double_tap'?1.85:1.65},restart:true})`));
    await waitFor(`__continuity.indices.length>0`,12000);
    await waitFor(`!__motionActor.${target}.active`,9000);
    const q=await js('__continuity'),terminal=id==='staff_slam'?16:0,count=id==='staff_slam'?17:13;
    const result={character,bank,id,distinct:new Set(q.indices).size,terminal:q.indices.at(-1),draws:q.draws,blank:q.blank,positionErrors:q.positionErrors,pixelChecks:q.pixelChecks,fallback:q.fallback,maxStep:Math.max(0,...q.indices.slice(1).map((n,i)=>Math.abs(n-q.indices[i]))),minH:q.minH,maxH:q.maxH};
    assert.equal(q.indices[0],0,`${character}/${id} missing idle opening`);assert.equal(result.distinct,count,`${character}/${id} missing intermediate cels: ${q.indices}`);assert.equal(result.terminal,terminal,`${character}/${id} missing ending`);
    assert.equal(result.maxStep,1,'A motion cel was skipped');assert.equal(result.fallback,0,'Unexpected old three-pose fallback');assert.equal(q.blank,0);assert(q.pixelChecks>0);assert.equal(q.positionErrors,0);
    assert(Math.abs(q.minH-stage)<.01&&Math.abs(q.maxH-stage)<.01,'Character zoom changed');assert.equal(await js("document.querySelector('.actor-space').style.transform"),position,'Room position changed');
    if(id==='double_tap'&&character!=='demon_queen')assert(q.maxLift>.04,'Jump did not lift');
    reports.push(result);console.log(JSON.stringify(result));
    await writeFile(reportPath,JSON.stringify(reports,null,2));
    await js('window.__continuity=null');
  }
  for(const [name,character] of characters){
    await enter(name,character);
    for(const id of ['listen','laugh','shy','surprised','confused','upset','thinking','greeting','signature',...(character==='demon_queen'?['staff_slam']:[])]){
      if(!reports.some(r=>r.character===character&&r.bank==='reaction'&&r.id===id))await measure(character,'reaction',id,id==='greeting'||id==='staff_slam');
    }
    for(const id of ['tap','head_pat','hand_tap','double_tap','hold','repeated_taps','swipe']){
      if(!reports.some(r=>r.character===character&&r.bank==='touch'&&r.id===id))await measure(character,'touch',id);
    }
  }
  console.log('PASS '+reports.length+' live Android motions, all frames and final returns.');
  if(initialCharacter&&characters.some(([name])=>name===initialCharacter)){await enter(initialCharacter,characters.find(([name])=>name===initialCharacter)[1]);if(initialMode==='Playful')await click('Playful');}
}finally{ws?.close();try{shell('forward','--remove',`tcp:${port}`)}catch{}}
