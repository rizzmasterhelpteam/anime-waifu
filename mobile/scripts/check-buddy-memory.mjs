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
for (const migration of ['20261126120000_companion_memory','20261129075101_android_membership','20261212170000_buddy_memory','20261223182811_buddy_assistant','20261224160000_buddy_character_journal','20261229000000_buddy_continuity','20261229184230_buddy_emotional_threads']){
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
for(const [kind,limit] of [['shared',25],['personal',40],['follow_up',15]]){
  for(let n=0;n<limit;n++)assert.ok((await run('save',{kind,note:kind+n})).saved)
  assert.ok((await run('save',{kind,note:kind+' overflow'})).limit)
}
await db.exec('set role authenticated')
await assert.rejects(run('list'),/permission denied/)
await db.close()
console.log('Memory checks passed')
