(function(root){
 'use strict';
 const config=root.WAIFU_CLOUD_CONFIG;
 function stored(mode,key,value){return new Promise((resolve,reject)=>{const request=indexedDB.open('waifu_private_auth',1);request.onupgradeneeded=()=>request.result.createObjectStore('session');request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result,tx=db.transaction('session',mode),s=tx.objectStore('session');const r=mode==='readonly'?s.get(key):value===null?s.delete(key):s.put(value,key);let result=null;r.onsuccess=()=>{result=r.result??null;};tx.oncomplete=()=>{db.close();resolve(result);};tx.onerror=()=>{db.close();reject(tx.error);};};});}
 const client=WAIFU_AUTH_VENDOR.createClient(config.url,config.publishableKey,{auth:{storage:{getItem:k=>stored('readonly',k),setItem:(k,v)=>stored('readwrite',k,v),removeItem:k=>stored('readwrite',k,null)},persistSession:true,autoRefreshToken:false,detectSessionInUrl:false,flowType:'pkce'},global:{fetch:(url,init)=>fetch(url,{...init,signal:AbortSignal.timeout(15000)})}});
 let refreshing=null;
 async function refreshSession(){
  refreshing??=client.auth.refreshSession().finally(()=>{refreshing=null;});
  const {data,error}=await refreshing;
  if(error)throw error;
  return data.session;
 }
 async function session(){
  const {data,error}=await client.auth.getSession();
  if(error)throw error;
  if(data.session&&data.session.expires_at*1000<Date.now()+60000)return refreshSession();
  return data.session;
 }
 const fields=['name','crimsonAddress','activeModel','renderMode','sizePx','opacity','microMotion','bodyPhysics','physicsStrength','chestBounce','depth25D','autoStroll','interactionFrequency','cursorFollow','showBubbles','poseMode','motionQuotes'];
 const filter=s=>Object.fromEntries(fields.filter(k=>Object.hasOwn(s||{},k)).map(k=>[k,s[k]]));
 const checked=r=>{if(r.error)throw r.error;return r.data;};
 async function profile(user){checked(await client.from('profiles').upsert({id:user.id,display_name:String(user.user_metadata?.full_name||'').slice(0,60)},{onConflict:'id',ignoreDuplicates:true}));}
 function signInRequired() {
  return Object.assign(Error('Sign in again to resume voice.'),{code:'AUTH_REQUIRED'});
 }
 async function voiceToken(msg,current){
  if(!current||current.user.id!==msg.expectedUserId)throw signInRequired();
  const requestToken=accessToken=>fetch(config.url+'/functions/v1/companion-voice',{
   method:'POST',
   headers:{apikey:config.publishableKey,Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},
   body:JSON.stringify({character:msg.character,motionVersion:msg.motionVersion,liveModel:msg.liveModel,resumptionHandle:msg.resumptionHandle,
    journalVersion:msg.journalVersion,journalReconnect:msg.journalReconnect,
    crimsonAddress:msg.character==='gothic_red' ? msg.crimsonAddress : undefined}),
   signal:AbortSignal.timeout(26000)
  });
  const parse=response=>response.json().catch(()=>null);
  let response=await requestToken(current.access_token);
  let body=await parse(response);
  if(response.status===401&&(!body?.code||body.code==='AUTH_REQUIRED')){
   // Another request may have refreshed the session while this token was being rejected.
   const latest=checked(await client.auth.getSession()).session;
   if(latest?.user.id!==current.user.id)throw signInRequired();
   let renewed;
   try { renewed=latest.access_token===current.access_token?await refreshSession():latest; }
   catch(error){
    if(error.name==='AuthSessionMissingError'||error.status===400||error.status===401||error.status===403)throw signInRequired();
    throw Object.assign(Error('Sign-in service is temporarily unavailable.'),{code:'AUTH_UNAVAILABLE'});
   }
   if(renewed?.user.id!==current.user.id)throw signInRequired();
   response=await requestToken(renewed.access_token);
   body=await parse(response);
   if(response.status===401)throw signInRequired();
  }
  if(!response.ok||!body){
   const retryAfter=Number(response.headers.get('Retry-After'));
   throw Object.assign(Error(body?.error||'Voice service unavailable.'),{
    code:body?.code||(response.status===429?'PROVIDER_LIMIT':'VOICE_UNAVAILABLE'),
    retryAfter:Number.isFinite(retryAfter)&&retryAfter>0?retryAfter:undefined,
    requestId:body?.requestId
   });
  }
  return {ok:true,...body};
 }
 root.WAIFU_CLOUD={async handle(msg){
  if(msg.type==='CLOUD_SIGN_IN'||msg.type==='CLOUD_SIGN_UP'){
   if(typeof msg.email!=='string'||typeof msg.password!=='string'||msg.email.length>254||msg.password.length>128)throw Error('Enter a valid email and password');
   if(msg.type==='CLOUD_SIGN_UP'&&msg.password.length<6)throw Error('Use at least 6 characters for a new password');
   const email=msg.email.trim();
   if(msg.type==='CLOUD_SIGN_UP'&&email.toLowerCase()==='test@gmail.com'){
    throw Error('Supabase blocks signup with test@gmail.com. Enter an email address you own to create your account.');
   }
   const result=await (msg.type==='CLOUD_SIGN_IN'?client.auth.signInWithPassword({email,password:msg.password}):client.auth.signUp({email,password:msg.password,options:{emailRedirectTo:config.url+'/functions/v1/auth-complete'}}));
   if(msg.type==='CLOUD_SIGN_UP'&&result.error?.code==='email_address_invalid'){
    throw Error('Supabase rejected this email address. Use a real inbox you own. If that address is valid, contact support with error code email_address_invalid.');
   }
   const data=checked(result);
   let profileWarning=false;
   if(data.session)await profile(data.user).catch(()=>{profileWarning=true;});
   return{ok:true,confirmationRequired:!data.session,profileWarning};
  }
  if(msg.type==='CLOUD_GOOGLE'){
   const redirectTo=chrome.identity.getRedirectURL('supabase');const data=checked(await client.auth.signInWithOAuth({provider:'google',options:{redirectTo,skipBrowserRedirect:true}}));
   const result=await chrome.identity.launchWebAuthFlow({url:data.url,interactive:true});if(!result)throw Error('Sign-in cancelled');
   const url=new URL(result);if(url.origin!==new URL(redirectTo).origin||url.pathname!==new URL(redirectTo).pathname)throw Error('Invalid sign-in redirect');
   const code=url.searchParams.get('code');if(!code)throw Error(url.searchParams.get('error_description')||'Sign-in did not complete');
   const auth=checked(await client.auth.exchangeCodeForSession(code));await profile(auth.user);return{ok:true};
  }
  if(msg.type==='CLOUD_SIGN_OUT'){checked(await client.auth.signOut({scope:'local'}));return{ok:true};}
  if(msg.type==='CLOUD_VOICE_TOKEN'){
   let current;
   try { current=await session(); }
   catch(error){
    if(error.name==='AuthSessionMissingError'||error.status===400||error.status===401||error.status===403)throw signInRequired();
    throw Object.assign(Error('Sign-in service is temporarily unavailable.'),{code:'AUTH_UNAVAILABLE'});
   }
   return voiceToken(msg,current);
  }
  const current=await session();
  if(msg.type==='CLOUD_STATUS')return{ok:true,user:current?{id:current.user.id,email:current.user.email}:null};
  if(!current)throw Error('Sign in first');
  if (msg.type === 'CLOUD_MEMORY_GET') {
   const row = checked(await client.from('companion_memory')
    .select('notes,recap,recap_expires_at').eq('user_id', current.user.id).maybeSingle());
   return {ok:true, userId:current.user.id, enabled:Boolean(row), notes:row?.notes || '',
    recap:Date.parse(row?.recap_expires_at) > Date.now() ? row.recap : ''};
  }
  if (msg.type === 'CLOUD_MEMORY_SAVE') {
   if (msg.expectedUserId !== current.user.id) throw Error('Your account changed. Reopen memory settings.');
   const memory = client.from('companion_memory');
   if (msg.enabled !== true) {
    checked(await memory.delete().eq('user_id', current.user.id));
   } else {
    if (typeof msg.notes !== 'string' || typeof msg.recap !== 'string') throw Error('Invalid memory notes');
    const notes = msg.notes.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const recap = msg.recap.trim();
    if (notes.length > 12 || notes.some(line => [...line].length > 160) || [...recap].length > 320) {
     throw Error('Use up to 12 notes of 160 characters each and a recap up to 320 characters.');
    }
    checked(await memory.upsert({user_id:current.user.id, notes:notes.join('\n'), recap,
     recap_expires_at:new Date(Date.now() + 7 * 86400000).toISOString()},{onConflict:'user_id'}));
   }
   return {ok:true};
  }
  if(msg.type==='CLOUD_PUSH'){
   const {settings}=await chrome.storage.local.get('settings');checked(await client.from('companion_preferences').upsert({user_id:current.user.id,settings:filter(settings)},{onConflict:'user_id'}));return{ok:true};
  }
  if(msg.type==='CLOUD_PULL'){
   const row=checked(await client.from('companion_preferences').select('settings').eq('user_id',current.user.id).maybeSingle());if(!row)throw Error('No saved settings yet');
   await updateSettings(filter(row.settings));return{ok:true};
  }
  if(msg.type==='CLOUD_CLEAR_HISTORY'){checked(await client.from('conversations').delete().eq('user_id',current.user.id));return{ok:true};}
  if(msg.type==='CLOUD_JOURNAL_LOOKUP'){
   const response=await fetch(config.url+'/functions/v1/buddy-journal',{
    method:'POST',
    headers:{apikey:config.publishableKey,Authorization:'Bearer '+current.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({action:'lookup',character:msg.character,query:String(msg.query||'').slice(0,100)}),
    signal:AbortSignal.timeout(4000)
   });
   const body=await response.json().catch(()=>null);
   if(!response.ok||!body)return{ok:false,match:null,error:body?.error||'Journal lookup unavailable'};
   return{ok:true,match:body.match??null};
  }
  if(msg.type==='CLOUD_JOURNAL_MARK_HEARD'){
   const response=await fetch(config.url+'/functions/v1/buddy-journal',{
    method:'POST',
    headers:{apikey:config.publishableKey,Authorization:'Bearer '+current.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({action:'markHeard',character:msg.character,entryDate:msg.entryDate}),
    signal:AbortSignal.timeout(4000)
   });
   const body=await response.json().catch(()=>null);
   if(!response.ok||!body)return{ok:false,marked:false};
   return{ok:true,marked:Boolean(body.marked)};
  }
  throw Error('Unknown cloud action');
 }};
})(globalThis);
