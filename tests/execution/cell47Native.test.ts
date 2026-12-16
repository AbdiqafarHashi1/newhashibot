import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CELL47_SYMBOLS,cell47Risk,cell47Selection,cell47SlotAvailable} from '../../supabase/functions/_shared/cell47-profile.ts';
import {cell47AccountPlan,cell47VenueQuantity,type Cell47AccountSnapshot} from '../../supabase/functions/_shared/cell47-planner.ts';
import {cell47ConfirmedSignals} from '../../supabase/functions/_shared/cell47-signals.ts';
import {bybitV5Call} from '../../supabase/functions/_shared/bybit-v5-auth.ts';
import {cell47TelegramCallback} from '../../supabase/functions/_shared/cell47-telegram.ts';

test('CFT sizing switches at the inclusive sprint boundary and keeps the funded hysteresis',()=>{
 assert.equal(cell47Risk('CFT_2STEP','PHASE_1',25_499.99,25_000,false).risk,.0165);
 assert.equal(cell47Risk('CFT_2STEP','PHASE_1',25_500,25_000,false).risk,.022);
 assert.equal(cell47Risk('CFT_2STEP','PHASE_2',25_500,25_000,false).risk,.0195);
 assert.deepEqual(cell47Risk('CFT_2STEP','FUNDED',24_099,25_000,false),{risk:.0025,reduced:true});
 assert.equal(cell47Risk('CFT_2STEP','FUNDED',24_600,25_000,true).risk,.0025);
 assert.equal(cell47Risk('CFT_2STEP','FUNDED',24_600.01,25_000,true).risk,.0055);
});
test('beta bucket allows BTC alongside an altcoin and manual remains single-slot',()=>{
 assert.equal(cell47SlotAvailable('CFT_2STEP','SOLUSDT',['BNBUSDT']),false);
 assert.equal(cell47SlotAvailable('CFT_2STEP','BTCUSDT',['BNBUSDT']),true);
 assert.equal(cell47SlotAvailable('CFT_2STEP','BTCUSDT',['BTCUSDT']),false);
 assert.equal(cell47SlotAvailable('BREAKOUT_1STEP_MANUAL','BTCUSDT',['ETHUSDT']),false);
 assert.throws(()=>cell47Selection('BREAKOUT_1STEP_MANUAL','PHASE_2'),/STAGE_NOT_SUPPORTED/);
});
test('provider quantization preserves the risk ceiling and exactly divisible partial',()=>{
 assert.equal(cell47VenueQuantity(.365,1,.01,.01,10,true),.36);
 assert.equal(cell47VenueQuantity(81,100,.1,.1,100,true),.8);
 assert.throws(()=>cell47VenueQuantity(.12,1,.1,.1,10,true),/VENUE_MINIMUM/);
});
test('Hyro caps evaluation equity gains and only Funded runs the loss cooldown',()=>{
 const now=Date.UTC(2026,11,8,10);
 const s:Cell47AccountSnapshot={now,equity:25_600,balance:25_000,startingBalance:25_000,dayOpenBalance:25_000,
  grossNotional:0,bookedMonthProfit:0,pendingEntries:0,fundedReduced:false,openSymbols:[],recentClosed:[
   {net:-10,closedAt:now-100},{net:-20,closedAt:now-200},{net:-30,closedAt:now-300},
  ],monthEnd:false,monthLocked:false,creditedEvaluationProfit:0};
 assert.equal(cell47AccountPlan('HYRO_BYBIT_2STEP','PHASE_2',s).reason,'DAILY_PROFIT_CAP');
 assert.equal(cell47AccountPlan('HYRO_BYBIT_2STEP','PHASE_1',s).action,'ENTER');
 assert.equal(cell47AccountPlan('CFT_2STEP','FUNDED',s).reason,'FUNDED_LOSS_COOLDOWN');
 assert.equal(cell47AccountPlan('CFT_2STEP','FUNDED',{...s,balance:26_001}).reason,'PAYOUT_HARVEST');
});
test('the 10-coin scanner rejects stale or incomplete OHLCV',()=>{
 const boundary=1_800_000_000;
 const market=Object.fromEntries(CELL47_SYMBOLS.map(symbol=>[symbol,Array.from({length:1800},(_,i)=>({t:boundary-(1800-i)*3600,o:100,h:101,l:99,c:100,v:10}))]));
 assert.deepEqual(cell47ConfirmedSignals(market,boundary).signals,[]);
 market.BTCUSDT.pop();
 assert.throws(()=>cell47ConfirmedSignals(market,boundary),/CONTIGUOUS_HOURLY/);
});
test('Bybit Demo uses the demo host and signs the exact POST body',async()=>{
 const body={symbol:'BTCUSDT',qty:'0.10',reduceOnly:true};
 let received=false;
 await bybitV5Call({environment:'demo',apiKey:'fixture-only',apiSecret:'fixture-secret',path:'/v5/order/create',method:'POST',body},async(url,init)=>{
  assert.equal(String(url),'https://api-demo.bybit.com/v5/order/create');
  assert.equal(init?.body,JSON.stringify(body));
  assert.equal((init?.headers as Record<string,string>)['X-BAPI-SIGN'].length,64);
  received=true;
  return Response.json({retCode:0,result:{orderId:'demo-fixture'}});
 });
 assert.equal(received,true);
});
test('Telegram callbacks can only confirm on the linked private chat',async()=>{
 let calls=0;
 const qConfig:any={select:()=>qConfig,eq:()=>qConfig,maybeSingle:async()=>({data:{operator_telegram_enabled:true}})};
 const db={from:()=>qConfig,rpc:async(_name:string,args:Record<string,string>)=>{calls++;assert.equal(args.p_user,'44');return {data:true};}};
 const id='674ea64c-8477-42a5-9f5a-12d78b9cbc90';
 const q={data:'c47:p:'+id,from:{id:44},id:'delivery',message:{chat:{id:44,type:'private'}}};
 assert.equal(await cell47TelegramCallback(db,'',{callback_query:{...q,message:{chat:{id:22,type:'private'}}}}),true);
 assert.equal(calls,0);
 assert.equal(await cell47TelegramCallback(db,'',{callback_query:q}),true);
 assert.equal(calls,1);
});

test('Cell 47 MT5 C2 builds the exact certified command tuple with an uncapped runner',async()=>{
 const {certifyCell47Mt5Entry}=await import('../../supabase/functions/_shared/cell47-mt5.ts');
 const now=Date.UTC(2026,11,8,10),at=new Date(now).toISOString();
 const command=certifyCell47Mt5Entry({
  id:'account',customer_id:'owner',environment:'demo',immutable_identity:'identity',account_mode:'PROP_EVALUATION',
  policy_profile_id:'profile',policy_version:'policy',enabled:true,execution_enabled:true,
 },{id:'intent'},{
  mt5AccountId:'terminal',bridgeId:'bridge',canonicalSymbol:'BTCUSD',venueSymbol:'BTCUSD.demo',fillPolicy:'IOC',
  terminal:{operational:true,execution_enabled:true,provider_health:'healthy',last_heartbeat_at:at},
  approvedLotsPreview:.04,quote:100,stopLoss:98,takeProfit1:103,takeProfit2:0,runnerSymbol:'BTCUSDT',
 },{symbol:'BTCUSDT',engine:'C2_DONCHIAN',side:1,reference:100,fill:100,stop:98,quantity:.04,risk:.0165,takeProfit:103,runner:true},25_000,now);
 assert.equal(command.operation,'OPEN_POSITION');
 assert.equal(command.payload.deterministic_identity,'cell47:intent');
 assert.equal(command.payload.authorized_risk_amount,412.5);
 assert.equal(command.payload.take_profit_2,0);
 assert.deepEqual(command.payload.cell47_runner,{version:'cell47-c2/v1',symbol:'BTCUSDT'});
 assert.deepEqual(command.payload.native_child_orders,[{role:'ENTRY_TP2',action:'market',symbol:'BTCUSD.demo',side:'BUY',quantity:.04,sl:98,tp:0,client_order_id:'cell47:intent',fill_policy:'IOC'}]);
});
