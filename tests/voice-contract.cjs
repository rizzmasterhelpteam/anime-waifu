const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {transformSync}=require('esbuild');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

async function endpointChecks(){
 let handler,providerConfig,authStatus=200,anonymous=false,quotaOK=true,key='server-test-key',calls=0,providerStatus;
 const logs=[];
 const source=read('supabase/functions/companion-voice/index.ts').replace(/^import .*;\r?\n/,'');
 const context={Response,Request,Headers,AbortSignal,TextDecoder,TextEncoder,Uint8Array,crypto:require('node:crypto').webcrypto,Date,JSON,Modality:{AUDIO:'AUDIO'},
  Behavior:{NON_BLOCKING:'NON_BLOCKING'},StartSensitivity:{START_SENSITIVITY_LOW:'START_SENSITIVITY_LOW'},EndSensitivity:{END_SENSITIVITY_LOW:'END_SENSITIVITY_LOW'},
  ActivityHandling:{NO_INTERRUPTION:'NO_INTERRUPTION'},
  Deno:{env:{get:n=>({SUPABASE_URL:'https://test.invalid',SUPABASE_ANON_KEY:'public',SUPABASE_SERVICE_ROLE_KEY:'private',GEMINI_API_KEY:key})[n]},serve:fn=>handler=fn},
  console:{info:line=>logs.push(JSON.parse(line))},
  fetch:async url=>String(url).endsWith('/user')?new Response(JSON.stringify({id:'user-one',is_anonymous:anonymous}),{status:authStatus}):
   Response.json(quotaOK?{allowed:true}:{allowed:false,retry_after:456}),
  GoogleGenAI:class{constructor(){this.authTokens={create:async p=>{
   calls++;providerConfig=p.config;
   if(providerStatus)throw Object.assign(Error('private upstream message'),{status:providerStatus});
   return{name:'auth_tokens/short-lived-test'};
  }};}}
 };
 vm.runInNewContext(transformSync(source,{loader:'ts',target:'es2022'}).code,context);
 const request=(body,authorization='Bearer valid')=>handler(new Request('https://test.invalid',{method:'POST',headers:authorization?{authorization}:{},body:JSON.stringify(body)}));
 assert.equal((await request({},null)).status,401);
 authStatus=401;assert.equal((await request({character:'seraphina'})).status,401);
 authStatus=503;
 const outage=await request({character:'seraphina'});
 assert.equal(outage.status,503);
 assert.equal((await outage.json()).code,'AUTH_UNAVAILABLE');
 authStatus=200;
 anonymous=true;assert.equal((await request({character:'seraphina'})).status,403);anonymous=false;
 assert.equal((await request({character:'unknown'})).status,400);
 assert.equal((await request({character:'seraphina',extra:'x'.repeat(1200)})).status,413);
 key=undefined;assert.equal((await request({character:'seraphina'})).status,503);key='server-test-key';
 quotaOK=false;
 const limited=await request({character:'seraphina'});
 assert.equal(limited.status,429);
 assert.equal(limited.headers.get('Retry-After'),'456');
 assert.equal((await limited.json()).code,'VOICE_LIMIT');
 quotaOK=true;
 assert.equal(calls,0,'Rejected requests must not call Gemini');
 assert.equal((await request({character:'demon_queen'},'Test obsolete-code')).status,401);
 for(const character of ['seraphina','gothic_red','demon_queen']){
  const response=await request({character,model:'gemini-3.8-live-extended-thinking'});assert.equal(response.status,200);
  const result=await response.json();assert.equal(result.model,'gemini-3.8-live');assert.equal(result.token,'auth_tokens/short-lived-test');
  assert(!JSON.stringify(result).includes('server-test-key'));
  assert.equal(providerConfig.uses,1);assert.equal(providerConfig.liveConnectConstraints.model,'gemini-3.8-live');
  assert(Date.parse(providerConfig.expireTime)-Date.now()<=600000);
  assert(Date.parse(providerConfig.newSessionExpireTime)-Date.now()<=60000);
  const config=providerConfig.liveConnectConstraints.config;
  assert.equal(config.responseModalities[0],'AUDIO');assert(!config.thinkingConfig);assert(!config.outputAudioTranscription);assert(!config.inputAudioTranscription);
  assert.equal(config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,character==='gothic_red'?'Leda':'Sulafat');
  assert.equal(result.character,character);
  assert.equal(config.systemInstruction.includes('puny mortal'),character==='demon_queen');
  assert.equal((await request({character,motionVersion:1,resumptionHandle:'previous-conversation'})).status,200);
  const motionConfig=providerConfig.liveConnectConstraints.config;
  assert(motionConfig.inputAudioTranscription);
  const tool=motionConfig.tools[0].functionDeclarations[0];
  assert.equal(tool.name,'animate_companion');
  assert.equal(tool.behavior,'NON_BLOCKING');
  assert.equal(motionConfig.sessionResumption.handle,'previous-conversation');
  assert.equal(tool.parametersJsonSchema.properties.action.enum.includes('wing_flare'),character==='demon_queen');
  assert.equal((await request({character,motionVersion:2})).status,200);
  assert.equal(providerConfig.liveConnectConstraints.config.realtimeInputConfig.activityHandling,'NO_INTERRUPTION');
  assert.equal((await request({character,motionVersion:3})).status,200);
  const cue = providerConfig.liveConnectConstraints.config.tools[0].functionDeclarations[0];
  assert.equal(cue.name,'perform_companion_cue');
  assert.equal(cue.parametersJsonSchema.properties.expression.enum.includes('blush'),character!=='demon_queen');
 }
 assert.equal((await handler(new Request('https://test.invalid',{method:'OPTIONS'}))).status,204);
 providerStatus=429;
 const providerLimit=await request({character:'seraphina'});
 assert.equal(providerLimit.headers.get('Retry-After'),'60');
 assert.equal((await providerLimit.json()).code,'PROVIDER_LIMIT');
 assert(logs.every(entry=>entry.requestId&&entry.stage&&Number.isFinite(entry.durationMs)));
 assert(!JSON.stringify(logs).includes('short-lived-test'));
}

async function backgroundVoiceChecks() {
 const session={};
 const alarms=[];
 let doc=false, created=0, stopped=0, permissionWindows=0, owner;
 let releaseAccount;
 const chrome={
  alarms:{onAlarm:{addListener(fn){alarms.push(fn);}},async create(){},async clear(){}},
  runtime:{
   id:'fixture', getURL:path=>'chrome-extension://fixture/'+path,
   async getContexts(){return doc?[{}]:[];},
   async sendMessage(msg){
    if(msg.type==='WAIFU_VOICE_STATUS')return;
    if(!doc)throw Error('No receiver');
    if(msg.action==='stop'){stopped++;owner=null;}
    if(msg.action==='start')owner={intentId:msg.intentId,character:msg.character};
    return {ok:true, ...owner};
   }
  },
  storage:{
   local:{async get(){return {settings:{activeModel:'demon_queen'}};}},
   session:{async get(){return {...session};},async set(values){Object.assign(session,values);},async remove(key){delete session[key];}}
  },
  tabs:{
   async get(id){return {id,windowId:21,url:'chrome-extension://fixture/popup/voice-permission.html'};},
   async remove(){permissionWindows--;}
  },
  offscreen:{
   async createDocument(options){created++;assert.equal(options.reasons[0],'USER_MEDIA');doc=true;},
   async closeDocument(){doc=false;owner=null;}
  },
  windows:{
   async create(options){
    permissionWindows++;
    assert.equal(options.type,'normal');
    assert.match(options.url,/voice-permission\.html$/);
    return{id:21,tabs:[{id:22}]};
   },
   async update(){}
  }
 };
 const ctx=vm.createContext({chrome,crypto:require('node:crypto').webcrypto,setTimeout,clearTimeout});
 vm.runInContext(read('shared/voice-coordinator.js'),ctx);
 const voice=ctx.createWaifuVoiceCoordinator({
  chrome,broadcastToTabs:async()=>{},
  getAccount:()=>new Promise(resolve=>{releaseAccount=()=>resolve({id:'account'});})
 });
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 const source={id:chrome.runtime.id,url:'chrome-extension://fixture/popup/voice.html'};
 const helper={id:chrome.runtime.id,url:'chrome-extension://fixture/popup/voice-permission.html',tab:{id:22}};
 const [first,duplicate]=await Promise.all([voice.control('start'),voice.control('start')]);
 assert.equal(first.intentId,duplicate.intentId);
 assert.equal((await voice.status()).state,'starting');
 await tick();
 await voice.control('stop');
 releaseAccount();
 await tick();
 assert.equal(created,0,'Stopping before authentication must prevent capture');
 assert.equal((await voice.status()).state,'off');

 const next=await voice.control('start');
 await tick();
 releaseAccount();
 await tick();
 assert.equal(created,1);
 assert.equal(owner.character,'demon_queen');
 const report=details=>voice.acceptStatus({...owner,...details},source);
 await report({state:'permission',notice:'Allow microphone'});
 assert.equal(permissionWindows,0,'Neither recovery nor start may open microphone setup');
 alarms[0]({name:'waifu-voice-recovery'});
 await tick();
 assert.equal(created,1);
 await voice.control('allowMic');
 await voice.control('allowMic');
 assert.equal(permissionWindows,1,'Only one permission window may open for an intent');
 assert.equal((await voice.permissionGranted({...helper,tab:{id:99}})).ok,false);
 assert.equal((await voice.permissionGranted(helper)).state,'starting');
 await tick();
 await report({state:'starting',micReady:true});
 assert.equal(permissionWindows,0);
 await report({state:'on',micReady:true});
 assert.equal((await voice.status()).state,'on');
 assert.equal((await voice.authorize(owner,source)).userId,'account');
 doc=false;
 owner=null;
 alarms[0]({name:'waifu-voice-recovery'});
 await tick();
 assert.equal(created,2,'Recover a lost document while the call remains requested');
 await voice.control('stop');
 assert.equal(stopped,1);
 await voice.acceptStatus({state:'on',intentId:next.intentId,character:'demon_queen'},source);
 assert.equal((await voice.status()).state,'off','A stale audio status must not bring back a stopped call');
}

async function voiceAuthRefreshChecks(){
 let refreshes=0;
 const requests=[];
 const user={id:'voice-user'};
 let current={user,access_token:'stale',expires_at:Date.now()/1000+3600};
 const context={
  WAIFU_CLOUD_CONFIG:{url:'https://test.invalid',publishableKey:'public'},
  WAIFU_AUTH_VENDOR:{createClient(){return{auth:{
   async getSession(){return{data:{session:current}};},
   async refreshSession(){refreshes++;current={...current,access_token:'renewed'};return{data:{session:current}};}
  }};}},
  async fetch(url,options){
   requests.push(options.headers.Authorization);
   return options.headers.Authorization==='Bearer renewed'
    ?Response.json({token:'temporary'})
    :Response.json({error:'Session expired or invalid'},{status:401});
  },
  AbortSignal
 };
 vm.runInNewContext(read('shared/cloud-service.js'),context);
 const result=await context.WAIFU_CLOUD.handle({type:'CLOUD_VOICE_TOKEN',character:'seraphina',expectedUserId:user.id});
 assert.equal(result.token,'temporary');
 assert.equal(refreshes,1,'A rejected session should be refreshed once');
 assert.deepEqual(requests,['Bearer stale','Bearer renewed']);
}

async function audioAndCallChecks(){
 let tracksStopped=0,playbackStopped=0,socket,clock=0,voiceListener,permission='prompt';
 let capture,releaseMotion,stallMotion=false,micRequests=0,releaseMicrophone;
 const timers=new Map(),tokenRequests=[],avatarCues=[];
 const track={enabled:true,readyState:'live',addEventListener(){},stop(){tracksStopped++;}},stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
 let audio, lastSource;
 class AudioContext{constructor(){audio=this;this.state='running';this.sampleRate=16000;this.currentTime=0;this.destination={};this.audioWorklet={addModule:async()=>{}};}
  async resume(){} async close(){}createMediaStreamSource(){return{connect(){},disconnect(){}};}createBuffer(){return{copyToChannel(){},duration:0.02};}
  createAnalyser(){return{connect(){},getFloatTimeDomainData(){}};}
  createBufferSource(){return lastSource={connect(){},disconnect(){},start(){},stop(){playbackStopped++;}};}}
 class WebSocket{static OPEN=1;constructor(url){socket=this;this.url=url;this.readyState=1;this.bufferedAmount=0;this.sent=[];}send(s){this.sent.push(JSON.parse(s));}close(){this.readyState=3;}}
 const context={window:{addEventListener(){}},navigator:{permissions:{query:async()=>({state:'prompt'})},mediaDevices:{getUserMedia:async()=>{
  micRequests++;
  if(permission==='pending')return new Promise(resolve=>{releaseMicrophone=()=>resolve(stream);});
  if(permission!=='granted')throw Object.assign(Error('Microphone denied'),{name:'NotAllowedError'});
  return stream;
 }}},AudioContext,AudioWorkletNode:class{constructor(){this.port={};capture=this;}connect(){}disconnect(){}},WebSocket,
  chrome:{runtime:{id:'test',onMessage:{addListener(fn){voiceListener=fn;}},getURL:p=>'chrome-extension://test/'+p,sendMessage:async m=>m.type==='CLOUD_STATUS'?{ok:true,user:{email:'test'}}:{ok:true,token:'temporary',model:'gemini-3.8-live',expiresAt:new Date(Date.now()+600000).toISOString()}}},
  setTimeout:(fn,delay)=>{const id=++clock;timers.set(id,{fn,delay});return id;},
  clearTimeout:id=>timers.delete(id),setInterval:()=>++clock,clearInterval(){},Date,JSON,Math,Number,Float32Array,Uint8Array,DataView,Set,Promise,encodeURIComponent,
  btoa:s=>Buffer.from(s,'binary').toString('base64'),atob:s=>Buffer.from(s,'base64').toString('binary')};
 vm.runInNewContext(read('popup/voice-audio.js'),context);
 const runtimeMessage=context.chrome.runtime.sendMessage;
 context.chrome.runtime.sendMessage=async msg=>{
  if(msg.type==='CLOUD_VOICE_TOKEN')tokenRequests.push(msg);
  if(msg.selectTarget)return {ok:true,tabId:42};
  if(msg.expression)avatarCues.push(msg);
  if(stallMotion&&msg.type==='WAIFU_AI_ACTION'&&msg.action){
   return new Promise(resolve=>{releaseMotion=()=>resolve({ok:true});});
  }
  return runtimeMessage(msg);
 };
 const codec=context.WAIFU_VOICE_AUDIO;
 const samples=new Float32Array([-2,-1,-0.5,0,0.5,1,2]);const decoded=codec.decodePCM(codec.encodePCM(samples));
 assert.equal(decoded[0],-1);assert(Math.abs(decoded[4]-.5)<.0001);assert(decoded[6]>.999);
 vm.runInNewContext(read('popup/voice.js'),context);
 const command=(action,character='gothic_red')=>{let result;voiceListener({type:'WAIFU_OFFSCREEN_VOICE',action,intentId:'call-test',character},{id:'test'},r=>{result=r;});return result;};
 command('start');
 await new Promise(r=>setImmediate(r));
 assert.equal(command('status').state,'permission');
 assert.equal(socket,undefined,'A missing mic permission must not open a voice connection');
 permission='pending';
 command('start');
 command('characterChanged','demon_queen');
 assert.equal(micRequests,2,'A character change must reuse the pending microphone request');
 releaseMicrophone();
 await new Promise(r=>setImmediate(r));
 assert(socket.url.includes('Constrained?access_token=temporary'));
 socket.onopen();assert.equal(socket.sent[0].setup.model,'models/gemini-3.8-live');
 const receive=async body=>{socket.onmessage({data:JSON.stringify(body)});await new Promise(r=>setImmediate(r));};
 await receive({setupComplete:{}});assert.equal(command('status').state,'on');
 assert.match(socket.sent[1].clientContent.turns[0].parts[0].text,/puny mortal/);
 assert.equal(socket.sent[1].clientContent.turnComplete,true);
 assert([...timers.values()].some(timer=>timer.delay>550000&&timer.delay<556000),'Renew before token expiry');
 const callMotion=async action=>{
  await receive({toolCall:{functionCalls:[{id:action,name:'animate_companion',args:{action}}]}});
  return socket.sent.at(-1).toolResponse.functionResponses[0].response.played;
 };
 assert.equal(await callMotion('jump'),false,'An unrequested jump must be rejected');
 await receive({serverContent:{inputTranscription:{text:'Jump timing is tricky.',finished:true}}});
 assert.equal(await callMotion('jump'),false,'Mentioning a jump is not a request');
 await receive({serverContent:{inputTranscription:{text:"Don't jump.",finished:true}}});
 assert.equal(await callMotion('jump'),false,'A negative request must be rejected');
 await receive({serverContent:{inputTranscription:{text:'Could you jump?',finished:true}}});
 assert.equal(await callMotion('jump'),true,'A spoken request can trigger a jump');
 assert.equal(await callMotion('jump'),false,'One request may only trigger one gesture');
 await receive({serverContent:{turnComplete:true}});
 assert.equal(await callMotion('tilt'),true,'A conversational gesture can play without a direct request');
 await receive({serverContent:{turnComplete:true}});
 await receive({serverContent:{inputTranscription:{text:'ジャンプしてください。',finished:true}}});
 assert.equal(await callMotion('jump'),true);
 await receive({serverContent:{turnComplete:true}});
 await receive({serverContent:{inputTranscription:{text:'कृपया कूदिए।',finished:true}}});
 assert.equal(await callMotion('jump'),true);
 await receive({serverContent:{turnComplete:true}});
 await receive({toolCall:{functionCalls:[{id:'face',name:'perform_companion_cue',args:{action:'tilt',expression:'proud'}}]}});
 assert.equal(avatarCues.length,0);
 await receive({serverContent:{modelTurn:{parts:[{inlineData:{mimeType:'audio/pcm;rate=24000',data:codec.encodePCM(new Float32Array(480))}}]}}});
 const scheduledCue=[...timers.values()].find(timer=>timer.delay===15);
 assert(scheduledCue,'Schedule the combined cue at the PCM source start');
 scheduledCue.fn();
 await new Promise(r=>setImmediate(r));
 assert.equal(avatarCues[0].expression,'proud');
 assert.equal(avatarCues[0].action,'tilt');
 assert.equal(avatarCues[0].targetTabId,42);
 lastSource.onended();
 socket.bufferedAmount=160000;
 capture.port.onmessage({data:new Float32Array(1600)});
 assert.equal(socket.readyState,1,'Brief microphone congestion must preserve the connection');
 socket.bufferedAmount=0;
 await receive({serverContent:{turnComplete:true}});
 stallMotion=true;
 await receive({toolCall:{functionCalls:[{id:'slow',name:'animate_companion',args:{action:'nod'}}]}});
 assert(releaseMotion,'The slow gesture request must be in flight');
 await receive({serverContent:{modelTurn:{parts:[{inlineData:{mimeType:'audio/pcm;rate=24000',data:codec.encodePCM(new Float32Array(480))}}]}}});
 const inputFrames=()=>socket.sent.filter(packet=>packet.realtimeInput);
 const beforeEcho=inputFrames().length;
 capture.port.onmessage({data:new Float32Array(800).fill(.01)});
 assert.equal(inputFrames().length,beforeEcho+1);
 assert(codec.decodePCM(inputFrames().at(-1).realtimeInput.audio.data).every(sample=>sample===0),'Faint playback echo must be replaced with silence');
 await receive({serverContent:{interrupted:true}});
 assert.equal(playbackStopped,0,'An interruption without speech must preserve the buffered reply');
 const speech=new Float32Array(800).fill(.08);
 capture.port.onmessage({data:speech});
 assert.equal(inputFrames().length,beforeEcho+1,'A single loud transient must not interrupt a reply');
 capture.port.onmessage({data:speech});
 assert.equal(inputFrames().length,beforeEcho+3,'Sustained speech must include the first qualifying frame');
 await receive({serverContent:{interrupted:true}});assert.equal(playbackStopped,1,'Barge-in must clear queued audio');
 await receive({toolCallCancellation:{ids:['slow']}});
 releaseMotion();await new Promise(r=>setImmediate(r));
 assert(!socket.sent.some(packet=>packet.toolResponse?.functionResponses.some(response=>response.id==='slow')),
  'A cancelled motion must not send a late Gemini tool response');
 await receive({sessionResumptionUpdate:{resumable:true,newHandle:'resume-test'}});
 await receive({serverContent:{modelTurn:{parts:[{inlineData:{mimeType:'audio/pcm;rate=24000',data:codec.encodePCM(new Float32Array(480))}}]}}});
 const previousSocket=socket;
 const queued=codec.encodePCM(new Float32Array(480));
 previousSocket.onmessage({data:{async text(){await new Promise(r=>setImmediate(r));return JSON.stringify({
  serverContent:{modelTurn:{parts:[{inlineData:{mimeType:'audio/pcm;rate=24000',data:queued}}]}}
 });}}});
 previousSocket.close();
 previousSocket.onclose({code:1006});
 assert.equal(playbackStopped,1,'Disconnecting must let queued audio play out');
 const runTimer=predicate=>{
  const entry=[...timers].find(([,timer])=>predicate(timer.delay));
  assert(entry,'Expected pending reconnect timer');
  timers.delete(entry[0]);entry[1].fn();
 };
 await new Promise(r=>setImmediate(r));
 await new Promise(r=>setImmediate(r));
 runTimer(delay=>delay===1000);
 await new Promise(r=>setImmediate(r));
 assert.notEqual(socket,previousSocket);
 assert.equal(tokenRequests.at(-1).resumptionHandle,'resume-test');
 assert.equal(tokenRequests.at(-1).motionVersion,3);
 assert.equal(command('status').state,'reconnecting');
 assert.equal(micRequests,2,'A network reconnect must not request microphone permission');
 await receive({setupComplete:{}});
 assert(!socket.sent.some(packet=>packet.clientContent),'A reconnect must not greet again');
 await receive({sessionResumptionUpdate:{resumable:true,newHandle:'go-away-test'}});
 const rolling=socket;
 audio.currentTime=10;
 const requestsBefore=tokenRequests.length;
 await receive({goAway:{timeLeft:'30s'}});
 assert.equal(tokenRequests.length,requestsBefore+1,'GoAway must start renewing immediately');
 assert.notEqual(socket,rolling);
 assert.equal(tokenRequests.at(-1).resumptionHandle,'go-away-test');
 assert.equal(playbackStopped,1,'Renewal keeps buffered audio queued');
 await receive({setupComplete:{}});
 await receive({sessionResumptionUpdate:{resumable:true,newHandle:'bad-handle'}});
 socket.close();
 socket.onclose({code:1007});
 await new Promise(r=>setImmediate(r));
 runTimer(delay=>delay===2000);
 await new Promise(r=>setImmediate(r));
 assert.equal(tokenRequests.at(-1).resumptionHandle,null,'An invalid connection must retry with a fresh Gemini session');
 assert.equal(command('stop').state,'off');assert.equal(tracksStopped,1);assert.equal(socket.readyState,3);
}

(async()=>{await endpointChecks();await backgroundVoiceChecks();await voiceAuthRefreshChecks();await audioAndCallChecks();console.log('Voice checks passed: background start/stop, permission recovery, auth refresh, model lock, auth/quota rejection, PCM playback, interruption and microphone cleanup.');})().catch(e=>{console.error(e);process.exitCode=1;});
