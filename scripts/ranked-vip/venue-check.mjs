// Run with node --import tsx scripts/ranked-vip/venue-check.mjs
// Public sandbox metadata only. No sign-in, cache changes or order routes.
import {binanceInstrumentRule} from '../../supabase/functions/_shared/automatic-symbol-rules.ts';
import {providerEnvironmentContract} from '../../supabase/functions/_shared/provider-environment.ts';
const targets=['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'];
const get=async url=>{
 try{
  const res=await fetch(url,{method:'GET',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!res.ok)return null;
  return await res.json();
 }catch{return null}
};
const all=get(providerEnvironmentContract('binance','testnet').baseUrl+'/fapi/v1/exchangeInfo');
const rows=await Promise.all(targets.map(async symbol=>{
 const data=await get(providerEnvironmentContract('bybit','demo').baseUrl+'/v5/market/instruments-info?category=linear&symbol='+symbol);
 const info=await all;
 let binance='UNKNOWN',bybit='UNKNOWN';
 if(Array.isArray(info?.symbols)&&info.symbols.some(x=>x?.status==='TRADING'&&x?.contractType==='PERPETUAL')){
  if(!info.symbols.some(x=>x?.symbol===symbol))binance='NO_EXACT_MATCH_IN_RESPONSE';
  else try{
   const r=binanceInstrumentRule(info.symbols,symbol,Date.now(),'testnet',symbol==='XAUUSDT');
   binance=r.raw_exchange_info.marginAsset==='USDT'?'LISTED':'RULES_UNCONFIRMED';
  }catch{binance='RULES_UNCONFIRMED'}
 }
 const result=data?.result;
 if(data?.retCode===0&&result?.category==='linear'&&Array.isArray(result.list)){
  const [r]=result.list;
  if(!result.list.length)bybit='NO_EXACT_MATCH_IN_RESPONSE';
  else if(result.list.length===1&&r?.symbol===symbol&&r.status==='Trading'&&r.contractType==='LinearPerpetual'&&
    r.quoteCoin==='USDT'&&r.settleCoin==='USDT'&&[r.priceFilter?.tickSize,r.lotSizeFilter?.minOrderQty,
      r.lotSizeFilter?.qtyStep,r.lotSizeFilter?.maxMktOrderQty].every(x=>Number.isFinite(Number(x))&&Number(x)>0))
   bybit='LISTED';
  else bybit='RULES_UNCONFIRMED';
 }
 return {symbol,binanceTestnet:binance,bybitDemo:bybit,accountAccess:'UNVERIFIED',fill:'UNVERIFIED'};
}));
console.log(JSON.stringify({at:new Date().toISOString(),scope:'Public sandbox metadata only',rows},null,2));
if(rows.some(x=>x.binanceTestnet!=='LISTED'||x.bybitDemo!=='LISTED'))process.exitCode=2;
