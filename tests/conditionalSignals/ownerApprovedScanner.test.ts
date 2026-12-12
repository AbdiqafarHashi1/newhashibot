import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {ownerApprovedExecutionReleases} from '../../supabase/functions/_shared/owner-approved-execution-catalog.ts';
import {assertOwnerApprovedExecutionLineage} from '../../supabase/functions/_shared/owner-approved-release.ts';
import {watchedStrategyCatalog} from '../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {watchedStreams,watchedHigherTimeframe} from '../../supabase/functions/_shared/watched-streams.ts';
import {discoverWatchedStrategies} from '../../supabase/functions/_shared/watched-strategy-discovery.ts';
import {entryPolicyOwnerApproved,entryPolicyQualified} from '../../supabase/functions/_shared/entry-decision.ts';
import {currentWatchQualification} from '../../supabase/functions/_shared/frozen-strategy-confirmation.ts';
import {conditionalCost} from '../../supabase/functions/_shared/conditional-market.ts';
import {watchedCryptoInstrument} from '../../supabase/functions/_shared/strategy-runtime-parameters.ts';
import {bootstrapMissionDatabase,missionStore} from './mission1-database-fixture.ts';

const releases=ownerApprovedExecutionReleases();
const definitions=()=>watchedStrategyCatalog([],[],undefined,releases);
const fixture=JSON.parse(readFileSync('tests/mission2/fixtures/native-gold-momentum.json','utf8'));
function nativeSetup(){
 const d=definitions().find(d=>d.id==='gold.native-momentum-15-48-2-5')!,last=fixture.candles.at(-1);
 const a=discoverWatchedStrategies({definitions:[d],symbol:'XAUUSD',tf:'15m',rows:fixture.candles,now:Date.parse(fixture.evaluatedAt),spreadPrice:last.ask_close-last.close,spreadObservedAt:fixture.evaluatedAt});
 assert.equal(a.setups.length,1,JSON.stringify(a.observations));
 return a.setups[0];
}

test('every source-approved execution profile reaches its exact scanner streams without a fabricated measured release',()=>{
 const ds=definitions(),streams=new Set(watchedStreams(ds).map(s=>`${s.symbol}:${s.tf}`));
 for(const r of releases){
  const d=ds.find(d=>d.id===r.strategy_id)!;
  assert.equal(d.config.enabled,true,r.strategy_id);assert.equal(d.lifecycle,'ENABLED');assert.equal(d.publicationMode,'LIVE');
  assert.equal(d.certification,'RESEARCH');assert.equal(entryPolicyQualified(d.config),false);assert.equal(entryPolicyOwnerApproved(d.config),true);
  assert.deepEqual(d.config.params,r.immutable_configuration.strategies[0].parameters);
  for(const s of d.config.allowed_symbols)for(const tf of d.config.allowed_timeframes)assert(streams.has(`${s}:${tf}`),`${r.strategy_id} missing ${s}:${tf}`);
 }
 for(const key of ['BTCUSDT:1d','LTCUSDT:4h','SUIUSDT:5m','1000PEPEUSDT:15m','1000SHIBUSDT:4h'])assert(streams.has(key),key);
 assert.equal(watchedHigherTimeframe('4h'),'1d');assert.equal(watchedHigherTimeframe('1d'),'1d');
 for(const symbol of ['SUIUSDT','1000PEPEUSDT','APTUSDT','INJUSDT'])assert.equal(conditionalCost(symbol,100,'USDT_PERPETUAL').price,.16);
 for(const stream of watchedStreams(ds).filter(s=>s.symbol.endsWith('USDT'))){
  const venue=watchedCryptoInstrument(ds,stream.symbol,stream.tf);
  assert.equal(watchedCryptoInstrument(ds,stream.symbol,watchedHigherTimeframe(stream.tf)),venue,'higher-timeframe venue drift');
  if(venue==='USDT_PERPETUAL')assert.equal(watchedCryptoInstrument(ds,'BTCUSDT',stream.tf),venue,'anchor venue drift');
 }
 const r=releases[0],altered={...r,immutable_configuration:{...r.immutable_configuration,strategies:[{...r.immutable_configuration.strategies[0],minScore:0}]}};
 assert.equal(watchedStrategyCatalog([],[],undefined,[altered]).find(d=>d.id===r.strategy_id)!.config.enabled,false);
 assert.equal(watchedStrategyCatalog([],[],undefined,[{...r,state:'DISABLED'}]).find(d=>d.id===r.strategy_id)!.config.enabled,false);
 assert.equal(watchedStrategyCatalog().find(d=>d.id===r.strategy_id)!.config.enabled,false);
});

test('real native Gold evaluator preserves owner approval through the entry plan and revocation check',()=>{
 const s=nativeSetup(),p=s.origin!.plan;
 assert.equal(s.status,'ACTIVE');assert.equal(s.entryDecision!.kind,'IMMEDIATE_CONFIRMED');assert.equal(s.entryDecision!.authorizationScope,'OWNER_APPROVED');assert.equal(s.entryDecision!.executionEligible,true);
 assert.equal(p.identity.certification_status,'RESEARCH');assert.equal(p.provenance.measured_release_id,null);
 assert.equal(currentWatchQualification(s,definitions()),true);
 assert.equal(currentWatchQualification(s,watchedStrategyCatalog()),false);
 const r=releases.find(r=>r.strategy_id===s.strategy)!;
 const evidence={owner_approved_selection_valid:true,owner_approved_release:r,product:'FOREX_PERSONAL',account:{account_mode:'PERSONAL',environment:'live',policy_overrides:{policy_configuration:{allowedStrategies:[s.strategy]}}},signal:{strategy_id:s.strategy,strategy_version:s.origin!.version,symbol:s.symbol,timeframe:s.timeframe},strategy_plan:p};
 const authority=assertOwnerApprovedExecutionLineage(evidence);
 assert.equal(authority.eligibility.qualifiedSetId,null);assert.equal(authority.eligibility.version,'owner-approved-release-admission/v1');
 assert.throws(()=>assertOwnerApprovedExecutionLineage({...evidence,owner_approved_selection_valid:false}),/CURRENT_OWNER_APPROVED/);
 assert.throws(()=>assertOwnerApprovedExecutionLineage({...evidence,strategy_plan:{...p,provenance:{...p.provenance,evaluated_parameters:{invented:1}}}}),/LINEAGE_MISMATCH/);
});

test('native discovery → current SQL approval → one durable execution signal; execution-only approval cannot publish VIP',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse(fixture.evaluatedAt)});
 const db=new PGlite();try{
  await bootstrapMissionDatabase(db);
  await db.exec('grant usage on schema auth to service_role;');
  // Install the exact production table and source-bound rows. Account authority
  // has its own complete production migration fixture; no account is invented here.
  const approval=readFileSync('supabase/migrations/20261212130000_customer_owner_approved_releases.sql','utf8');
  await db.exec(approval.slice(0,approval.indexOf('create table public.customer_execution_owner_approvals'))+'commit;');
  await db.exec(readFileSync('supabase/migrations/20261212140000_owner_approved_scanner_routes.sql','utf8'));
  await db.exec('set role service_role');
  const s=nativeSetup(),store=missionStore(db);
  const forged=structuredClone(s);forged.origin!.configuration.min_rr=.01;
  await assert.rejects(store.admit(forged),/CURRENT_OWNER_APPROVED_WATCH_RELEASE_REQUIRED/);
  assert.equal((await db.query('select * from signals')).rows.length,0);
  assert.equal(await store.admit(s),true);assert.equal(await store.admit(s),false);
  const signals=(await db.query<any>('select * from signals')).rows;
  assert.equal(signals.length,1);assert.equal(signals[0].strategy_id,s.strategy);assert.equal(signals[0].status,'active');
  const plan=(await db.query<any>('select strategy_plan from certified_strategy_plans')).rows[0].strategy_plan;
  assert.equal(plan.provenance.owner_approved_release_id,s.origin!.plan.provenance.owner_approved_release_id);
  assert.equal(plan.provenance.measured_release_id,null);assert.equal(plan.identity.certification_status,'RESEARCH');
  assert.deepEqual((await db.query<any>('select distinct destination from signal_publication_work')).rows.map(r=>r.destination),['admin']);
  assert.equal((await db.query('select * from conditional_free_samples')).rows.length,0);
  await db.exec('reset role');
  await db.query("update owner_approved_strategy_releases set state='DISABLED' where strategy_id=$1",[s.strategy]);
  await db.exec('set role service_role');
  const revoked=structuredClone(s);revoked.id+=':revoked';revoked.entryDecision!.opportunityId=revoked.id;
  await assert.rejects(store.admit(revoked),/CURRENT_OWNER_APPROVED_WATCH_RELEASE_REQUIRED/);
  assert.equal((await db.query('select * from signals')).rows.length,1);
 }finally{await db.close();}
});
