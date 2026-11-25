(function(){
 'use strict';
 const details=document.getElementById('cloud-account'),status=document.getElementById('cloud-status'),email=document.getElementById('cloud-email'),password=document.getElementById('cloud-password'),signed=document.getElementById('cloud-signed');
 let busy=false;
 async function send(type,extra={}){const r=await chrome.runtime.sendMessage({type,...extra});if(!r?.ok)throw Error(r?.error||'Could not connect');return r;}
 const voiceToggle=document.getElementById('voice-toggle'),voiceFeedback=document.getElementById('voice-feedback');
 const voiceLabel=document.getElementById('voice-toggle-label');
 const voiceCancel=document.getElementById('voice-cancel');
 let voiceRevision=-1;
 let voiceAction='start';
 function renderVoice({state='off',notice='',revision=0,retryAt}={}){
  if(revision<voiceRevision)return;
  voiceRevision=revision;
  const active=state==='on'||state==='reconnecting';
  voiceAction=state==='permission'?'allowMic':state==='blocked'?'retry':state==='off'?'start':'stop';
  voiceLabel.textContent=({
   on:'Voice on', reconnecting:'Voice reconnecting…', starting:'Connecting…',
   permission:'Allow mic', blocked:'Retry voice', off:'Voice off'
  })[state]||'Voice off';
  voiceCancel.hidden=state!=='permission'&&state!=='blocked';
  voiceToggle.setAttribute('aria-pressed',String(active));
  voiceToggle.classList.toggle('active',active);
  const retryTime=retryAt>Date.now()?new Date(retryAt).toLocaleString():'';
  voiceFeedback.textContent=retryTime?notice+' Next retry time '+retryTime+'.':notice;
  voiceFeedback.hidden=!notice;
 }
 chrome.runtime.onMessage.addListener((msg,sender)=>{
  if(msg?.type==='WAIFU_VOICE_STATUS'&&sender.id===chrome.runtime.id&&!sender.tab){
   renderVoice(msg);
  }
 });
 chrome.runtime.sendMessage({type:'WAIFU_VOICE_CONTROL',action:'status'})
  .then(result=>{if(result?.ok)renderVoice(result);}).catch(()=>{});
 async function controlVoice(action) {
  try{
   renderVoice(await send('WAIFU_VOICE_CONTROL',{action}));
  }catch(error){voiceFeedback.textContent=error.message;voiceFeedback.hidden=false;}
 }
 voiceToggle.addEventListener('click',()=>controlVoice(voiceAction));
 voiceCancel.addEventListener('click',()=>controlVoice('stop'));
 async function refresh(){const r=await send('CLOUD_STATUS');signed.hidden=!r.user;document.getElementById('cloud-login').hidden=Boolean(r.user);status.textContent=r.user?'Signed in as '+r.user.email:'Sign in to save settings and use live voice. The companion also works offline.';}
 document.querySelector('[data-tab="account"]').addEventListener('click',()=>{if(details.open)refresh().catch(e=>status.textContent=e.message);else details.open=true;});
 details.addEventListener('toggle',()=>{if(details.open)refresh().catch(e=>status.textContent=e.message);});
 for(const button of details.querySelectorAll('[data-cloud-action]'))button.addEventListener('click',async()=>{
  if(busy)return;busy=true;const buttons=[...details.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);status.textContent='Working…';
  try{const action=button.dataset.cloudAction;
   if(action==='SIGN_IN'||action==='SIGN_UP'){const r=await send('CLOUD_'+action,{email:email.value,password:password.value});password.value='';await refresh();if(r.confirmationRequired)status.textContent='Check your email to confirm your account, then sign in.';else if(r.profileWarning)status.textContent='Signed in. Profile sync is temporarily unavailable.';}
   else if(action==='GOOGLE'){await send('CLOUD_GOOGLE');await refresh();}
   else{await send('CLOUD_'+action);status.textContent=action==='PUSH'?'Settings saved':action==='PULL'?'Saved settings loaded':action==='CLEAR_HISTORY'?'Previous chat history deleted':'Signed out';if(action==='SIGN_OUT')await refresh();}
  }catch(e){status.textContent=e.message;}finally{busy=false;buttons.forEach(b=>b.disabled=false);}
 });
})();
