import {test} from 'node:test';import assert from 'node:assert/strict';
import {assembleFlatBybitEvidence,readBybitDemoPolicyInputs} from '../../supabase/functions/_shared/automatic-bybit-policy-evidence';
import {DEFAULT_BYBIT_PERSONAL_POLICY as policy} from '../../supabase/functions/_shared/account-execution-brain/contracts';
function fixture(){const at='2026-10-18T03:00:00Z',coin={coin:'USDT',equity:'10000',walletBalance:'10000',usdValue:'9900',unrealisedPnl:'0',borrowAmount:'0',spotBorrow:'0'};return{now:Date.parse(at),value:{account:{id:'a',customer_id:'c',account_id:'native',execution_instance_id:'instance',credential_ref:'vault',provider:'bybit',account_mode:'PERSONAL',environment:'demo',policy_profile_id:policy.policy_id,policy_version:policy.policy_version},proof:{customer_id:'c',account_id:'native',execution_instance_id:'instance',credential_ref:'vault',provider:'bybit',environment:'demo',monitor_status:'healthy',observed_at:at,account_state:{flat_verified:true,positions:[],open_orders:[],account_currency:'USD',account_wallet_balance:9900,account_equity:9900,trading_available_balance:9800,account_initial_margin:0,account_unrealized_pnl:0,wallet:{list:[{accountType:'UNIFIED',coin:[coin]}]}}},tracking:{execution_account_id:'a',customer_id:'c',currency:'USD',continuity_state:'OBSERVED',last_observed_at:at,initial_balance:9900,total_peak_equity:10000,daily_starting_balance:9900,daily_peak_equity:10000},policy,symbol:'BTCUSDT',recentRuntimeFailures:0,instrument:{symbol:'BTCUSDT',status:'Trading',contractType:'LinearPerpetual',quoteCoin:'USDT',settleCoin:'USDT',lotSizeFilter:{qtyStep:'.001',minOrderQty:'.001',maxMktOrderQty:'100',minNotionalValue:'5'},priceFilter:{tickSize:'.1'},leverageFilter:{maxLeverage:'100'}},position:{symbol:'BTCUSDT',positionIdx:0,size:'0',leverage:'20',riskLimitValue:'1000000'},accountInfo:{marginMode:'REGULAR_MARGIN'}}}}
test('Bybit automatic context retains USD totals and real USDT conversion with native margin/leverage constraints',()=>{const{value,now}=fixture(),result=assembleFlatBybitEvidence(value,now);assert.equal(result.account_context.balance,9900);assert.equal(result.contract_specification.quote_to_account_conversion,.99);assert.equal(result.contract_specification.account_currency,'USD');assert.equal(result.contract_specification.maximum_leverage,20);assert.equal(result.capabilities.margin_mode_configuration,'PRECONFIGURED_ACCOUNT');assert.equal(result.account_context.news_state.news_event_title,'NEWS_CALENDAR_UNVERIFIED')});
test('Bybit rejects foreign credentials, live routing, nonflat/borrowed wallets, unsupported collateral and missing native limits',()=>{for(const mutate of [(x:any)=>x.proof.credential_ref='other',(x:any)=>x.account.environment='live',(x:any)=>x.proof.account_state.positions.push({size:1}),(x:any)=>x.position.positionIdx=1,(x:any)=>x.position.riskLimitValue=null,(x:any)=>x.proof.account_state.wallet.list[0].coin[0].spotBorrow='1',(x:any)=>x.proof.account_state.wallet.list[0].coin.push({coin:'BTC',equity:'1',walletBalance:'1',usdValue:'100',borrowAmount:'0'}),(x:any)=>x.proof.account_state.wallet.list[0].coin[0].usdValue='10000',(x:any)=>x.proof.observed_at='2020-01-01',(x:any)=>x.tracking.continuity_state='GAP_RECONCILIATION_REQUIRED']){const{value,now}=fixture();mutate(value);assert.throws(()=>assembleFlatBybitEvidence(value,now))}});
test('native Bybit reads resolve the exact credential and select the requested environment without cross-routing',async()=>{const{value}=fixture();let calls=0;const db={rpc:async(name:string,args:any)=>{assert.equal(name,'resolve_execution_account_credentials');assert.deepEqual(args,{p_customer_id:'c',p_provider:'bybit',p_account_id:'native',p_execution_instance_id:'instance',p_credential_ref:'vault'});return{data:{api_key:'test-only-key',api_secret:'test-only-secret'}}}};const request:any=async(url:string,options:any)=>{calls++;assert.equal(new URL(url).origin,'https://api-demo.bybit.com');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.ok(options.headers['X-BAPI-SIGN']);return Response.json({retCode:0,time:Date.now(),result:url.includes('instruments')?{list:[value.instrument]}:url.includes('position')?{list:[value.position]}:value.accountInfo})};await readBybitDemoPolicyInputs(db,value.account,'BTCUSDT',request);assert.equal(calls,3);await readBybitDemoPolicyInputs(db,{...value.account,environment:'live'},'BTCUSDT',async(url:any,options:any)=>{calls++;assert.equal(new URL(url).origin,'https://api.bybit.com');return Response.json({retCode:0,time:Date.now(),result:String(url).includes('instruments')?{list:[value.instrument]}:String(url).includes('position')?{list:[value.position]}:value.accountInfo})});assert.equal(calls,6)});

type PositionPage={list:Record<string,unknown>[];nextPageCursor?:string;ageMs?:number};
function nativePolicyReads(pages:PositionPage[],instruments?:Record<string,unknown>){
 const {value,now}=fixture(),requests:URL[]=[];
 const db={rpc:async()=>({data:{api_key:'fixture',api_secret:'fixture'}})};
 let pageIndex=0;
 const request:typeof fetch=async(input,options)=>{
  const url=new URL(String(input));requests.push(url);
  assert.equal(url.origin,'https://api-demo.bybit.com');
  assert.equal(options?.method,'GET');
  assert.equal(options?.redirect,'error');
  if(url.pathname==='/v5/position/list'){
   assert.equal(url.searchParams.get('category'),'linear');
   assert.equal(url.searchParams.get('symbol'),'BTCUSDT');
   assert.equal(url.searchParams.get('cursor'),pageIndex?pages[pageIndex-1].nextPageCursor??null:null);
   const page=pages[pageIndex++];assert.ok(page,'No unbounded extra position request');
   return Response.json({retCode:0,time:Date.now()-(page.ageMs??0),result:{list:page.list,nextPageCursor:page.nextPageCursor}});
  }
  assert.ok(['/v5/market/instruments-info','/v5/account/info'].includes(url.pathname));
  return Response.json({retCode:0,time:Date.now(),result:url.pathname.includes('instruments')?instruments??{list:[value.instrument]}:value.accountInfo});
 };
 return {value,now,requests,read:()=>readBybitDemoPolicyInputs(db,value.account,'BTCUSDT',request)};
}

test('policy admission consumes the native exact-symbol cursor and admits one semantic flat boundary record',async()=>{
 const {value}=fixture(),cursor='BTCUSDT%2C0=opaque/+?';
 const first={...value.position,avgPrice:'',markPrice:'0',seq:'-1',updatedTime:'1'};
 const last={...value.position,avgPrice:'1441.10',markPrice:'1441.25',seq:'3',updatedTime:'2',cumRealisedPnl:'-.01'};
 const reads=nativePolicyReads([{list:[first],nextPageCursor:cursor},{list:[last],nextPageCursor:''}]);
 const native=await reads.read();
 assert.deepEqual(native.position,last);
 assert.deepEqual(native.instrument,value.instrument);
 assert.equal(native.accountInfo.marginMode,'REGULAR_MARGIN');
 assert.equal(reads.requests.length,4);
 assert.deepEqual(reads.requests.filter(url=>url.pathname==='/v5/position/list').map(url=>url.searchParams.get('cursor')),[null,cursor]);
 const evidence=assembleFlatBybitEvidence({...reads.value,...native},reads.now);
 assert.equal(evidence.contract_specification.maximum_leverage,20);
 assert.equal(evidence.contract_specification.maximum_notional,1000000);
 assert.equal(evidence.account_context.exposure.active_position_count,0);
});

test('policy paging retains active position truth and does not bypass the flat-account policy gate',async()=>{
 const {value}=fixture();
 const active={...value.position,size:'.02',side:'Buy',avgPrice:'1441.1',markPrice:'1441.2',stopLoss:'1400',tpslMode:'Full'};
 const reads=nativePolicyReads([{list:[active],nextPageCursor:'next'},{list:[{...active,markPrice:'1441.3'}],nextPageCursor:''}]);
 const native=await reads.read();
 assert.equal(native.position.size,'.02');
 assert.equal(native.position.markPrice,'1441.3');
 assert.throws(()=>assembleFlatBybitEvidence({...reads.value,...native},reads.now),/ONE_WAY_FLAT_SYMBOL_REQUIRED/);
});

test('policy paging rejects foreign, hedged, conflicting or duplicate boundary position evidence',async()=>{
 const {value}=fixture(),flat=value.position;
 const conflicts:[Record<string,unknown>,RegExp][]=[
  [{...flat,symbol:'ETHUSDT'},/BYBIT_POSITION_SYMBOL_MISMATCH/],
  [{...flat,positionIdx:1},/AI_NATIVE_ONE_WAY_POSITION_REQUIRED/],
  [{...flat,leverage:'21'},/BYBIT_POSITION_BOUNDARY_CONFLICT/],
  [{...flat,size:'.02',side:'Buy',avgPrice:'1441.1',markPrice:'1441.2'},/BYBIT_POSITION_BOUNDARY_CONFLICT/],
  [{...flat,size:'-1'},/BYBIT_POSITION_FIELDS_INVALID/],
 ];
 for(const [later,reason] of conflicts){
  await assert.rejects(nativePolicyReads([{list:[flat],nextPageCursor:'next'},{list:[later],nextPageCursor:''}]).read(),reason);
 }
 await assert.rejects(nativePolicyReads([{list:[flat,flat],nextPageCursor:''}]).read(),/BYBIT_POSITION_DUPLICATE_IN_PAGE/);
});

test('stale, incomplete and non-unique account policy snapshots cannot admit an entry',async()=>{
 const {value}=fixture(),flat=value.position;
 await assert.rejects(nativePolicyReads([{list:[flat]}],{list:[value.instrument],nextPageCursor:'more'}).read(),/BYBIT_UNIQUE_NATIVE_SYMBOL_REQUIRED/);
 await assert.rejects(nativePolicyReads([{list:[flat],ageMs:20000}]).read(),/BYBIT_RESPONSE_STALE/);
 await assert.rejects(nativePolicyReads([{list:[flat],nextPageCursor:'next'},{list:[flat],ageMs:20000}]).read(),/BYBIT_RESPONSE_STALE/);
 await assert.rejects(nativePolicyReads([{list:[]}]).read(),/BYBIT_UNIQUE_NATIVE_SYMBOL_REQUIRED/);
 await assert.rejects(nativePolicyReads([{list:[flat],nextPageCursor:'loop'},{list:[flat],nextPageCursor:'loop'}]).read(),/PROVIDER_CURSOR_REPEATED/);
});
