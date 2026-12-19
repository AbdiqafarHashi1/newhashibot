import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const sql=readFileSync('supabase/migrations/20261219165745_demo_execution_monitor_contract.sql','utf8');
test('certified admin demo monitor can journal entry, protection and exit under the strict restored status constraint',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role anon;create role authenticated;create schema hashibot_private;
   create table connected_execution_accounts(id text,customer_id text,account_id text,execution_instance_id text,credential_ref text,
     environment text,provider text,approved boolean);
   create function hashibot_private.ai_demo_signal_mirror_scope(a public.connected_execution_accounts)
     returns jsonb language sql as $$select case when a.approved then '{"mode":"SAMPLE_ALL_PUBLISHED"}'::jsonb end$$;
   create table certified_runtime_artifacts(account_id text,execution_plan jsonb);
   create table execution_orders(execution_provider text,environment text,exchange text,symbol text,status text,raw_exchange_response jsonb,
     customer_id text,account_id text,execution_instance_id text,credential_ref text,entry_order_id text,sl_order_id text,tp2_order_id text,
     position_confirmed boolean,sl_confirmed boolean,tp1_confirmed boolean,tp2_confirmed boolean,native_protection_verified boolean,
     protected_at timestamptz,entry_filled_at timestamptz,protection_verified_at timestamptz,
     constraint execution_orders_status_phase3_check check (status = ANY (ARRAY['created'::text, 'submitted'::text, 'accepted'::text, 'partially_filled'::text, 'filled'::text, 'cancel_requested'::text, 'cancelled'::text, 'rejected'::text, 'expired'::text, 'failed'::text, 'unknown_provider_state'::text])));
   insert into execution_orders(status) values ('filled');`);
  await db.exec('begin;'+sql+'commit;');
  await db.exec('begin;'+sql+'commit;');
  for(const [provider,env,exchange] of [['bybit','demo','bybit_usdt_demo'],['binance','testnet','binance_usdm_testnet']]){
   const id='demo-'+provider,manager={kind:'FULL_TARGET',opportunityId:'signal'};
   const plan={execution_plan_id:'plan',provider:provider.toUpperCase(),routing:{account_id:id,environment:env.toUpperCase(),provider_symbol:'BTCUSDT'},ai_management:manager};
   const raw={certified_execution_plan_id:'plan',certified_execution_account_id:id,ai_management:manager};
   await db.query("insert into connected_execution_accounts values ($1,'owner','venue','instance','reference',$2,$3,true)",[id,env,provider]);
   await db.query('insert into certified_runtime_artifacts values ($1,$2)',[id,plan]);
   const insert=(payload:unknown,environment=env,status='entry_submitted')=>db.query(`insert into execution_orders
    (execution_provider,environment,exchange,symbol,status,raw_exchange_response,customer_id,account_id,execution_instance_id,credential_ref)
    values ($1,$2,$3,'BTCUSDT',$4,$5,'owner','venue','instance','reference')`,[provider,environment,exchange,status,payload]);
   await assert.rejects(insert(raw,'live'),/BINDING|check constraint/);
   await assert.rejects(insert({...raw,certified_execution_plan_id:'other'}),/BINDING/);
   await assert.rejects(insert(raw,env,'protected_native'),/BINDING/);
   await assert.rejects(insert(raw,env,'other'),/check constraint/);
   await insert(raw,env,provider==='binance'?'pending_submit':'entry_submitted');
   await db.query('update connected_execution_accounts set approved=false where id=$1',[id]);
   await assert.rejects(insert(raw),/BINDING/);
   await assert.rejects(db.query("update execution_orders set symbol='OTHER' where execution_provider=$1",[provider]),/BINDING_CHANGED/);
   const receipt={entry_fill:{order_id:'order',status:'FILLED',observed_at:'2026-12-19T00:00:00.123Z'},commands:{sl:{state:'VERIFIED'},tp2:{state:'ACKNOWLEDGED'}}};
   await db.query("update execution_orders set entry_order_id='order',status='pending_protection',raw_exchange_response=$1 where execution_provider=$2",[{...raw,ai_monitor:receipt},provider]);
   await db.query("update execution_orders set sl_order_id='stop',tp2_order_id='target',sl_confirmed=true,tp2_confirmed=true,native_protection_verified=true,position_confirmed=true,status='protected_native',trailing_active=false where execution_provider=$1",[provider]);
   const read=async()=> (await db.query<any>("select * from execution_orders where execution_provider=$1",[provider])).rows[0];
   assert.equal((await read()).protected_at,null);
   receipt.commands.tp2.state='VERIFIED';
   await db.query('update execution_orders set raw_exchange_response=$1 where execution_provider=$2',[{...raw,ai_monitor:receipt},provider]);
   const verified=await read();
   assert.ok(verified.protected_at);
   assert.equal(verified.entry_filled_at.toISOString(),receipt.entry_fill.observed_at);
   await db.query("update execution_orders set status='partially_closed' where execution_provider=$1",[provider]);
   await db.query("update execution_orders set status='synced_closed',close_reason='FULL_TARGET' where execution_provider=$1",[provider]);
   const closed=await read();
   assert.equal(closed.close_reason,'FULL_TARGET');
   assert.deepEqual(closed.protected_at,verified.protected_at);
  }
  assert.equal((await db.query("select * from execution_orders where status='filled'")).rows.length,1);
 } finally {await db.close()}
});
