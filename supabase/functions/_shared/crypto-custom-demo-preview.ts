import {CUSTOM_CRYPTO_PROFILES,customCryptoProfile,evaluateCustomCrypto as evaluateCustomCryptoV2} from './crypto-custom-mode-v2.ts';
/** On-demand, account-scoped, read-only strategy preview. No order endpoints.
 * Binance public candles are reference data, not the connected provider quote.
 */
import {CUSTOM_CRYPTO_RULES,customCryptoRule,evaluateCustomCrypto,type CustomCryptoMode} from './crypto-custom-strategies.ts';
import {expandedGrowthDefinitions,EXPANDED_GROWTH_20_ID,EXPANDED_GROWTH_ID} from './crypto-expanded-growth.ts';
import {launchStrategyDefinitions,launchFamilyId,LAUNCH_CANDIDATES} from './launch-strategy-families.ts';
import {CELL47_SYMBOLS,CELL47_ENGINES,CELL47_PRESETS} from './cell47-profile.ts';
import {cell47ConfirmedSignals,type Cell47Bar} from './cell47-signals.ts';
import type {StrategyCandle,StrategyEvaluationContext} from './professional-strategies.ts';
const h4s=[...expandedGrowthDefinitions(),...launchStrategyDefinitions().filter(d=>d.id===launchFamilyId(LAUNCH_CANDIDATES[4]))];
const cell47='crypto.preview-cell47-v1';
export function cryptoDemoChoices(mode:CustomCryptoMode){
 const revised=CUSTOM_CRYPTO_PROFILES.filter(r=>r.mode===mode).map(r=>({id:r.id,label:r.label+' · V2 partial target',tf:r.tf,symbols:[...r.symbols],riskCeilingPct:mode==='PERSONAL'?2:mode==='PROP_EVALUATION'?1.25:mode==='PROP_FUNDED'?.5:.35,status:'UNMEASURED'}));
 const custom=CUSTOM_CRYPTO_RULES.filter(r=>r.mode===mode).map(r=>({id:r.id,label:r.label,tf:r.tf,symbols:[...r.symbols],riskCeilingPct:r.riskCeilingPct,status:'UNMEASURED'}));
 if(mode==='PERSONAL')return [...revised,...custom,...h4s.map(d=>({id:d.id,label:d.id===EXPANDED_GROWTH_20_ID?'Previous H4 pullback · 20 assets':d.id===EXPANDED_GROWTH_ID?'Previous H4 pullback · 10 assets':'Previous H4 pullback · core assets',tf:'4h',symbols:d.id===EXPANDED_GROWTH_20_ID?d.config.allowed_symbols:d.id===EXPANDED_GROWTH_ID?d.config.allowed_symbols:['BTCUSDT','ETHUSDT','SOLUSDT'],riskCeilingPct:1,status:'HISTORICAL_REFERENCE'}))];
 return [...revised,...custom,{id:cell47,label:'Previous Cell47 · C1/C2/C6',tf:'1h',symbols:[...CELL47_SYMBOLS],riskCeilingPct:mode==='PROP_EVALUATION'?1.25:mode==='PROP_FUNDED'?.5:.35,status:'HISTORICAL_REFERENCE'}];
}
export function previewAccountMode(a:any,requested:unknown):CustomCryptoMode{
 const p=String(a.provider).toUpperCase(),mode=String(a.account_mode),stage=a.policy_overrides?.approved_prop_rules?.account_stage;
 if(!['BINANCE','BYBIT','MT5_PROP'].includes(p)||!['demo','testnet'].includes(a.environment))throw Error('DEMO_ACCOUNT_REQUIRED');
 if(requested==='PROP_INSTANT'){
  if(p!=='BYBIT'||mode==='PERSONAL')throw Error('HYRO_INSTANT_PREVIEW_SCOPE');
  return requested;
 }
 const actual=stage==='FUNDED'?'PROP_FUNDED':stage==='PHASE_1'||stage==='PHASE_2'?'PROP_EVALUATION':mode;
 if(!['PERSONAL','PROP_EVALUATION','PROP_FUNDED'].includes(actual)||requested!==actual)throw Error('CUSTOM_DEMO_ACCOUNT_MODE_MISMATCH');
 if(actual==='PERSONAL'&&p==='MT5_PROP')throw Error('CRYPTO_PERSONAL_DEMO_REQUIRED');
 return actual as CustomCryptoMode;
}
const step=(tf:string)=>({'5m':300000,'15m':900000,'1h':3600000,'4h':14400000} as Record<string,number>)[tf];
async function candles(symbol:string,tf:string,end:number,count:number,request:typeof fetch){
 const w=step(tf),boundary=Math.floor(end/w)*w;
 if(!w||count>1500)throw Error('CUSTOM_DATA_SCOPE');
 const u=new URL('https://fapi.binance.com/fapi/v1/klines');
 u.search=new URLSearchParams({symbol,interval:tf,limit:String(count),endTime:String(boundary-1)}).toString();
 const response=await request(u,{signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('CUSTOM_REFERENCE_MARKET_UNAVAILABLE');
 const rows=await response.json();
 if(!Array.isArray(rows)||rows.length!==count)throw Error('CUSTOM_REFERENCE_HISTORY_INCOMPLETE');
 return rows.map((x:any,i:number):StrategyCandle=>{
  const t=Number(x[0]),[o,h,l,c,v]=x.slice(1,6).map(Number);
  if(t!==boundary-(count-i)*w||Number(x[6])!==t+w-1||![o,h,l,c,v].every(Number.isFinite)||l<=0||l>Math.min(o,c)||h<Math.max(o,c)||v<0)throw Error('CUSTOM_REFERENCE_HISTORY_INVALID');
  return {symbol,market_type:'crypto',timeframe:tf,open_time:new Date(t).toISOString(),open:o,high:h,low:l,close:c,volume:v,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'};
 });
}
export async function previewCryptoDemo(a:any,body:Record<string,unknown>,now=Date.now(),request:typeof fetch=fetch){
 const mode=previewAccountMode(a,body.mode),id=String(body.strategy_id),symbol=String(body.symbol);
 const choice=cryptoDemoChoices(mode).find(x=>x.id===id);
 if(!choice||!choice.symbols.includes(symbol))throw Error('CUSTOM_DEMO_STRATEGY_SCOPE');
 const base={mode,strategy_id:id,symbol,timeframe:choice.tf,reference_source:'BINANCE_USDM_PUBLIC_API',dispatch_allowed:false,qualification:choice.status,account_id:a.id,observed_at:new Date(now).toISOString(),illustrative_risk_ceiling_pct:choice.riskCeilingPct};
 if(id===cell47){
  const boundary=Math.floor(now/3600000)*3600000;
  if(now-boundary>90000)return {...base,decision:'NO_TRADE',reason:'WAIT_FOR_NEXT_CLOSED_HOUR'};
  const entries=await Promise.all(CELL47_SYMBOLS.map(async s=>{
   const [early,late]=await Promise.all([candles(s,'1h',boundary-900*3600000,900,request),candles(s,'1h',boundary,900,request)]);
   return [s,[...early,...late].map((b):Cell47Bar=>({t:Date.parse(b.open_time)/1000,o:b.open,h:b.high,l:b.low,c:b.close,v:b.volume}))] as const;
  }));
  const market=Object.fromEntries(entries),found=cell47ConfirmedSignals(market,boundary/1000).signals.filter(x=>x.symbol===symbol);
  if(found.length!==1)return {...base,decision:'NO_TRADE',reason:found.length?'MULTIPLE_CELL47_SETUPS_REVIEW':'NO_CELL47_SETUP'};
  const s=found[0],entry=market[symbol].at(-1)!.c,stop=s.fillRelative?entry-s.side*s.stop:s.stop,dist=s.side*(entry-stop);
  if(!(stop>0&&dist>0))return {...base,decision:'NO_TRADE',reason:'INVALID_GEOMETRY'};
  const target=entry+s.side*(s.engine==='C2_DONCHIAN'?1.5:1.35)*dist;
  if(!(target>0))return {...base,decision:'NO_TRADE',reason:'INVALID_TARGET'};
  return {...base,decision:s.side===1?'BUY':'SELL',entry,stop,target,engine:s.engine,reason:s.engine==='C2_DONCHIAN'?'TP1 reference only; native runner is separately managed.':'Reference setup only'};
 }
 const revised=customCryptoProfile(id),rule=customCryptoRule(id),d=h4s.find(x=>x.id===id);
 const boundary=Math.floor(now/step(choice.tf))*step(choice.tf);
 if(now-boundary>90000)return {...base,decision:'NO_TRADE',reason:'WAIT_FOR_NEXT_CLOSED_BAR'};
 const rows=await candles(symbol,choice.tf,boundary,rule||revised?240:960,request);
 const higher=rule||revised?await candles(symbol,(revised??rule)!.higher,boundary,240,request):[];
 const ctx:StrategyEvaluationContext={symbol,market:'crypto',timeframe:choice.tf,candles:rows,higher_timeframe_candles:higher,evaluated_at:new Date(boundary).toISOString(),indicators:{} as StrategyEvaluationContext['indicators']};
 const r=revised?evaluateCustomCryptoV2(id,ctx):rule?evaluateCustomCrypto(id,ctx):d!.evaluate(ctx);
 return {...base,decision:r.status==='candidate'?r.direction==='buy'?'BUY':'SELL':'NO_TRADE',reason:r.reason,
 ...(r.status==='candidate'?{entry:r.entry_low,stop:r.stop_loss,target:r.tp2,first_target:r.tp1,partial_fraction:r.tp1===r.tp2?0:.5,reward_r:r.risk_reward,maximum_hold_bars:revised?.hold??rule?.hold??d?.config.max_bars_in_trade}:{}),expires_at:new Date(boundary+90000).toISOString()};
}
