import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { renderCanonicalTruth } from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import { audienceAllows } from '../../supabase/functions/_shared/canonical-publication-worker.ts';

test('acknowledged FX updates, all primary results and the preselected Free loss traverse the real SQL lifecycle', async () => {
  const db = new PGlite();
  const migration = (file: string) => readFileSync('supabase/migrations/' + file, 'utf8');
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
      create function auth.role() returns text language sql as $$select 'service_role'::text$$;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.viewer_id',true),'')::uuid$$;
      create function has_product_entitlement(uuid,text,timestamptz) returns boolean language sql stable as
        $$select $1='11111111-1111-1111-1111-111111111111'::uuid and $2='crypto_signal_room'$$;
      create table conditional_free_samples(setup_id text, market text);
      create table conditional_signal_setups(id text, market text, state jsonb, version int);
      create table mt5_market_candles(account_id uuid,open_time timestamptz,timeframe text);
      create table canonical_lifecycle_events(id uuid primary key default gen_random_uuid(),event_key text,event_type text,event_version int,
        signal_id uuid,execution_id uuid,customer_id uuid,account_id uuid,occurred_at timestamptz,payload jsonb,content_hash text,unique(event_key,event_version));
      create table signal_publication_work(id uuid primary key default gen_random_uuid(),signal_id uuid,entity_type text,entity_id uuid,
        event_type text,event_version int,destination text,customer_id uuid,event_key text unique,status text);`);
    const prior = migration('20261104224012_mission1_entry_lifecycle.sql');
    await db.exec(prior.slice(prior.indexOf('CREATE OR REPLACE FUNCTION public.enqueue_canonical_lifecycle_event'),
      prior.indexOf('-- A worker crash after send')));
    for (const sql of ['20261205090000_vip_signal_arbitration.sql', '20261210090000_vip_fx_calendar_snapshots.sql',
      '20261210091000_forex_vip_channel_activity.sql','20261210100000_forex_vip_entry_window.sql']) await db.exec(migration(sql));
    const now = Math.floor(Date.now()/900000)*900000 - 3*86400000;
    const id = (s: string) => `vip-v1:FX-1:${s}:LONG:${now}`;
    const symbols = ['XAUUSD','EURUSD'];
    const events = symbols.flatMap(symbol => {
      const base = {symbol, channel:'vip_forex_gold', strategy_id:'FX-1', direction:'LONG', sl:90,tp1:110,tp2:116,
        timestamp_utc:new Date(now).toISOString()};
      return [{...base, signal_status:'CONDITIONAL', conditional_id:id(symbol), projected_entry:100, trigger_condition:'Close above 100'},
        {...base, signal_status:'CONFIRMED', parent_conditional_id:id(symbol), entry_price:100}];
    });
    const active = Object.fromEntries(symbols.map(s => [id(s), {published:true,primaryDone:false,lastAt:now}]));
    const commit = async (version: number, state: object, ev: object[], results: object[]) => (await db.query<{ok:boolean}>(
      'select commit_vip_engine_batch($1,$2::jsonb,$3::jsonb,$4::jsonb) ok',
      [version,JSON.stringify(state),JSON.stringify(ev),JSON.stringify(results)])).rows[0].ok;
    const ack = (key: string) => db.query("update signal_publication_work set status='sent' where event_key=$1",[key]);
    const work = async () => (await db.query<{event_key:string}>("select event_key from signal_publication_work where event_type='VIP_FX_REFERENCE_RESULT' order by event_key")).rows;
    assert.equal(await commit(0,{at:now,active},events,[]),true);
    await db.exec("set fixture.viewer_id='11111111-1111-1111-1111-111111111111'");
    assert.deepEqual((await db.query('select * from my_forex_vip_activity()')).rows,[]);
    await ack(id('XAUUSD') + ':CONFIRMED:vip_forex_gold');
    const paid = async () => (await db.query<{detail:any}>('select * from my_forex_vip_activity()')).rows;
    assert.equal((await paid())[0].detail.entry,100);
    const closed = now + 900000;
    const results = symbols.map((s,i) => ({setupId:id(s),closedAt:closed,outcome:i?'TP1':'STOP'}));
    await assert.rejects(commit(1,{at:closed,active:{}},[],[{...results[1],closedAt:now}]),/VIP_FX_REFERENCE_RESULT_INVALID/);
    assert.equal(await commit(1,{at:closed,active:{}},[],results),true);
    assert.equal(await commit(1,{at:closed,active:{}},[],results),false);
    assert.equal((await work()).length,1);
    await ack(id('EURUSD') + ':CONFIRMED:vip_forex_gold');
    assert.equal((await work()).length,2);
    await ack(id('EURUSD') + ':CONFIRMED:vip_forex_gold');
    assert.equal((await work()).length,2);
    const payload = (await db.query<{id:string,payload:any}>("select id,payload from canonical_lifecycle_events where event_type='VIP_FX_REFERENCE_RESULT' and payload->>'outcome'='STOP'")).rows[0];
    const truth = {entityType:'lifecycle_event',entityId:payload.id,eventType:'VIP_FX_REFERENCE_RESULT',eventVersion:1,
      occurredAt:new Date(closed).toISOString(),payload:payload.payload};
    const claim = {id:'fixture',...truth,customerId:null,attemptCount:1,leaseToken:'test',destination:'vip_forex_gold' as const};
    assert.equal(audienceAllows(claim,truth),false);
    assert.equal(audienceAllows({...claim,destination:'admin'},truth),true);
    assert.equal(audienceAllows({...claim,destination:'free'},truth),false);
    assert.match(renderCanonicalTruth(truth,'admin')[0].text,/STOP HIT[\s\S]*broker BID chart/);
    assert.throws(()=>renderCanonicalTruth(truth,'vip_forex_gold'),/STOP_OUTCOME_ADMIN_ONLY/);
    assert.throws(()=>renderCanonicalTruth(truth,'vip_crypto'),/STOP_OUTCOME_ADMIN_ONLY/);
    for (const row of await work()) await ack(row.event_key);
    assert.deepEqual((await paid()).map(r=>r.detail.signal_status).sort(),['STOP','TP1']);
    const freeResultCount = async (setup: string) => (await db.query(
      "select id from signal_publication_work where event_key=$1",[setup+':FREE_RESULT:free'])).rows.length;
    assert.equal(await freeResultCount(id('XAUUSD')),0);
    assert.deepEqual((await db.query('select * from my_forex_free_sample()')).rows,[]);
    await ack(id('XAUUSD') + ':FREE_PREVIEW:free');
    assert.equal(await freeResultCount(id('XAUUSD')),1);
    await ack(id('XAUUSD') + ':FREE_RESULT:free');
    await db.exec("set role authenticated; set fixture.viewer_id='22222222-2222-2222-2222-222222222222'");
    assert.deepEqual(await paid(),[]);
    const free = (await db.query<any>('select * from my_forex_free_sample()')).rows[0];
    assert.deepEqual(Object.keys(free).sort(),['reference','symbol','direction','confirmed_at','outcome','closed_at'].sort());
    assert.equal(free.outcome,'STOP');
    await assert.rejects(db.query('select * from vip_fx_calendar_snapshots'),/permission denied/);
    await db.exec("reset role; set fixture.viewer_id='11111111-1111-1111-1111-111111111111'");
    const opened=now+86400000, exit=opened+7200000, setup='vip-v1:FX-GOLD-H1-MOMENTUM:XAUUSD:LONG:'+opened;
    const window={zone_low:99.3,zone_high:100.7,entry_deadline_ms:opened+960000,exit_ms:exit};
    const next=events.slice(0,2).map((e,i)=>({...e,strategy_id:'FX-GOLD-H1-MOMENTUM',sl:98,tp1:101.5,tp2:101.5,
      timestamp_utc:new Date(opened).toISOString(),...(i?{parent_conditional_id:setup,entry_window:window}:{conditional_id:setup})}));
    const stored={at:opened,active:{[setup]:{published:true,primaryDone:false,lastAt:opened,entryWindow:window}}};
    for(const invalid of [{...window,zone_low:97},{...window,entry_deadline_ms:opened}]){
      await assert.rejects(commit(2,{...stored,active:{[setup]:{...stored.active[setup],entryWindow:invalid}}},
        [next[0],{...next[1],entry_window:invalid}],[]),/VIP_FX_ENTRY_WINDOW_INVALID/);
    }
    await assert.rejects(commit(2,stored,[next[0],{...next[1],entry_window:{...window,exit_ms:exit+900000}}],[]),/VIP_FX_ENTRY_WINDOW_INVALID/);
    assert.equal(await commit(2,stored,next,[]),true);
    await ack(setup+':CONFIRMED:vip_forex_gold');
    assert.deepEqual((await paid())[0].detail.entry_window,window);
    await ack(setup+':FREE_PREVIEW:free');
    const result={setupId:setup,outcome:'TIME',closedAt:exit,exitPrice:100.25};
    const close=(rs:object[])=>commit(3,{at:exit,active:{}},[],rs);
    for(const bad of [[{...result,closedAt:exit-900000}],[{...result,exitPrice:110}],[result,result]])
      await assert.rejects(close(bad),/VIP_FX_TIME_EXIT_INVALID/);
    assert.equal(await close([result]),true);
    assert.equal(await close([result]),false);
    await ack(setup+':PRIMARY_RESULT:vip_forex_gold');
    assert.equal((await paid())[0].detail.signal_status,'TIME');
    assert.equal((await paid())[0].detail.exit_price,100.25);
    const timedPayload=(await db.query<any>("select payload from canonical_lifecycle_events where event_key=$1",[setup+':PRIMARY_RESULT'])).rows[0].payload;
    assert.match(renderCanonicalTruth({...truth,payload:timedPayload},'vip_forex_gold')[0].text,/TIME EXIT[\s\S]*Price: <b>100.25<\/b>[\s\S]*broker BID chart/);
    assert.equal(await freeResultCount(setup),1);
    await ack(setup+':FREE_RESULT:free');
    const timed=(await db.query<any>('select * from my_forex_free_sample()')).rows[0];
    assert.deepEqual(Object.keys(timed).sort(),Object.keys(free).sort());
    assert.equal(timed.outcome,'TIME');
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from my_forex_vip_activity()'),/permission denied/);
  } finally { await db.close(); }
});
