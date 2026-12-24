import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';

const source=readFileSync(new URL('../../supabase/functions/buddy-text/index.ts',import.meta.url),'utf8').replace(/^import[^\n]+\n/gm,'');
const journalSource=readFileSync(new URL('../../supabase/functions/_shared/character-journal.ts',import.meta.url),'utf8').replace(/^export /gm,'');
const journalMod={};vm.runInNewContext(transformSync(journalSource,{loader:'ts',target:'es2022'}).code,journalMod);
async function invoke(input,{allowed=true,signedIn=true,mentionedJournalDate=''}={}){
  let handle,providerCalls=0,configuration,logged;
  const rpcCalls=[];
  class AI {
    models={generateContent:async request=>{
      providerCalls++;configuration=request.config;
      return {usageMetadata:{promptTokenCount:25,candidatesTokenCount:12},text:JSON.stringify({reply:'I can help, bestie!',expression:'smile',action:'wing_flare',memoryNote:'Learning gardening',memoryKind:'personal',reminderMessage:'Water your plant, bestie!',reminderDueAt:'2027-01-20T09:00:00+05:30',reminderKind:'reminder',mentionedJournalDate})};
    }};
  }
  const createClient=(_url,key)=>key==='anon'?{auth:{getUser:async()=>({data:{user:signedIn?{id:'account'}:null},error:null})}}:{
    rpc:async(name,args)=>{
      rpcCalls.push({name,args});
      if(name==='buddy_reserve_text')return {data:allowed};
      if(name==='buddy_journal_recap')return {data:{character:'seraphina',entryDate:'2026-12-23',recap:'Canon (2026-12-23): Recent: [12-23*NEW] Potted basil. Open: Mend kyusu teapot.',openingDate:'2026-12-23',openingHeadline:'Potted basil'}};
      if(name==='buddy_journal_lookup')return {data:{match:{source:'backstory',section:'childhood',headline:'Childhood (Canon Backstory v1)',detail:'Grew up above her grandmother Fumiko tea shop.'}}};
      if(name==='buddy_journal_mark_heard')return {data:true};
      return {data:{recap:[],matches:[],saved:true}};
    },
    from:()=>({insert:async row=>{logged=row;return {error:null};}}),
  };
  vm.runInNewContext(transformSync(source,{loader:'ts',target:'es2022'}).code,{Request,Response,AbortSignal,Intl,Date,TextEncoder,buildJournalVoiceBlock:journalMod.buildJournalVoiceBlock,GoogleGenAI:AI,ThinkingLevel:{MINIMAL:'MINIMAL'},createClient,Deno:{serve:fn=>handle=fn,env:{get:key=>({SUPABASE_URL:'https://example.invalid',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service',GEMINI_API_KEY:'test'})[key]}}});
  const response=await handle(new Request('https://example.invalid',{method:'POST',headers:{Authorization:'Bearer test'},body:JSON.stringify({character:'seraphina',message:'Remind me to water the plant tomorrow',...input})}));
  return {status:response.status,result:await response.json(),providerCalls,configuration,rpcCalls,logged};
}
test('text chat is gated before Gemini, respects memory settings and limits actions to the character',async()=>{
  assert.equal((await invoke({}, {allowed:false})).providerCalls,0);
  assert.equal((await invoke({}, {signedIn:false})).status,401);
  const off=await invoke({memoryEnabled:false,remindersEnabled:false});
  assert.equal(off.status,200);assert.equal(off.result.action,'');assert.equal(off.result.reminder,undefined);
  assert.deepEqual(off.rpcCalls.map(c=>c.name),['buddy_reserve_text','buddy_journal_recap','buddy_journal_lookup']);
  assert.match(off.configuration.systemInstruction,/Mend kyusu teapot/);
  assert.match(off.configuration.systemInstruction,/Childhood \(Canon Backstory v1\)/);
  const heard=await invoke({memoryEnabled:false},{mentionedJournalDate:'2026-12-23'});
  assert.ok(heard.rpcCalls.some(c=>c.name==='buddy_journal_mark_heard'&&c.args.p_entry_date==='2026-12-23'));
  const on=await invoke({memoryEnabled:true,remindersEnabled:true,timeZone:'Asia/Kolkata'});
  assert.equal(on.result.reminder.kind,'reminder');
  assert.equal(on.logged.user_id,'account');assert.equal(on.logged.mode,'text');
  assert.ok(on.rpcCalls.some(c=>c.name==='buddy_memory'&&c.args.p_action==='save'));
  assert.match(on.configuration.systemInstruction,/Asia\/Kolkata/);
});
