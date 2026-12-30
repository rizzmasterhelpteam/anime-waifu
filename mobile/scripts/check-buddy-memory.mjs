// Run in an isolated PGlite database. No project credentials or customer data.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const db = new PGlite();
const user='10000000-1111-1111-1111-111111111111', other='20000000-1111-1111-1111-111111111111';
await db.exec(`create schema auth;create table auth.users(id uuid primary key);
create role authenticated;create role anon;create role service_role bypassrls;
create function auth.uid() returns uuid language sql as 'select null::uuid';
create function auth.jwt() returns jsonb language sql as 'select null::jsonb';
insert into auth.users values('${user}'),('${other}');`);
for (const migration of ['20261126120000_companion_memory','20261129075101_android_membership','20261212170000_buddy_memory','20261223182811_buddy_assistant','20261224160000_buddy_character_journal','20261229000000_buddy_continuity','20261229184230_buddy_emotional_threads','20261230082122_buddy_relationships']){
  await db.exec(readFileSync(new URL('../../supabase/migrations/'+migration+'.sql',import.meta.url),'utf8'))
}
await db.exec(`insert into public.companion_memory(user_id,notes) values('${user}','likes tea');
insert into public.android_memberships(user_id,purchase_token,order_id,state,expires_at)
values('${user}','test','test','SUBSCRIPTION_STATE_ACTIVE',now()+interval '1 day');
set role service_role;`)
async function run(action,payload={},character='seraphina',account=user){
  return (await db.query('select public.buddy_memory($1,$2,$3,$4) as r',[account,action,character,JSON.stringify(payload)])).rows[0].r
}
assert.equal((await run('start',{},'seraphina',other)).denied,true)
assert.equal((await run('list',{},'seraphina',other)).notes.length,0)
const legacy=(await run('list')).notes[0]
assert.equal(legacy.note,'likes tea')
assert.ok((await run('edit',{id:legacy.id,previous:legacy.note,note:'likes mint tea'})).saved)
assert.ok((await run('save',{note:'Likes cats',kind:'shared'})).saved)
assert.ok((await run('save',{note:'likes cats',kind:'shared'})).duplicate)
await run('save',{note:'practicing the waltz',kind:'follow_up'})
const first=await run('start')
assert.ok(first.openingId)
assert.equal((await run('start')).openingId,null)
assert.equal((await run('start',{},'gothic_red')).recap.length,2)
assert.equal((await run('search',{query:'waltz'},'demon_queen')).matches.length,0)
const dance=(await run('search',{query:'waltz'})).matches[0]
const update={id:dance.id,previous:dance.note,note:'finished the waltz',kind:'personal'}
assert.ok((await run('forget',update,'gothic_red')).conflict)
assert.ok((await run('save',update)).saved)
assert.ok((await run('forget',update)).conflict)
assert.ok((await run('forget',{...update,previous:update.note})).deleted)
assert.equal((await run('search',{query:'waltz'})).matches.length,0)
const tea=(await run('search',{query:'mint'})).matches[0]
assert.ok((await run('delete',{id:tea.id,previous:tea.note})).deleted)
for(let n=0;n<8;n++) await run('save',{note:'lesson '+n})
assert.ok((await run('resume')).recap.length<=12)
assert.equal((await run('search',{query:'lesson'})).matches.length,3)
const next=await run('start')
assert.equal((await run('resume')).opening,next.opening)
assert.notEqual((await run('start')).opening,next.opening)
for(let n=0;n<7;n++) assert.ok((await run('checkpoint',{callId:'session-'+n,summary:'Conversation '+n})).saved)
assert.ok((await run('checkpoint',{callId:'session-6',summary:'Revision',mood:'annoyed',cause:'banter'})).saved)
const after=await run('resume')
assert.equal(after.recent.length,5)
assert.equal(after.recent[0].note,'Revision')
assert.equal(after.emotion.mood,'annoyed')
assert.equal((await run('resume',{},'gothic_red')).emotion,null)
assert.equal((await run('search',{query:'Revision'},'demon_queen')).matches.length,0)
assert.ok((await run('checkpoint',{mood:'unknown'})).invalid)
assert.ok((await run('checkpoint',{mood:'neutral'})).saved)
assert.equal((await run('resume')).emotion,null)
await run('checkpoint',{mood:'annoyed'})
await db.exec("update public.buddy_continuity set mood_at=now()-interval '4 hours'")
assert.equal((await run('resume')).emotion,null)
assert.ok((await run('forget',{id:after.recent[0].id,previous:'Revision'})).deleted)
assert.equal((await run('resume')).recent.length,4)
const reason='We disagreed about changing the shared plan'
const disagreement={mood:'annoyed',cause:'disagreement',reason}
const revision=(await run('start')).revision
assert.ok(revision)
assert.ok((await run('checkpoint',{...disagreement,revision})).unresolved)
await db.exec("update public.buddy_continuity set mood_at=now()-interval '14 days'")
for(const mood of ['neutral','warm','excited','annoyed']){
  await run('checkpoint',{mood,cause:'banter'})
  const memory=await run('start')
  assert.equal(memory.emotion.reason,reason)
  assert.ok(memory.emotion.intensity>=.5)
  assert.equal((await run('resume',{},'demon_queen')).emotion,null)
}
for(let i=0;i<7;i++)await run('checkpoint',{summary:'new call '+i,callId:'new-call-'+i})
const thread=(await run('list')).notes.find(item=>item.unresolved)
assert.equal(thread.note,reason)
assert.equal((await run('resume')).recent.length,5)
assert.ok((await run('edit',{previous:reason,id:thread.id,note:'We changed our shared plan'})).saved)
assert.ok((await run('checkpoint',{...disagreement,revision})).conflict)
assert.equal((await run('resume')).emotion.reason,'We changed our shared plan')
assert.ok((await run('checkpoint',{mood:'neutral',cause:'reconciliation'})).saved)
assert.equal((await run('start')).emotion,null)
assert.ok(!(await run('list')).notes.some(item=>item.unresolved))
await run('checkpoint',disagreement)
assert.ok((await run('delete',{id:thread.id,previous:reason})).deleted)
assert.equal((await run('resume')).emotion,null)
await run('checkpoint',disagreement)
assert.ok((await run('checkpoint',{cause:'reconciliation'})).saved)
assert.equal((await run('resume')).emotion,null)
assert.ok((await run('checkpoint',{cause:'disagreement',reason})).unresolved)
const stale=(await run('resume')).revision
const missedNote={revision:stale,note:'Choose quiet train seats'}
assert.ok((await run('checkpoint',missedNote)).noteSaved)
assert.ok((await run('checkpoint',missedNote)).noteSaved)
assert.equal((await run('search',{query:'quiet'})).matches.length,1)
assert.equal((await run('search',{query:'quiet'},'gothic_red')).matches.length,0)
assert.ok((await run('clear')).invalid)
assert.ok((await run('clear',{confirm:true})).cleared)
assert.ok((await run('checkpoint',{...disagreement,revision:stale})).conflict)
assert.equal((await run('resume')).emotion,null)
assert.equal((await run('list')).notes.length,0)
const initial = await run('start')
assert.equal(Object.keys(initial.feelings).length,9)
for(const c of ['seraphina','gothic_red','demon_queen']){
  const a=await run('start',{},c)
  const hurt=await run('checkpoint',{...disagreement,secondary:'shy'},c)
  assert.ok(hurt.feelings.annoyance>a.feelings.annoyance)
  assert.ok(hurt.feelings.embarrassment>a.feelings.embarrassment)
  const mix=await run('checkpoint',{mood:'warm',cause:'kindness'},c)
  assert.equal(mix.unresolved,true)
  assert.ok(mix.feelings.happiness>hurt.feelings.happiness)
  assert.equal((await run('checkpoint',{cause:'reconciliation'},c)).feelings.annoyance,a.feelings.annoyance)
}
for(let i=0;i<17;i++)await run('checkpoint',{openingPattern:'hello '+i})
for(let i=0;i<13;i++){
  await run('checkpoint',{summary:'Chosen a destination '+i,takeaway:'Kyoto museum '+i,callId:'trip-call-'+i,importance:i===0?'critical':'low'})
}
const saved=await run('start')
assert.equal(saved.avoidOpenings.length,15)
assert.equal(saved.avoidOpenings[0],'hello 16')
assert.equal(saved.recentTopics.length,10)
assert.equal(saved.recent.length,5)
assert.equal((await run('list')).notes.filter(n=>n.archive).length,8)
assert.equal((await run('search',{query:'museum'})).matches[0].note,'Kyoto museum 0')
assert.equal((await run('search',{query:'museum'},'gothic_red')).matches.length,0)
const old=(await run('search',{query:'museum'})).matches[0]
assert.ok((await run('edit',{id:old.id,previous:old.note,note:'Nara zoo'})).saved)
assert.ok((await run('start')).recap.some(n=>n.note==='Nara zoo'))
assert.ok((await run('delete',{id:old.id,previous:'Nara zoo'})).deleted)
assert.equal((await run('search',{query:'Nara'})).matches.length,0)
assert.ok((await run('clear_recent',{confirm:true})).cleared)
assert.equal((await run('resume')).recent.length,0)
assert.equal((await run('resume')).avoidOpenings.length,0)
assert.equal((await run('list')).notes.length,7)
const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10)
await run('save',{kind:'follow_up',note:'Ask about the interview',dueDate:tomorrow})
assert.equal((await run('start')).openingId,null)
await db.exec("update public.buddy_notes set due_date=current_date where follow_up")
assert.ok((await run('start')).openingId)
assert.equal((await run('start')).openingId,null)
await run('clear',{confirm:true})
for(const [kind,limit] of [['shared',30],['personal',200],['follow_up',30]]){
  for(let n=0;n<limit;n++)assert.ok((await run('save',{kind,note:kind+n})).saved)
  assert.ok((await run('save',{kind,note:kind+' overflow'})).limit)
}
await db.exec('set role authenticated')
await assert.rejects(run('list'),/permission denied/)
await db.close()
console.log('Memory checks passed')
