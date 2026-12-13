import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMt5EntryCommand} from '../../supabase/functions/_shared/mt5-phase-e-execution.ts';
import {boundMt5MarginEvidence} from '../../supabase/functions/_shared/mt5-native-margin-evidence.ts';

const now='2026-12-11T12:00:00.000Z';
function input(full=false):Parameters<typeof createMt5EntryCommand>[0]{
  return {lineage:{decisionId:'decision',intentId:'intent',signalId:'signal',customerId:'customer',executionAccountId:'account',immutableAccountIdentity:'identity',provider:'MT5_PERSONAL',decision:'ALLOW',policyProfileId:'profile',policyVersion:'opaque:v4',brainVersion:'brain/v1',authorizedRiskPct:.5,approvedQuantity:1,evaluatedAt:now},
    route:{provider:'MT5_PERSONAL',executionAccountId:'account',mt5AccountId:'terminal',customerId:'customer',immutableAccountIdentity:'identity',bridgeId:'bridge',assignedBridgeId:'bridge',accountMode:'PERSONAL',environment:'DEMO',executionEnabled:true,operational:true,providerHealth:'HEALTHY',lastHeartbeatAt:now},
    executionPlanId:'ai-plan',deterministicOrderId:'entry',symbol:'EURUSD',side:'BUY',stopLoss:90,takeProfit1:full?120:110,takeProfit2:120,now,maximumIntentAgeMs:120000,maximumHoldingSeconds:300,aiMarket:'forex',
    aiManagement:{schema:'ai-execution-management/v1',opportunityId:'11111111-1111-4111-8111-111111111111',planHash:'a'.repeat(64),kind:full?'FULL_TARGET':'TP1_THEN_RUNNER',tp1Fraction:full?1:.4,breakEvenAfterTp1:!full,maxHoldingSeconds:300},
    nativeChildOrders:[...(!full?[{role:'ENTRY_TP1',symbol:'EURUSD',side:'buy',quantity:.4,sl:90,tp:110,client_order_id:'first'}]:[]),{role:'ENTRY_TP2',symbol:'EURUSD',side:'buy',quantity:full?1:.6,sl:90,tp:120,client_order_id:'last'}]};
}
test('AI full target and explicit runner preserve exact descriptor, quantity, fixed exits and horizon across MT5 modes',()=>{
  for(const full of [true,false])for(const mode of ['PERSONAL','PROP_EVALUATION','PROP_INSTANT','PROP_FUNDED'] as const){
    const x=input(full),provider=mode==='PERSONAL'?'MT5_PERSONAL':'MT5_PROP';x.route={...x.route,provider,accountMode:mode};x.lineage={...x.lineage,provider};
    const result=createMt5EntryCommand(x);assert.deepEqual(result.payload.ai_management,x.aiManagement);assert.equal(result.payload.maximum_holding_seconds,300);assert.equal(result.payload.ai_market,'forex');
    const children=result.payload.native_child_orders as any[];assert.equal(children.length,full?1:2);assert.equal(children.reduce((n,c)=>n+c.quantity,0),1);assert.equal(result.payload.trailing_policy,undefined);
  }
});
test('AI command rejects changed partial, horizon, missing market and actual stale or wrong-account authority',()=>{
  const bads=[(x:ReturnType<typeof input>)=>{x.maximumHoldingSeconds=600;},(x:ReturnType<typeof input>)=>{x.aiMarket=undefined;},(x:ReturnType<typeof input>)=>{x.nativeChildOrders![0].quantity=.5;},(x:ReturnType<typeof input>)=>{x.route.executionAccountId='another';},(x:ReturnType<typeof input>)=>{x.route.lastHeartbeatAt='2026-12-10T12:00:00Z';}];
  for(const mutate of bads){const x=input();mutate(x);assert.throws(()=>createMt5EntryCommand(x));}
});
test('weekend AI crypto CFDs use validated source market across roster, while Forex retains the weekend block',()=>{
  const x=input(true);x.now=x.lineage.evaluatedAt=x.route.lastHeartbeatAt='2026-12-13T12:00:00Z';x.symbol='AVAXUSD.b';x.nativeChildOrders=[{...x.nativeChildOrders![0],symbol:x.symbol}];
  assert.throws(()=>createMt5EntryCommand(x),/WEEKEND/);x.aiMarket='crypto';assert.equal(createMt5EntryCommand(x).payload.ai_market,'crypto');
});
test('native margin evidence is bound to account, bridge, server, exact symbol and fresh quote; missing is not zero',()=>{
  const scope={accountId:'account',bridgeId:'bridge',server:'broker-demo',symbol:'EURUSD.r'},e={schema:'mt5-native-margin/v1',evidence_id:'a'.repeat(64),account_login:'123',account_server:'broker-demo',account_currency:'USD',leverage:30,broker_symbol:'EURUSD.r',reference_volume:.01,bid:1.1,ask:1.1001,buy_margin:36.67,sell_margin:36.66,observed_at:now,tick_at:now};
  const receipt=boundMt5MarginEvidence(e,scope,now)!;assert.equal(receipt.account_id,'account');assert.equal(receipt.buy_margin,36.67);assert.equal(receipt.leverage,30);assert.equal(receipt.commission_per_lot,undefined);assert.equal(boundMt5MarginEvidence(null,scope,now),null);
  for(const change of [{account_server:'other'},{broker_symbol:'XAUUSD'},{account_currency:''},{leverage:0},{buy_margin:null},{observed_at:'2026-12-10T12:00:00Z'},{tick_at:'2026-12-10T12:00:00Z'}])assert.throws(()=>boundMt5MarginEvidence({...e,...change},scope,now),/MARGIN_EVIDENCE/);
});
