import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createStrategyDatabase,strategyPacket,completeContext,recordCandidate,planPacket,admit,row,frozen} from './strategyGpt.database.fixtures.ts';
import {aiOpportunityHash} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {forexWeekendEntryAllowed,crossesForexWeekend} from '../../supabase/functions/_shared/forex-weekend-policy.ts';

const migration='20261219004806_forex_weekend_entry_policy.sql';
test('database and runtime session authority agree across DST and protect new entries without freezing existing lifecycle rows',async()=>{
 const db=await createStrategyDatabase();
 try{
  await db.exec(frozen(await readFile('supabase/migrations/'+migration,'utf8')));
  for(const when of ['2026-12-18T21:58:59Z','2026-12-18T21:59:00Z','2026-12-20T22:05:00Z','2026-12-20T23:05:00Z',
   '2026-03-06T21:59:00Z','2026-03-08T21:05:00Z','2026-10-30T20:59:00Z','2026-11-01T22:05:00Z']){
   for(const symbol of ['EURUSDUSDT','XAUUSDT']){
    const now=Date.parse(when),end=now+48*3600000;
    const r=await row(db,'select hashibot_private.forex_weekend_entry_allowed($1,$2,$3) entry,hashibot_private.forex_weekend_horizon_allowed($1,$2,$4,$3) horizon',
     ['forex',when,symbol,new Date(end).toISOString()]);
    assert.equal(r.entry,forexWeekendEntryAllowed('forex',now,symbol),when+symbol);
    assert.equal(r.horizon,!crossesForexWeekend(now,end,symbol),when+symbol);
   }
   assert.equal((await row(db,"select hashibot_private.forex_weekend_entry_allowed('crypto',$1,'BTCUSDT') ok",[when])).ok,true);
  }
  const permissions=await row(db,"select has_function_privilege('anon','hashibot_private.forex_weekend_entry_allowed(text,timestamptz,text)','execute') anon,has_function_privilege('authenticated','hashibot_private.forex_weekend_entry_allowed(text,timestamptz,text)','execute') authenticated,has_function_privilege('service_role','public.ai_opportunity_publication_truth(text,text)','execute') service");
  assert.deepEqual(permissions,{anon:false,authenticated:false,service:true});
  const p=await strategyPacket(db),c=await completeContext(db,p);await recordCandidate(db,p,c);
  const packet=await planPacket(p,c);assert.equal((await admit(db,p.candidate.id,packet)).allowed,true,'current weekday source admission is unchanged');
  const base=await row(db,'select * from ai_opportunity_plans where id=$1',[packet.plan.id]);
  async function seed(status:string,symbol:string){
   const id=crypto.randomUUID(),plan=structuredClone(base.plan),state={...base.state,opportunityId:id,status};
   plan.id=id;plan.market='forex';plan.symbol=symbol;plan.sourceSymbol=symbol;plan.provenance.planHash='';
   plan.provenance.planHash=await aiOpportunityHash(plan);state.planHash=plan.provenance.planHash;
   await db.query('insert into ai_opportunity_plans(id,plan_hash,plan,state,status,version,policy_version,mode,run_id,free_sampled) values($1,$2,$3,$4,$5,1,$6,$7,$8,false)',
    [id,plan.provenance.planHash,JSON.stringify(plan),JSON.stringify(state),status,base.policy_version,base.mode,base.run_id]);
   return {id,plan,state};
  }
  // Seed pre-existing commercial rows on the weekday. They use the real table,
  // immutable-source triggers and original run, with no provider calls.
  const active=await seed('ACTIVE','XAUUSDT'),watch=await seed('WATCH','EURUSDUSDT');
  await db.query("select set_config('fixture.ai.now','2030-01-05T12:00:00Z',false)");
  await assert.rejects(()=>seed('ACTIVE','GBPUSDUSDT'),/AI_FOREX_WEEKEND_CLOSED/);
  await assert.rejects(()=>db.query("update ai_opportunity_plans set status='ACTIVE',state=jsonb_set(state,'{status}','\"ACTIVE\"') where id=$1",[watch.id]),/AI_FOREX_WEEKEND_CLOSED/);
  await db.query("update ai_opportunity_plans set version=2,state=state||'{\"version\":2,\"holdReason\":null}' where id=$1",[active.id]);
  await db.query("update ai_opportunity_plans set status='CLOSED',state=state||'{\"status\":\"CLOSED\",\"closeReason\":\"SL\"}' where id=$1",[active.id]);
  assert.equal((await row(db,'select status from ai_opportunity_plans where id=$1',[active.id])).status,'CLOSED');
  const event={id:active.id+':ACTIVE:fixture',opportunityId:active.id,planHash:active.plan.provenance.planHash,type:'ACTIVE'};
  await db.query("insert into ai_opportunity_events(id,opportunity_id,plan_hash,event_type,occurred_at,version,event,state) values($1,$2,$3,'ACTIVE',fixture_ai_now(),1,$4,$5)",
   [event.id,active.id,event.planHash,JSON.stringify(event),JSON.stringify(active.state)]);
  assert.equal((await row(db,"select ai_opportunity_publication_truth($1,'vip_forex_gold') decision",[event.id])).decision.reason,'AI_FOREX_WEEKEND_CLOSED','a queued entry cannot publish after the close');
  const diagnostic={...event,id:active.id+':DATA_GAP:fixture',type:'DATA_GAP',reason:'AI_BYBIT_ENTRY_HELD:AI_BYBIT_FUNDING_COST_LIMIT'};
  await db.query("insert into ai_opportunity_events(id,opportunity_id,plan_hash,event_type,occurred_at,version,event,state) values($1,$2,$3,'DATA_GAP',fixture_ai_now(),1,$4,$5)",
   [diagnostic.id,active.id,diagnostic.planHash,JSON.stringify(diagnostic),JSON.stringify(active.state)]);
  const overview=(await row(db,'select ai_opportunity_overview() value')).value;
  assert.equal(overview.recent_diagnostics.length,1);
  assert.equal(overview.recent_diagnostics[0].reason,diagnostic.reason);
  assert.equal(overview.recent_diagnostics[0].current_status,'CLOSED');
  assert.equal(overview.recent_diagnostics[0].current_hold_reason,null);
  assert.equal((await row(db,'select event_type from ai_opportunity_events where id=$1',[diagnostic.id])).event_type,'DATA_GAP','historical event remains immutable');
  const body=(await row(db,"select pg_get_functiondef('public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb)'::regprocedure) body")).body;
  assert.match(body,/forex_weekend_horizon_allowed/);assert.doesNotMatch(body,/extract\(isodow from at_time at time zone 'UTC'\)/);
 }finally{await db.close();}
});
