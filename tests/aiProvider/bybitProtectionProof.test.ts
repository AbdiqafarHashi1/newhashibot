import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bybitNativeProtectionProof} from '../../supabase/functions/_shared/bybit-native-protection-proof.ts';

const position={symbol:'BTCUSDT',side:'Buy',positionIdx:0,size:'1',markPrice:'100',stopLoss:'0',takeProfit:'0',tpslMode:'Full'};
const stop={symbol:'BTCUSDT',side:'Sell',positionIdx:0,orderId:'sl',orderStatus:'Untriggered',orderType:'Market',triggerBy:'MarkPrice',triggerDirection:2,triggerPrice:'95',qty:'1',cumExecQty:'0',reduceOnly:true};
const target={...stop,orderId:'tp',triggerDirection:1,triggerPrice:'110'};

test('zero native SL/TP strings never become protection evidence',()=>{
 const proof=bybitNativeProtectionProof(position,[]);
 assert.equal(proof.state,'unsafe');assert.equal(proof.sl_present,false);assert.equal(proof.tp_present,false);
 assert.equal(proof.owned_lifecycle_verified,false);
 const full=bybitNativeProtectionProof({...position,stopLoss:'95',takeProfit:'110'},[]);
 assert.equal(full.state,'protected');
 assert.equal(bybitNativeProtectionProof({...position,stopLoss:'95',takeProfit:'110',tpslMode:'Partial'},[]).state,'unsafe');
});

test('exact active close-only SL and target coverage prove current native protection',()=>{
 const proof=bybitNativeProtectionProof(position,[stop,{...target,orderId:'tp1',qty:'.5'},{...target,orderId:'tp2',qty:'.5'}]);
 assert.equal(proof.state,'protected');assert.deepEqual(proof.stop_order_ids,['sl']);assert.deepEqual(proof.target_order_ids,['tp1','tp2']);
 const partial=bybitNativeProtectionProof(position,[stop,{...target,qty:'.5'}]);
 assert.equal(partial.state,'partially_protected');assert.equal(partial.tp_present,false);
 assert.equal(bybitNativeProtectionProof(position,[stop,{...target,qty:'.5'},{...target,qty:'.5'}]).tp_present,false);
});

test('wrong side, hedge index, status, size or trigger cannot certify protection of another position',()=>{
 for(const change of [
  {side:'Buy'}, {positionIdx:1}, {positionIdx:undefined}, {orderStatus:'Cancelled'}, {reduceOnly:false},
  {qty:'.5'}, {cumExecQty:'.5'}, {triggerPrice:'105'}, {triggerDirection:1}, {orderType:'Limit'}, {triggerBy:undefined}, {symbol:'ETHUSDT'},
 ])assert.equal(bybitNativeProtectionProof(position,[{...stop,...change},target]).sl_present,false,JSON.stringify(change));
 assert.equal(bybitNativeProtectionProof({...position,side:'Sell',stopLoss:'105',takeProfit:'90'},[]).state,'protected');
 assert.equal(bybitNativeProtectionProof({...position,stopLoss:'105',takeProfit:'90'},[]).state,'unsafe');
});
