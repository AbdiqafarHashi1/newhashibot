import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {ownerApprovedExecutionReleases,ownerApprovedExecutionReleaseIds,isSourceBoundOwnerExecutionRelease} from '../../supabase/functions/_shared/owner-approved-execution-catalog.ts';
import {assertOwnerApprovedExecutionLineage,ownerApprovedReleaseScope,OWNER_APPROVED_PERFORMANCE} from '../../supabase/functions/_shared/owner-approved-release.ts';
import {executionStrategyChoices,validateExecutionStrategySelection} from '../../supabase/functions/_shared/execution-strategy-selection.ts';
import {defaultTierStrategies} from '../../supabase/functions/_shared/execution-tier-presets.ts';
const rows=ownerApprovedExecutionReleases(),gold=rows.find(r=>r.strategy_id==='forex.custom-replacement-gold-rsi-h1-v1')!;
function evidence(){const f=gold.immutable_configuration.strategies[0];return {account:{id:'customer-account',customer_id:'customer',account_mode:'PROP_INSTANT',environment:'live',policy_overrides:{policy_configuration:{allowedStrategies:[gold.strategy_id]}}},product:'FOREX_PROP',owner_approved_release:structuredClone(gold),owner_approved_selection_valid:true,signal:{strategy_id:gold.strategy_id,strategy_version:gold.strategy_version,symbol:'XAUUSD',timeframe:'1h'},strategy_plan:{identity:{strategy_id:gold.strategy_id,strategy_version:gold.strategy_version,certification_status:'RESEARCH'},provenance:{owner_approved_release_id:gold.id,owner_approved_release_version:gold.release_version,owner_approved_configuration_hash:gold.configuration_hash,measured_release_id:null,evaluated_parameters:{...f.parameters}}}}}
test('owner approval opens retained live selections for customers without promoting measured qualification',()=>{
 for(const [provider,mode] of [['BINANCE','PERSONAL'],['BYBIT','PERSONAL'],['MT5_PERSONAL','PERSONAL'],['MT5_PROP','PROP_EVALUATION'],['MT5_PROP','PROP_FUNDED'],['MT5_PROP','PROP_INSTANT']]){
  const ids=ownerApprovedExecutionReleaseIds(provider,'live',mode,rows);assert.ok(ids.length>0,provider+mode);
  const choices=executionStrategyChoices(provider,'live',[],ids);assert.equal(choices.length,ids.length);
  assert.deepEqual(validateExecutionStrategySelection(provider,'live',[ids[0]],[],ids),[ids[0]]);
  assert.ok(defaultTierStrategies(provider,'live',mode,ids).length>0,provider+mode+' defaults');
 }
 assert.deepEqual(ownerApprovedExecutionReleaseIds('BINANCE','demo','PERSONAL',rows),[]);
 assert.deepEqual(ownerApprovedExecutionReleaseIds('MT5_PERSONAL','live','PROP_INSTANT',rows),[]);
 assert.deepEqual(ownerApprovedExecutionReleaseIds('MT5_PROP','live','PERSONAL',rows),[]);
 const id='crypto.custom-personal-sr-v2';assert.throws(()=>validateExecutionStrategySelection('BYBIT','live',[id],[id]),/INVALID_ACCOUNT/);
 assert.ok(!rows.some(r=>r.strategy_id==='crypto.execution-first-retest-scalp'));
 const result=assertOwnerApprovedExecutionLineage(evidence());assert.equal(result.eligibility.version,'owner-approved-release-admission/v1');assert.equal(result.eligibility.qualifiedSetId,null);assert.equal(result.eligibility.qualifiedSetVersion,null);assert.equal(result.release.performance_status,OWNER_APPROVED_PERFORMANCE);
});
test('source, frozen configuration, state, mode and parameter drift revoke approval',()=>{
 for(const mutate of [(x:any)=>x.owner_approved_release.state='DISABLED',(x:any)=>x.owner_approved_release.source_reference='client-claim',(x:any)=>x.owner_approved_release.id='not-a-uuid',(x:any)=>x.owner_approved_release.immutable_configuration.strategies[0].minScore=0,(x:any)=>x.owner_approved_selection_valid=false,(x:any)=>x.account.environment='testnet',(x:any)=>x.signal.symbol='EURUSD',(x:any)=>x.signal.timeframe='15m',(x:any)=>x.strategy_plan.provenance.evaluated_parameters.entry_engine_version=2,(x:any)=>x.strategy_plan.provenance.measured_release_id='fabricated',(x:any)=>x.account.policy_overrides.policy_configuration.allowedStrategies=[]]){
  const x=evidence();mutate(x);assert.throws(()=>assertOwnerApprovedExecutionLineage(x),/OWNER_APPROVED/);
 }
 const r=structuredClone(gold);r.immutable_configuration.strategies[0].symbols.push('EURUSD');assert.equal(isSourceBoundOwnerExecutionRelease(r),false);
 const scope={strategyId:gold.strategy_id,strategyVersion:gold.strategy_version,product:'FOREX_PROP' as const,market:'FOREX' as const,accountMode:'PROP_INSTANT',environment:'live'};
 assert.equal(ownerApprovedReleaseScope(r,scope),false);
});
test('committed owner execution seeds match the current source definitions exactly',async()=>{
 const sql=await readFile('supabase/migrations/20261212130000_customer_owner_approved_releases.sql','utf8');
 const seed=JSON.parse(sql.split('$releases$')[1]);assert.deepEqual(seed,rows);assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
 assert.ok(rows.every(r=>isSourceBoundOwnerExecutionRelease(r)));assert.ok(rows.every(r=>r.immutable_configuration.strategies[0].symbols.length>0));
});
