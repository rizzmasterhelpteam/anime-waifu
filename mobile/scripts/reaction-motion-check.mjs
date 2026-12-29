// Render the production 2D reaction runtime from source in a disposable browser.
// This is a visual/source QA test: it does not build or install an Android APK,
// contact voice APIs, or use the user's browser profile.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const mobile=fileURLToPath(new URL('../',import.meta.url)),repo=path.dirname(mobile.replace(/[\\/]$/,''));
const chrome=process.env.CHROME_PATH||path.join(process.env.LOCALAPPDATA,'ms-playwright/chromium-1248/chrome-win64/chrome.exe');
const output=path.join(mobile,'qa/reactions/smooth');await mkdir(output,{recursive:true});
const page=`<!doctype html><meta charset=utf-8><style>body{background:#302b36;color:white}</style><script>window.chrome={runtime:{getURL:p=>new URL(p,location.href).href}};</script><script src=/runtime/shared/defaults.js></script><script src=/runtime/shared/dance-player.js></script><script src=/runtime/content/animator.js></script><script src=/reaction-poses.js></script><script src=/touch-interactions.js></script><script src=/touch-poses.js></script>`;
const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost').pathname;
    if(url==='/'){res.setHeader('Content-Type','text/html');res.end(page);return;}
    let file=url.startsWith('/runtime/')?path.join(repo,url.slice(9)):url.startsWith('/assets/reactions/')||url.startsWith('/assets/touch-poses/')||url.startsWith('/assets/reaction-motion/')?path.join(mobile,url.slice(1)):url.startsWith('/assets/')?path.join(repo,url.slice(1)):path.join(mobile,'public',url.slice(1));
    if(!file.startsWith(repo+path.sep))throw Error('Path unavailable');
    const data=await readFile(file);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.json':'application/json','.png':'image/png','.webp':'image/webp'})[path.extname(file)]||'application/octet-stream');res.end(data);
  }catch{res.statusCode=404;res.end('Not found');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const profile=await mkdtemp(path.join(tmpdir(),'assistant-reaction-qa-'));
const child=spawn(chrome,['--headless','--disable-gpu','--no-first-run','--remote-debugging-port=0',`--user-data-dir=${profile}`,`http://127.0.0.1:${server.address().port}/`],{stdio:'ignore',windowsHide:true});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let ws;
try{
  let port;for(let i=0;i<80&&!port;i++){try{port=Number((await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);}catch{await sleep(100);}}
  assert(port,'Temporary Chromium did not start');
  const tabs=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const tab=tabs.find(t=>t.url===`http://127.0.0.1:${server.address().port}/`)||tabs.find(t=>t.type==='page');assert(tab);
  ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  let seq=0;const pending=new Map();
  ws.onmessage=e=>{const m=JSON.parse(e.data),p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
  function call(method,params){return new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});}
  async function js(expression){const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value;}
  await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
  for(let i=0;i<80;i++){if(await js('!!window.WAIFU_TOUCH?.TouchPosePlayer').catch(()=>false))break;await sleep(100);}
  assert(await js('!!window.WAIFU_TOUCH?.TouchPosePlayer'),await js('JSON.stringify({url:location.href,body:document.body?.innerText,scripts:[...document.scripts].map(s=>s.src)})'));
  const results=[];
  for(const character of ['seraphina','gothic_red','demon_queen']){
    const result=await js(`(async()=>{
      const character=${JSON.stringify(character)},queen=character==='demon_queen';
      const r=new WAIFU_REACTIONS.ReactionPlayer(character),t=new WAIFU_TOUCH.TouchPosePlayer(character);
      const canvas=document.createElement('canvas'); document.body.append(canvas);
      const a=new WaifuMeshAnimator(canvas,{modelKey:character,aspect:queen?1.15:460/600,height:220,reactionPlayer:r,touchPlayer:t,stableMotion:true,depth25D:false,physicsEnabled:false});
      if(!(await r.prepare())||!(await t.prepare()))throw Error('Atlas unavailable');await a.preloadAll();a.setConversationMode(true);a.stopLoop();a.nextBlinkAt=Infinity;
      const actions=[...WAIFU_REACTIONS.ids.map(id=>[r,id]),...WAIFU_TOUCH.ids.filter(id=>!['drag','release'].includes(id)).map(id=>[t,id]),...(queen?[[r,'staff_slam']]:[])];
      const samples=[0,130,320,650,1100,1650,2100,2400],cw=queen?160:126,ch=170;
      const sheet=document.createElement('canvas');sheet.width=cw*samples.length;sheet.height=(actions.length+2)*ch;
      const s=sheet.getContext('2d');s.fillStyle='#35303b';s.fillRect(0,0,sheet.width,sheet.height);s.font='12px Arial';s.fillStyle='white';
      let frames=0,warped=0,missing=0,allMotion=[];const stage=a.registrationStage().height;
      function capture(row,col,label){s.fillText(label,col*cw+4,row*ch+12);s.drawImage(canvas,col*cw+2,row*ch+16,cw-4,ch-18);}
      function render(now){a.renderFrame(now);frames++;const g=a.touchGeometry;if(!g){missing++;return;}if(Math.abs(g.h-stage)>.01||Math.abs(Math.abs(g.sx)-1)>.001||Math.abs(g.sy-1)>.001)warped++;}
      for(const [row,[p,id]] of actions.entries()){
        r.cancel();t.cancel();if(!await p.loadMotion(id))throw Error('Missing motion strip: '+id);
        const start=performance.now();a.lastFrameTime=start;a.setMouthOpen(.55);
        if(!p.play(id,{duration:2.4},start))throw Error('Reaction failed: '+id);
        let col=0,indices=[];for(let time=0;time<=3600&&(p.active||col<samples.length);time+=1000/60){render(start+time);const i=p.active?.motionIndex;if(i!==undefined&&indices.at(-1)!==i)indices.push(i);if(col<samples.length&&time>=samples[col]){capture(row,col,(col===0?id:samples[col]+'ms'));col++;}}
        if(indices.length<13||new Set(indices).size!==(id==='staff_slam'?17:13)||indices.some((v,i)=>i&&Math.abs(v-indices[i-1])!==1)||indices.at(-1)!==(id==='staff_slam'?16:0))throw Error('Incomplete move '+character+'/'+id+': '+indices.join(','));
        allMotion.push({id,indices:indices.length});
      }
      r.cancel();t.cancel();a.setMouthOpen(0);a.speechMouthOpen=0;
      for(const [col,id] of ['smile','smirk','wink','eye_roll','proud','neutral'].entries()){
        a.setExpression('neutral',0);const start=performance.now();a.updateExpression(start+250);a.setExpression(id,1);a.lastFrameTime=start;
        for(let d=0;d<400;d+=1000/60)render(start+d);capture(actions.length,col,id);
      }
      a.setExpression('neutral',0);a.updateExpression(performance.now()+300);
      if(queen)await a.prepareDemonMotion('staffStamp');else await t.loadMotion('double_tap');
      a.playVoiceAction(queen?'staff_slam':'jump',{duration:2,intensity:1});a.stopLoop();const start=performance.now();a.lastFrameTime=start;
      let col=0;for(let time=0;time<=2000;time+=1000/60){render(start+time);if(col<samples.length&&time>=samples[col]){capture(actions.length+1,col,col===0?(queen?'staff slam':'voice jump'):samples[col]+'ms');col++;}}
      a.destroy();canvas.remove();return {frames,warped,missing,allMotion,sheet:sheet.toDataURL('image/png').split(',')[1]};
    })()`);
    assert.equal(result.warped,0,`${character}: pose scale changed`);assert.equal(result.missing,0);assert(result.frames>2000);
    await writeFile(path.join(output,`${character}.png`),Buffer.from(result.sheet,'base64'));
    results.push({character,frames:result.frames,warped:result.warped,missing:result.missing,allMotion:result.allMotion});console.log(character,result.frames,'frames rendered, every intermediate cel and exact final return verified');
  }
  for(const character of ['seraphina','gothic_red','demon_queen']){
    await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/overlay.html?character=${character}`});
    for(let i=0;i<100;i++){if(await js('typeof actor!=="undefined"&&!!actor.sprites.get("idle")&&!!window.floatingReaction').catch(()=>false))break;await sleep(100);}
    const tested=await js(`(async()=>{
      if(typeof actor==='undefined'||!actor.sprites.get('idle'))throw Error('Floating actor unavailable');
      window.floatingDrag(true);
      window.floatingDragStep(-12,0,95);
      for(let i=0;i<20;i++){
        window.floatingDragStep(i%2?-1:1,4,80);
        if(actor.walkDir!==-1 || !actor.walkTarget)throw Error('Floating walk flipped during vertical drag');
      }
      window.floatingDragStep(12,0,95);
      if(actor.walkDir!==1)throw Error('Floating walk missed an intentional turn');
      window.floatingDrag(false);
      if(actor.walkTarget || actor.dragging)throw Error('Floating walk failed to settle');
      await window.floatingReaction('expression:wink',.68,1,true);if(actor.apiExpression!=='wink')throw Error('No floating wink');
      await window.floatingReaction(${JSON.stringify(character==='demon_queen'?'motion:staff_slam':'motion:jump')},1.8,1,true);
      if(${JSON.stringify(character)}==='demon_queen'?actor.reactionPlayer?.active?.id!=='staff_slam':actor.touchPlayer?.active?.id!=='double_tap')throw Error('Wrong floating movement');
      await window.floatingReaction('cancel',1,1,true);
      if(actor.behavior||actor.voiceAction||actor.touchPlayer.active||actor.apiExpression!=='neutral')throw Error('Floating cancel left stale motion');
      return true;
    })()`);
    assert(tested);console.log(character,'floating expression, movement and cancellation verified');
  }
  await writeFile(path.join(output,'report.json'),JSON.stringify(results,null,2));
}finally{ws?.close();child.kill();server.close();}
