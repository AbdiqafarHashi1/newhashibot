import assert from 'node:assert/strict';
import test from 'node:test';
import {admitCertifiedBinanceEntry, binanceLifecycleLabel, certifiedBinanceProtectionErrors} from '../../supabase/functions/_shared/binance-certified-entry-monitor.ts';

const order={orderId:321,clientOrderId:'cert',symbol:'BTCUSDT',side:'BUY',status:'FILLED',origQty:'0.02',executedQty:'0.02'};
const evidence={symbol:'BTCUSDT',direction:'buy',clientId:'cert',orderId:'',approved:.02,position:.02,order};
test('recovers entry from deterministic client id and bounds position to its confirmed fill',()=>{
  assert.deepEqual(admitCertifiedBinanceEntry(evidence),{id:'321',action:'terminal'});
  assert.throws(()=>admitCertifiedBinanceEntry({...evidence,order:null}),/IDENTITY_UNCONFIRMED/);
  assert.throws(()=>admitCertifiedBinanceEntry({...evidence,order:{...order,clientOrderId:'other'}}),/IDENTITY_UNCONFIRMED/);
  assert.throws(()=>admitCertifiedBinanceEntry({...evidence,orderId:'999'}),/IDENTITY_UNCONFIRMED/);
  assert.throws(()=>admitCertifiedBinanceEntry({...evidence,position:-.01}),/OWNERSHIP_UNCONFIRMED/);
  assert.throws(()=>admitCertifiedBinanceEntry({...evidence,position:.021}),/OWNERSHIP_UNCONFIRMED/);
});
test('working partial must cancel remaining entry, while flat unfilled continues as pending',()=>{
  const partial={...order,status:'PARTIALLY_FILLED',executedQty:'.01'};
  assert.equal(admitCertifiedBinanceEntry({...evidence,position:.01,order:partial}).action,'cancel_remainder');
  assert.equal(admitCertifiedBinanceEntry({...evidence,position:.01,order:{...partial,status:'CANCELED'}}).action,'terminal');
  assert.equal(admitCertifiedBinanceEntry({...evidence,position:0,order:{...order,status:'NEW',executedQty:'0'}}).action,'wait');
});
test('live conditional verification requires active state and complete, size-matched protection fields',()=>{
  const ask={side:'SELL',type:'TAKE_PROFIT_MARKET',quantity:.01,triggerPrice:70000};
  const good={side:'SELL',orderType:'TAKE_PROFIT_MARKET',quantity:'.01',triggerPrice:'70000',reduceOnly:true,algoStatus:'NEW'};
  assert.deepEqual(certifiedBinanceProtectionErrors(good,ask),[]);
  assert.ok(certifiedBinanceProtectionErrors({...good,reduceOnly:undefined},ask).includes('not_reduce_only'));
  assert.ok(certifiedBinanceProtectionErrors({...good,triggerPrice:undefined},ask).includes('wrong_trigger_price'));
  assert.ok(certifiedBinanceProtectionErrors({...good,quantity:undefined},ask).includes('wrong_quantity'));
  assert.ok(certifiedBinanceProtectionErrors({...good,algoStatus:'CANCELED'},ask).includes('not_working'));
  assert.equal(binanceLifecycleLabel('live'),'BINANCE LIVE');
  assert.match(binanceLifecycleLabel('testnet'),/NOT LIVE/);
});
