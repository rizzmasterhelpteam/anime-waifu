// Measure the shipped video-derived dances through the real Android WebView.
// Only application controls and local assets are exercised; no voice call.
import {execFileSync} from 'node:child_process';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const adb = path.join(process.env.LOCALAPPDATA, 'Android/Sdk/platform-tools/adb.exe');
const shell = (...args) => execFileSync(adb, args, {encoding:'utf8'}).trim();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = fileURLToPath(new URL('../qa/dance-device/', import.meta.url));
await mkdir(output, {recursive:true});
const port = 9246;
const reports = [];
const stress = process.argv.includes('--stress');
const tailOnly=process.argv.includes('--tail');
const modelsOnly = process.argv.includes('--models-only');
const seraphinaOnly = process.argv.includes('--seraphina-only');
const variants = seraphinaOnly || process.argv.includes('--variants');
const requireOriginalVideo = process.argv.includes('--require-original-video');
const reportName = variants ? 'variants-report.json' : modelsOnly ? 'models-report.json' : tailOnly ? 'overlay-report.json' : stress ? 'stress-report.json' : 'report.json';
let main, overlay, initialCharacter, initialMode;

async function findTarget(predicate) {
  for(let i=0;i<45;i++) {
    try {
      const pid = shell('shell','pidof','com.vantalum.animebuddy').split(/\s+/)[0];
      if(!pid) throw Error('App stopped');
      shell('forward',`tcp:${port}`,`localabstract:webview_devtools_remote_${pid}`);
      const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const tab = tabs.find(predicate);
      if(tab) return tab;
    } catch {}
    await sleep(300);
  }
  throw Error('Application WebView did not appear');
}

async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  let seq=0;const pending=new Map();
  ws.onmessage=e=>{const message=JSON.parse(e.data);if(pending.has(message.id)){const {resolve,reject}=pending.get(message.id);pending.delete(message.id);message.error?reject(Error(message.error.message)):resolve(message.result);}};
  const js=async expression=>{
    const result=await new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}));});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
    return result.result.value;
  };
  const wait=async(expression,timeout=18000)=>{for(const end=Date.now()+timeout;Date.now()<end;){if(await js(expression))return;await sleep(85);}throw Error(`Timed out: ${expression}`);};
  const click=async label=>assert(await js(`(()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!button||button.disabled)return false;button.click();return true})()`),`Missing ${label}`);
  return {ws,js,wait,click};
}

const instrument=`(()=>{
  const A=WaifuMeshAnimator.prototype,D=WAIFU_DANCE.SpriteDance.prototype;
  if(!A.__danceQAOriginal){A.__danceQAOriginal=A.renderFrame;A.renderFrame=function(now){
    window.__danceQAActor=this;const q=window.__danceQA;
    if(q&&this.behavior?.id==='dance'&&now<this.behavior.until&&this.modelKey===q.character){q.renders++;q.stageMin=Math.min(q.stageMin,this.registrationStage().height);q.stageMax=Math.max(q.stageMax,this.registrationStage().height);}
    const result=A.__danceQAOriginal.call(this,now);
    if(q?.pixelAudit&&q.renders%5===0&&this.behavior?.id==='dance'&&now<this.behavior.until&&this.modelKey===q.character){
      const probe=window.__danceQAProbe??=Object.assign(document.createElement('canvas'),{width:16,height:24});
      const ctx=probe.getContext('2d',{willReadFrequently:true});ctx.clearRect(0,0,16,24);ctx.drawImage(this.canvas,0,0,16,24);
      const data=ctx.getImageData(0,0,16,24).data;let nonempty=false;for(let i=3;i<data.length;i+=4)if(data[i]>5){nonempty=true;break;}
      q.pixelChecks++;if(!nonempty)q.blankFrames++;
    }
    return result;
  };}
  if(!A.__danceQAResolve){A.__danceQAResolve=A.resolveActiveFrame;A.resolveActiveFrame=function(...args){const f=A.__danceQAResolve.apply(this,args),q=window.__danceQA;if(q&&this.modelKey===q.character&&this.behavior?.id==='dance'&&args[0]<this.behavior.until&&f?.key){q.keys[f.key]=(q.keys[f.key]||0)+1;}return f;};}
  if(!D.__danceQAOriginal){D.__danceQAOriginal=D.draw;D.draw=function(ctx,behavior,now,x,y,w,h,beforeDraw,opaque,idle){
    const q=window.__danceQA,meta=this.meta;let painted=false;
    const ok=D.__danceQAOriginal.call(this,ctx,behavior,now,x,y,w,h,()=>{painted=true;beforeDraw?.()},opaque,idle);
    if(q&&meta){q.fps=meta.fps;q.clipId=meta.id;q.source=meta.source;q.maxPages=Math.max(q.maxPages,this.pages.size);if(!ok)q.misses++;if(painted&&ok){const index=this.celIndex>=0?this.celIndex:Math.min(meta.frameCount-1,Math.max(0,Math.floor((now-behavior.start)*meta.fps/1000)));q.draws++;if(q.lastIndex!==index){q.frames.push([now,index]);q.lastIndex=index;
      const turnFrames = {"d115bbc7":[147,151,155],"9035a471":[106,110,114],
        "1cedf6d2":[82,86,90,155,158],"af255d7f":[150,154,158]};
      if(q.snapshotIndices && !q.capturingClip) {
        q.capturingClip = meta.id;
        q.snapshotIndices.push(...(turnFrames[meta.id] ?? []));
      }
      if(q.snapshotIndices?.includes(index)){
        const frame=Object.assign(document.createElement('canvas'),{width:ctx.canvas.width,height:ctx.canvas.height});
        frame.getContext('2d').drawImage(ctx.canvas,0,0);
        (window.__danceQASnapshots??={})[index]=frame;
      }}}}
    return ok;
  };}return true;
})()`;

async function removeInstrumentation(page) {
  await page.js(`(() => {
    const animator = WaifuMeshAnimator.prototype;
    const dance = WAIFU_DANCE.SpriteDance.prototype;
    if (animator.__danceQAOriginal) animator.renderFrame = animator.__danceQAOriginal;
    if (animator.__danceQAResolve) animator.resolveActiveFrame = animator.__danceQAResolve;
    if (dance.__danceQAOriginal) dance.draw = dance.__danceQAOriginal;
    delete animator.__danceQAOriginal;
    delete animator.__danceQAResolve;
    delete dance.__danceQAOriginal;
    delete window.__danceQA;
    delete window.__danceQAActor;
    delete window.__danceQAProbe;
    delete window.__danceQASnapshots;
  })()`);
}

async function enter(name) {
  if(await main.js("!!document.querySelector('.world')")) await main.js("document.querySelector('[aria-label=\"Switch character\"]').click()");
  await main.wait("!!document.querySelector('.character-list')");
  assert(await main.js(`(()=>{const item=[...document.querySelectorAll('.character-card')].find(b=>b.querySelector('strong')?.textContent===${JSON.stringify(name)});item?.click();return !!item})()`));
  await main.click(`Enter ${name}'s world`);
  await main.wait("!!document.querySelector('.world')&&!document.querySelector('.loading')&&[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Activities'&&!b.disabled)");
  await main.click('Calm');
}

async function capture(page, label) {
  const data=await page.js("document.querySelector('canvas').toDataURL('image/png')");
  await writeFile(path.join(output,`${label}.png`),Buffer.from(data.split(',')[1],'base64'));
}

async function measure(page, character, label, launch, resize=false) {
  await page.js(instrument);
  await page.js(`window.__danceQA={character:${JSON.stringify(character)},renders:0,draws:0,misses:0,frames:[],keys:{},maxPages:0,stageMin:1e9,stageMax:0,lastIndex:null,pixelAudit:true,pixelChecks:0,blankFrames:0}`);
  if (variants && character === 'seraphina' && !['shuffle-5','shuffle-6','shuffle-7','shuffle-8'].includes(label)) {
    await page.js("window.__danceQASnapshots={}; __danceQA.snapshotIndices=[0,1,4,8,48,120,160,172,210,235,238,239]");
  }
  await launch();
  await page.wait(`window.__danceQAActor?.modelKey===${JSON.stringify(character)}&&__danceQAActor.behavior?.id==='dance'`);
  if (!variants) {
    await sleep(1700);
    await capture(page,`${label}-early`);
  }
  if(resize){
    await page.js(`(()=>{const a=__danceQAActor;window.__danceQASize=a.displayHeight;a.resize(Math.max(120,a.displayHeight-55));})()`);
    await sleep(200);
    await page.js("__danceQAActor.resize(window.__danceQASize)");
  }
  if (!variants) {
    await sleep(3400);
    await capture(page,`${label}-middle`);
    await writeFile(path.join(output,`${label}-phone.png`),execFileSync(adb,['exec-out','screencap','-p'],{maxBuffer:16*1024*1024}));
  }
  await page.wait('__danceQA.renders>0&&__danceQAActor.behavior?.id!=="dance"',14000);
  const q=await page.js('__danceQA');
  if (q.snapshotIndices) {
    for (const index of q.snapshotIndices) {
      const uri = await page.js(`__danceQASnapshots[${index}]?.toDataURL('image/png')`);
      if (uri) await writeFile(path.join(output,`variant-${q.clipId}-cel-${index}.png`), Buffer.from(uri.split(',')[1],'base64'));
    }
  }
  const gaps=q.frames.slice(1).map((f,i)=>f[0]-q.frames[i][0]);
  const result={label,character,clipId:q.clipId??null,fps:q.fps??null,source:q.source??null,rendered:q.renders,draws:q.draws,distinctFrames:new Set(q.frames.map(f=>f[1])).size,missingDraws:q.misses,maxPages:q.maxPages,maxGapMs:gaps.length?Math.round(Math.max(...gaps)):null,firstIndex:q.frames[0]?.[1],lastIndex:q.frames.at(-1)?.[1],keys:q.keys,stageMin:q.stageMin,stageMax:q.stageMax,pixelChecks:q.pixelChecks,blankFrames:q.blankFrames};
  reports.push(result);console.log(JSON.stringify(result));
  await writeFile(path.join(output,reportName),JSON.stringify(reports,null,2));
  if(!resize)assert(Math.abs(q.stageMax-q.stageMin)<.1,'Dance changed the character stage');
  assert.equal(q.blankFrames,0,'A displayed dance canvas became blank');
  assert(q.pixelChecks>=30,'Pixel audit did not run');
  assert(!Object.keys(q.keys).some(k=>k.startsWith('idle')||k.startsWith('walk')),'An idle or walk frame interrupted dance');
  if (variants && character === 'seraphina') {
    assert.equal(result.firstIndex, 0, 'Missing opening idle frame');
    assert.equal(result.lastIndex, 239, 'Missing closing idle frame');
  }
  if(character==='demon_queen')assert(Object.keys(q.keys).filter(k=>k.startsWith('dance_')).length>=4);
  else{assert.equal(q.fps,24);assert(q.source?.endsWith('.mp4'));assert(q.maxPages<=2);assert(result.distinctFrames>=225,'Too many dropped dance cels');assert.equal(q.misses,0,'Dance atlas missed its presentation deadline');assert(q.draws<=245,'The display was redrawn more than once per dance cel');}
}

try {
  main=await connect(await findTarget(t=>t.url==='https://localhost/'));
  await main.wait("!!globalThis.WAIFU_REACTIONS&&(!!document.querySelector('.world')||!!document.querySelector('.character-list'))",25000);
  const installed=await main.js(`(async()=>{const src=await(await fetch('/runtime/shared/dance-player.js')).text();const m=await(await fetch('/assets/animations/seraphina/dance.json')).json();return {blender:!!globalThis.WAIFU_AUTHORED,atomic:src.includes('Atomic replacement'),latePageFix:src.includes('!this.wanted.has(index)'),continuousEndpoints:m.continuousEndpoints,frames:m.frameCount,fps:m.fps}})()`);
  assert.equal(installed.blender,false);assert(installed.atomic&&installed.latePageFix&&installed.continuousEndpoints);assert.equal(installed.frames,240);assert.equal(installed.fps,24);console.log('Installed flicker fix verified:',JSON.stringify(installed));
  if(modelsOnly){
    const regions = await main.js(`Promise.all(['seraphina','gothic_red'].map(async id => {
      const url = '/assets/animations/' + id + '/dance.json';
      return (await (await fetch(url)).json()).stabilizedRegions;
    }))`);
    assert.deepEqual(regions, ['upper-body', 'dress'], 'The updated dance atlases are not installed');
  }
  initialCharacter=await main.js("document.querySelector('.world-header strong')?.textContent||document.querySelector('.character-card.selected strong')?.textContent");
  initialMode=await main.js("document.querySelector('.behavior-switch .selected')?.textContent||'Calm'");
  await main.js(instrument);
  if (variants) {
    const ids = await main.js("fetch('/assets/animations/seraphina/variants.json').then(r=>r.json())");
    assert.equal(ids.length, 4);
    if (requireOriginalVideo) {
      const artwork = await main.js(
        `Promise.all(${JSON.stringify(ids)}.map(async id => {
          const manifest = await (await fetch('/assets/animations/seraphina/' + id + '/dance.json')).json();
          return [manifest.artwork, manifest.fitVersion];
        }))`,
      );
      assert.deepEqual(artwork, ids.map(() => ['video-affine', 10]), 'Missing updated Seraphina dance fit');
    }
    await enter('Seraphina');
    const launch = async () => { await main.click('Activities'); await main.click('Dance'); };
    await launch();
    await main.wait("__danceQAActor.behavior?.id==='dance' && __danceQAActor.dancePlayer.celIndex>=8");
    const canceled = await main.js("__danceQAActor.dancePlayer.meta.id");
    await main.click('Calm');
    await main.wait("__danceQAActor.behavior?.id!=='dance'");
    assert(await main.js("!__danceQAActor.dancePlayer.meta && __danceQAActor.dancePlayer.pages.size === 0"));
    for (let i = 0; i < 8; i++) await measure(main, 'seraphina', 'shuffle-' + (i + 1), launch);
    assert.equal(reports[0].clipId, canceled, 'Canceled dance was consumed');
    for (const round of [reports.slice(0, 4), reports.slice(4, 8)]) {
      assert.deepEqual(round.map(report => report.clipId).sort(), ids.slice().sort());
    }
    assert.notEqual(reports[3].clipId, reports[4].clipId, 'Shuffle repeated across rounds');
    await launch();
    await main.wait("__danceQAActor.behavior?.id==='dance' && __danceQAActor.dancePlayer.celIndex>=30");
    const first = await main.js('__danceQAActor.dancePlayer.variant');
    await launch();
    await main.wait("__danceQAActor.behavior?.id==='dance' && __danceQAActor.dancePlayer.celIndex>=8");
    const next = await main.js('__danceQAActor.dancePlayer.variant');
    assert(next && first !== next, 'Dance tap did not switch clips');
    await main.click('Calm');
    console.log('PASS two complete shuffles, cancellation and live switch', first, next);
  }
  if(stress&&!tailOnly){
    await enter('Seraphina');
    const launch=async()=>{await main.click('Activities');await main.click('Dance');};
    await measure(main,'seraphina','resize-seraphina',launch,true);
    await measure(main,'seraphina','repeat-seraphina',launch);
  }
  for(const [name,character] of (tailOnly||seraphinaOnly?[]:variants?[['Crimson','gothic_red'],['Demon Queen','demon_queen']]:stress?[['Crimson','gothic_red'],['Demon Queen','demon_queen']]:[['Seraphina','seraphina'],['Crimson','gothic_red'],['Demon Queen','demon_queen']])){
    if(modelsOnly && character==='demon_queen') break;
    await enter(name);
    await measure(main,character,character,async()=>{await main.click('Activities');await main.click('Dance');});
  }
  if(!modelsOnly&&!variants){
    // Verify the original reaction path and the floating dance when enabled.
    await enter('Seraphina');
    await main.click('Activities');await main.wait("!!document.querySelector('[data-reaction=\"greeting\"]')");
    await main.js("document.querySelector('[data-reaction=\"greeting\"]').click()");
    await main.wait("__danceQAActor.reactionPlayer?.active?.id==='greeting'");
    await sleep(800);await capture(main,'seraphina-original-reaction');await main.click('Calm');
    const floating=await main.js("Capacitor.Plugins.AssistantNative.status?.() || null").catch(()=>null);
    if(floating?.overlayEnabled){
      shell('shell','am','start','-a','android.intent.action.MAIN','-c','android.intent.category.HOME');
      overlay=await connect(await findTarget(t=>t.url.includes('/public/overlay.html')));
      await overlay.wait("typeof actor!=='undefined'&&actor.modelKey==='seraphina'&&!!actor.sprites.get('idle')");
      await measure(overlay,'seraphina','floating-seraphina',()=>main.js("Capacitor.Plugins.AssistantNative.floatingReaction({character:'seraphina',command:'dance',duration:10,intensity:1,explicit:true})"));
    }
  }
} finally {
  if(overlay){try{await overlay.js("window.floatingReaction('cancel',1,1,true)");await removeInstrumentation(overlay);}catch{}overlay.ws.close();shell('shell','am','start','-n','com.vantalum.animebuddy/.MainActivity');}
  if(main){try{if(seraphinaOnly){if(initialMode==="Playful")await main.click("Playful");}else if(initialCharacter){await enter(initialCharacter);if(initialMode==='Playful')await main.click('Playful');}}catch{}try{await removeInstrumentation(main);}catch{}main.ws.close();}
  try{shell('forward','--remove',`tcp:${port}`)}catch{}
}
