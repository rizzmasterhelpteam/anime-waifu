import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { defaultReminderOptions,planNotifications,afterQuietHours } from "../src/reminders.mjs";

test("notification planning respects overnight quiet hours and follow-up frequency",()=>{
  const now=new Date(2027,0,2,20,0), later=new Date(2027,0,2,23,0);
  const options={...defaultReminderOptions,enabled:true,dailyGreeting:true};
  assert.equal(afterQuietHours(later,options).getHours(),8);
  assert.equal(afterQuietHours(later,{...options,quietEnd:"22:00"}),later);
  const reminder=(id,kind,at)=>({id,character:"gothic_red",message:"Remember the appointment",kind,due_at:at.toISOString(),updated_at:"v1"});
  const reminders=[reminder("a","reminder",later),reminder("b","follow_up",later),reminder("c","follow_up",later)];
  const queue=planNotifications(reminders,options,"seraphina",now);
  assert.equal(queue.find(item=>item.key==="a:v1").title,"Crimson");
  assert.ok(queue.find(item=>item.key==="b:v1"));
  assert.ok(!queue.find(item=>item.key==="c:v1"));
  assert.equal(new Date(queue.find(item=>item.key==="a:v1").at).getHours(),8);
  assert.equal(planNotifications(reminders,defaultReminderOptions,"seraphina",now).length,0);
});

test("assistant schema preserves memory and isolates reminders and text quota by account",async()=>{
  const db=new PGlite();
  const a="10000000-1111-1111-1111-111111111111",b="20000000-1111-1111-1111-111111111111";
  try {
    await db.exec(`create schema auth;create table auth.users(id uuid primary key);
      create role anon;create role authenticated;create role service_role bypassrls;
      create function auth.uid() returns uuid language sql as 'select null::uuid';
      create function auth.jwt() returns jsonb language sql as 'select null::jsonb';
      insert into auth.users values('${a}'),('${b}');`);
    const migrate=name=>db.exec(readFileSync(new URL('../../supabase/migrations/'+name+'.sql',import.meta.url),'utf8'));
    await migrate('20261126120000_companion_memory');await migrate('20261129075101_android_membership');
    await db.exec(`insert into public.android_memberships(user_id,purchase_token,order_id,state,expires_at) values('${a}','test','test','SUBSCRIPTION_STATE_ACTIVE',now()+interval '1 day');`);
    await migrate('20261212170000_buddy_memory');await migrate('20261213120000_android_commerce');await migrate('20261223182811_buddy_assistant');
    await db.exec('set role service_role');
    const remind=async(user,action,data={})=>(await db.query('select public.buddy_reminder($1,$2,$3) r',[user,action,JSON.stringify(data)])).rows[0].r;
    const dueAt=new Date(Date.now()+3600000).toISOString();
    const payload={character:'seraphina',message:'Bestie, water the basil!',dueAt,kind:'reminder',requestKey:'request1'};
    const entry=(await remind(a,'save',payload)).reminder;
    assert.equal((await remind(a,'save',payload)).reminder.id,entry.id);
    assert.equal((await remind(b,'list')).reminders.length,0);
    assert.equal((await remind(b,'delete',{id:entry.id,previous:entry.updated_at})).conflict,true);
    assert.equal((await remind(a,'edit',{...payload,id:entry.id,previous:new Date(0).toISOString()})).conflict,true);
    const edited=(await remind(a,'edit',{...payload,id:entry.id,previous:entry.updated_at,message:'Water the roses'})).reminder;
    assert.equal(edited.message,'Water the roses');
    assert.equal((await remind(a,'delete',{id:edited.id,previous:edited.updated_at})).deleted,true);
    assert.equal((await remind(a,'save',{...payload,requestKey:'past',dueAt:new Date(0).toISOString()})).invalid,true);
    const note='Practicing a new dance with a friend, '+ 'trying a new routine, '.repeat(9);
    const memory=async(action,data={})=>(await db.query('select public.buddy_memory($1,$2,$3,$4) r',[a,action,'seraphina',JSON.stringify(data)])).rows[0].r;
    assert.ok(note.length>160&&note.length<320);
    assert.equal((await memory('save',{note,kind:'follow_up'})).saved,true);
    assert.ok((await memory('start')).openingId);
    await memory('save',{note:'Learning piano',kind:'follow_up'});
    assert.equal((await memory('start')).openingId,null);
    assert.ok((await memory('search',{query:'dance'})).matches.length);
    const reserve=async user=>(await db.query('select public.buddy_reserve_text($1,$2) r',[user,'seraphina'])).rows[0].r;
    assert.equal(await reserve(b),false);
    for(let i=0;i<30;i++)assert.equal(await reserve(a),true);
    assert.equal(await reserve(a),false);
    await db.query("insert into buddy_ai_usage(user_id,character,model,mode,connected_ms,reported) values($1,'seraphina','live','voice',1000,$2)",[a,JSON.stringify({reports:[{promptTokenCount:4,responseTokenCount:6},{promptTokenCount:10,responseTokenCount:3,thoughtsTokenCount:1}]})]);
    const usage=(await db.query('select calls::int,connected_ms::int,reported_input_tokens::int,reported_output_tokens::int,reported_thinking_tokens::int from buddy_ai_usage_daily')).rows[0];
    assert.deepEqual(usage,{calls:1,connected_ms:1000,reported_input_tokens:14,reported_output_tokens:9,reported_thinking_tokens:1});
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from buddy_ai_usage_daily'),/permission denied/);
    await assert.rejects(remind(a,'list'),/permission denied/);
  }finally{await db.close();}
});
