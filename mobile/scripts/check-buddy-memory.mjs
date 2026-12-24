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
for (const migration of ['20261126120000_companion_memory','20261129075101_android_membership','20261212170000_buddy_memory']){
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
assert.ok((await run('resume')).recap.length<=4)
assert.equal((await run('search',{query:'lesson'})).matches.length,3)
await db.exec('set role authenticated')
await assert.rejects(run('list'),/permission denied/)
await db.close()
console.log('Memory checks passed')
