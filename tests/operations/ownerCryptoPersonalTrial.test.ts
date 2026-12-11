import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ownerPersonalChoices,validateOwnerPersonalTrial,ownerPersonalProfile,ownerPersonalSignalAllowed,ownerPersonalRisk,planOwnerPersonalEntry} from '../../supabase/functions/_shared/owner-crypto-personal-trial.ts';
const a={id:'account',customer_id:'owner',provider:'bybit',environment:'demo',account_mode:'PERSONAL',policy_version:'v1'};
const choice=ownerPersonalChoices().find(x=>x.id==='crypto.custom-personal-impulse-v2')!;
const choices=ownerPersonalChoices();
const draft=validateOwnerPersonalTrial(a,'owner',[choice.id],1);
const account={...a,policy_overrides:{owner_crypto_personal_trial:{...draft,customer_id:a.customer_id,execution_account_id:a.id,policy_version:a.policy_version,profile_revision:'revision'}}};
const signal={engine:choice.id,symbol:choice.symbols[0],side:1,reference:100,stop:98,rewardR:choice.reward,firstRewardR:choice.first,maximumHoldMs:choice.hold*900000,custom_version:choice.id,owner_personal_trial:true,fillRelative:false};
const facts={equity:10000,balance:10000,startingBalance:10000,dayOpenBalance:10000,peakEquity:10000,openStopRiskCash:0,grossNotional:0,pendingEntries:0,openSymbols:[]};
test('owner trial offers four custom versions and three H4 configurations without measured releases',()=>{
 assert.equal(choices.length,7);
 assert.equal(new Set(choices.map(x=>x.id)).size,7);
 assert.ok(ownerPersonalProfile(account));
 assert.throws(()=>validateOwnerPersonalTrial(a,'another-owner',[choice.id],1),/OWNER_BYBIT_PERSONAL/);
 assert.throws(()=>validateOwnerPersonalTrial({...a,account_mode:'PROP_FUNDED'},'owner',[choice.id],1),/OWNER_BYBIT_PERSONAL/);
 assert.throws(()=>validateOwnerPersonalTrial({...a,environment:'live'},'owner',[choice.id],1),/RISK_LIMIT/);
 assert.equal(validateOwnerPersonalTrial({...a,environment:'live'},'owner',[choice.id],.25).risk_pct,.25);
});
test('native trial uses exact selected ID and protection geometry',()=>{
 assert.equal(ownerPersonalSignalAllowed(account,signal),true);
 assert.equal(ownerPersonalSignalAllowed(account,{...signal,custom_version:'unselected'}),false);
 assert.equal(ownerPersonalSignalAllowed(account,{...signal,rewardR:8}),false);
 assert.equal(ownerPersonalSignalAllowed({...account,policy_version:'changed'},signal),false);
 const decision=ownerPersonalRisk(draft,facts);assert.equal(decision.action,'ENTER');assert.equal(decision.risk,.01);
 const plan=planOwnerPersonalEntry(account,signal,facts,decision.risk)!;
 assert.equal(plan.partial,true);assert.equal(plan.reward,choice.reward);assert.ok(plan.quantity>0);
 assert.equal(planOwnerPersonalEntry(account,signal,{...facts,openSymbols:[signal.symbol]},.01),null);
});
test('risk guards and pending reconciliation remain mandatory',()=>{
 assert.equal(ownerPersonalRisk(draft,{...facts,equity:9399}).reason,'PERSONAL_DAILY_GUARD');
 assert.equal(ownerPersonalRisk(draft,{...facts,equity:7999,dayOpenBalance:8200}).reason,'PERSONAL_DRAWDOWN_GUARD');
 assert.equal(ownerPersonalRisk(draft,{...facts,pendingEntries:1}).action,'HOLD');
 assert.equal(ownerPersonalRisk(draft,{...facts,openStopRiskCash:400}).risk,0);
});
