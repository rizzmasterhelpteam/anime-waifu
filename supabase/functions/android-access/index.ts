import {createClient} from 'npm:@supabase/supabase-js@2.119.0';

const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json','Cache-Control':'no-store'};
const packageName='com.vantalum.animebuddy',product='anime_assistant_plus',pro='anime_buddy_pro';
const createPlayDatabase=(url:string,key:string)=>createClient(url,key,{auth:{persistSession:false}});
type PlayDatabase=ReturnType<typeof createPlayDatabase>;
const itemProducts=new Set(['buddy_crimson','buddy_demon_queen','buddy_voice_1h','buddy_voice_3h','buddy_voice_6h']);
const playBase='https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'+packageName;
async function accountHash(userId:string){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(userId));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
async function verifyItem(token:string,sku:string,userId:string,db:PlayDatabase){
  if(!itemProducts.has(sku))throw Error('This purchase is not supported.');
  const headers={Authorization:'Bearer '+await googleToken()};
  const url=playBase+'/purchases/products/'+sku+'/tokens/'+encodeURIComponent(token);
  const response=await fetch(url,{headers,signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Google Play could not verify this purchase.');
  const item=await response.json();
  if(item.obfuscatedExternalAccountId!==await accountHash(userId))
    throw Error('This purchase belongs to another account.');
  if(item.purchaseState!==0 || !item.orderId)throw Error('This purchase has not completed.');
  if((item.quantity??1)!==1)throw Error('This purchase has an unsupported quantity.');
  const result=await db.rpc('android_record_item',{p_user:userId,p_token:token,p_order:item.orderId,p_product:sku});
  if(result.error)throw Error('Your purchase could not be saved. Please restore purchases.');
  const action=sku.startsWith('buddy_voice_')
    ? (item.consumptionState===1 ? null : 'consume')
    : (item.acknowledgementState===1 ? null : 'acknowledge');
  if(action){
    const finalized=await fetch(url+':'+action,{method:'POST',headers,signal:AbortSignal.timeout(10000)});
    if(!finalized.ok)throw Error('Payment is verified. Restore purchases to finish processing.');
  }
}
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const encode=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const text=(value:unknown)=>encode(new TextEncoder().encode(JSON.stringify(value)));
let oauth:{token:string;expires:number}|undefined;

let tokenRefresh: Promise<string> | undefined;
async function googleToken(){
  if(oauth&&oauth.expires>Date.now()+60000)return oauth.token;
  // A burst of checks on one warm worker needs only one Play OAuth exchange.
  tokenRefresh ??= requestGoogleToken().finally(() => { tokenRefresh = undefined; });
  return tokenRefresh;
}
async function requestGoogleToken(){
  const raw=Deno.env.get('GOOGLE_PLAY_SERVICE_ACCOUNT');
  if(!raw)throw Error('Google Play billing is awaiting configuration.');
  const key=JSON.parse(raw),now=Math.floor(Date.now()/1000);
  const signing=text({alg:'RS256',typ:'JWT'})+'.'+text({iss:key.client_email,scope:'https://www.googleapis.com/auth/androidpublisher',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600});
  const pem=key.private_key.replace(/-----[^-]+-----/g,'').replace(/\s/g,'');
  const binary=Uint8Array.from(atob(pem),c=>c.charCodeAt(0));
  const cryptoKey=await crypto.subtle.importKey('pkcs8',binary,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const signature=new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',cryptoKey,new TextEncoder().encode(signing)));
  const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:signing+'.'+encode(signature)}),signal:AbortSignal.timeout(10000)});
  const result=await response.json();if(!response.ok||!result.access_token)throw Error('Google Play billing verification is unavailable.');
  oauth={token:result.access_token,expires:Date.now()+result.expires_in*1000};return oauth.token;
}
async function verify(token:string,userId:string,db:PlayDatabase,commerce=false){
  const authorization='Bearer '+await googleToken();
  const base='https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'+packageName;
  const response=await fetch(base+'/purchases/subscriptionsv2/tokens/'+encodeURIComponent(token),{headers:{authorization},signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Google Play could not verify this purchase.');
  const purchase=await response.json();
  const expected=await accountHash(userId);
  if(purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId!==expected)throw Error('This subscription belongs to another account. Sign in with the account used to purchase it.');
  const line=purchase.lineItems?.find((item:{productId:string})=>item.productId===product || (commerce && item.productId===pro));
  if(!line||!line.expiryTime||!line.latestSuccessfulOrderId)throw Error('This purchase has not completed.');
  const args={p_user_id:userId,p_token:token,p_order:line.latestSuccessfulOrderId,p_state:purchase.subscriptionState,p_expiry:line.expiryTime};
  const result=commerce
    ? await db.rpc('android_record_plan',{p_user:userId,p_token:token,p_linked:purchase.linkedPurchaseToken||null,
      p_order:args.p_order,p_state:args.p_state,p_expiry:args.p_expiry,p_plan:line.productId===pro?'pro':'plus'})
    : await db.rpc('record_android_purchase',args);
  if(result.error)throw Error('Your purchase could not be saved. Please restore purchases.');
  if(purchase.acknowledgementState==='ACKNOWLEDGEMENT_STATE_PENDING'&&purchase.subscriptionState==='SUBSCRIPTION_STATE_ACTIVE'){
    const acknowledged=await fetch(base+'/purchases/subscriptions/'+line.productId+'/tokens/'+encodeURIComponent(token)+':acknowledge',
      {method:'POST',headers:{authorization,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(10000)});
    if(!acknowledged.ok)throw Error('Payment is verified but acknowledgement is pending. Please restore purchases.');
  }
}
let googleSigningKeys: unknown;
async function playNotification(req:Request) {
  const audience=Deno.env.get('PLAY_PUBSUB_AUDIENCE');
  const serviceAccount=Deno.env.get('PLAY_PUBSUB_EMAIL');
  if(!audience||!serviceAccount||Deno.env.get('ANDROID_COMMERCE_ENABLED')!=='true')
    return json({error:'Play notifications are not enabled.'},503);
  try {
    const {createRemoteJWKSet,jwtVerify}=await import('npm:jose@6.1.3');
    const jwt=(req.headers.get('Authorization')||'').match(/^Bearer ([^ ]+)$/)?.[1];
    if(!jwt)return json({error:'Unauthorized.'},401);
    const keys=(googleSigningKeys??=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))) as ReturnType<typeof createRemoteJWKSet>;
    const {payload}=await jwtVerify(jwt,keys,{audience,issuer:['https://accounts.google.com','accounts.google.com'],algorithms:['RS256']});
    if(payload.email!==serviceAccount||payload.email_verified!==true)return json({error:'Unauthorized.'},401);
  } catch { return json({error:'Unauthorized.'},401); }
  try {
    const raw=await req.text();
    if(raw.length>16000)return json({error:'Notification too large.'},400);
    const event=JSON.parse(atob(JSON.parse(raw).message.data));
    if(event.packageName!==packageName)return json({error:'Invalid package.'},400);
    const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
    if(event.voidedPurchaseNotification?.productType===2){
      const token=event.voidedPurchaseNotification.purchaseToken;
      const result=await db.rpc('android_void_item',{p_token:token});
      if(result.error)throw result.error;
    }else{
      const token=event.subscriptionNotification?.purchaseToken ||
        (event.voidedPurchaseNotification?.productType===1 ? event.voidedPurchaseNotification.purchaseToken : null);
      if(token){
        const {data,error}=await db.from('android_memberships').select('user_id').eq('purchase_token',token).maybeSingle();
        if(error)throw error;
        if(data)await verify(token,data.user_id,db,true);
      }
    }
    return json({ok:true});
  } catch { return json({error:'Notification could not be processed.'},503); }
}
Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{headers});
  if(req.method!=='POST')return json({error:'Use POST.'},405);
  if(new URL(req.url).pathname.endsWith('/play-events'))return playNotification(req);
  try{
    const authorization=req.headers.get('authorization')||'';
    if(!/^Bearer \S+$/.test(authorization))return json({error:'Sign in first.'},401);
    const url=Deno.env.get('SUPABASE_URL')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!;
    const client=createClient(url,anon,{global:{headers:{Authorization:authorization}},auth:{persistSession:false}});
    const {data,error}=await client.auth.getUser();if(error||!data.user||data.user.is_anonymous)return json({error:'Sign in with a registered account.'},401);
    const raw=await req.text();if(raw.length>8192)return json({error:'Request too large.'},413);
    const input=raw?JSON.parse(raw):{},db=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
    if(input.action==='reminders'){
      if(!['list','save','edit','delete'].includes(input.operation))return json({error:'Invalid reminder request.'},400);
      const result=await db.rpc('buddy_reminder',{p_user:data.user.id,p_action:input.operation,p_data:input.payload||{}});
      if(result.error)return json({error:'Reminders are temporarily unavailable.'},503);
      return json(result.data);
    }
    if(input.action==='memory'){
      const {operation,character,payload}=input;
      if(!['list','edit','delete','save','forget','search','checkpoint','clear','clear_recent'].includes(operation) ||
         !['seraphina','gothic_red','demon_queen'].includes(character))
        return json({error:'Invalid memory request.'},400);
      const result=await db.rpc('buddy_memory',{
        p_user:data.user.id,p_action:operation,p_character:character,p_data:payload||{}
      });
      if(result.error)return json({error:'Memory is unavailable. Try again shortly.'},503);
      if(result.data.denied)return json({error:'Active membership required.'},403);
      return json({memoryVersion:2,...result.data});
    }
    if(input.action==='journal'){
      const {operation,character,payload}=input;
      if(!['lookup','markHeard'].includes(operation) || !['seraphina','gothic_red','demon_queen'].includes(character))
        return json({error:'Invalid journal request.'},400);
      if(operation==='markHeard'){
        const entryDate=typeof payload?.entryDate==='string'?payload.entryDate:'';
        if(!/^\d{4}-\d{2}-\d{2}$/.test(entryDate))return json({error:'Invalid entryDate.'},400);
        const result=await db.rpc('buddy_journal_mark_heard',{p_user:data.user.id,p_character:character,p_entry_date:entryDate});
        if(result.error)return json({error:'Journal is unavailable. Try again shortly.'},503);
        if(result.data?.denied)return json({error:'This character is locked.'},403);
        return json({journalVersion:1,marked:Boolean(result.data?.marked)});
      }
      const query=typeof payload?.query==='string'?payload.query.slice(0,100):'';
      const result=await db.rpc('buddy_journal_lookup',{
        p_user:data.user.id,p_character:character,p_query:query
      });
      if(result.error)return json({error:'Journal is unavailable. Try again shortly.'},503);
      if(result.data?.denied)return json({error:'This character is locked.'},403);
      return json({journalVersion:1,match:result.data?.match??null});
    }
    if(input.action==='deleteAccount'){
      const deleted=await db.auth.admin.deleteUser(data.user.id);if(deleted.error)throw Error('Account deletion failed. Contact support.');return json({ok:true});
    }
    const commerce=Deno.env.get('ANDROID_COMMERCE_ENABLED')==='true' &&
      Boolean(Deno.env.get('GOOGLE_PLAY_SERVICE_ACCOUNT')) &&
      Boolean(Deno.env.get('ANDROID_VOICE_RELAY_URL')?.startsWith('wss://'));
    if((commerce && input.action==='commerce')||input.action==='verifyCommerce'){
      if(input.action==='verifyCommerce'){
        if(!commerce)return json({error:'Google Play checkout is not enabled yet.'},503);
        const {purchaseToken,sku}=input;
        if(typeof purchaseToken!=='string'||purchaseToken.length<10)return json({error:'Invalid purchase token.'},400);
        if(itemProducts.has(sku))await verifyItem(purchaseToken,sku,data.user.id,db);
        else if(sku===product||sku===pro)await verify(purchaseToken,data.user.id,db,true);
        else return json({error:'Invalid product.'},400);
      }else{
        const {data:plan,error}=await db.from('android_memberships').select('purchase_token,verified_at').eq('user_id',data.user.id).maybeSingle();
        if(error)throw Error('Membership could not be checked.');
        if(commerce&&plan&&!plan.purchase_token.startsWith('complimentary:')&&Date.parse(plan.verified_at)<Date.now()-120000)
          await verify(plan.purchase_token,data.user.id,db,true);
      }
      const onboardingEnabled = Boolean(commerce && Deno.env.get('ANDROID_ONBOARDING_ENABLED')==='true' && Deno.env.get('GEMINI_API_KEY'));
      const [result, progress] = await Promise.all([
        db.rpc('android_commerce',{p_user:data.user.id}),
        onboardingEnabled
          ? db.from('buddy_onboarding').select('completed_at').eq('user_id',data.user.id).maybeSingle()
          : null,
      ]);
      if(result.error)throw Error('Membership could not be checked.');
      if(progress?.error)return json({error:'Onboarding status is unavailable.'},503);
      const onboardingComplete = Boolean(progress?.data?.completed_at);
      return json({commerceVersion:1,checkoutEnabled:commerce,onboardingEnabled,onboardingComplete,...result.data});
    }
    if(input.sessionId!=null&&!/^[0-9a-f-]{36}$/i.test(input.sessionId))return json({error:'Invalid session.'},400);
    const args = {
      p_user_id:data.user.id, p_session_id:input.sessionId||null,
      p_meter:input.action==='heartbeat', p_end:input.action==='end',
    };
    const billingConfigured = Boolean(Deno.env.get('GOOGLE_PLAY_SERVICE_ACCOUNT'));
    const accessError = (message:string) => json({error:message.includes('another device')
      ? 'Voice is already connected on another device.' : 'Membership could not be checked.'},409);
    if(input.action==='verify'){
      if(typeof input.purchaseToken!=='string'||input.purchaseToken.length<10)return json({error:'Invalid purchase token.'},400);
      await verify(input.purchaseToken,data.user.id,db,commerce);
    }else{
      const checked = await db.rpc('android_checked_access',args);
      if(checked.error)return accessError(checked.error.message);
      // Only the nested access object can be sent to the phone.
      if(checked.data?.access)return json({...checked.data.access,billingConfigured});
      if(!checked.data?.refreshToken)throw Error('Membership could not be checked.');
      await verify(checked.data.refreshToken,data.user.id,db,commerce);
    }
    const result=await db.rpc('android_voice_access',args);
    if(result.error)return accessError(result.error.message);
    return json({...result.data,billingConfigured});
  }catch(error){
    const message=error instanceof Error?error.message:'Membership verification failed.';
    const safe=/^(Google Play|This (subscription|purchase)|Payment is verified|Your purchase|Membership|Account deletion)/.test(message)?message:'Membership verification failed. Please try again.';
    return json({error:safe},503);
  }
});
