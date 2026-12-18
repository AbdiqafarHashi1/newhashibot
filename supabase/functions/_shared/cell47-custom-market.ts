/** Account-scoped producer for selected experimental Bybit demo engines.
 * It emits real strategy IDs, not fake Cell47 legacy identities.
 * Shared scan batches are retained only as journal clock anchors.
 */
import {CELL47_SYMBOLS} from './cell47-profile.ts';
import {demoCustomRule,allowsDemoPropSignal,demoPropMode} from './cell47-demo-engine-selection.ts';
import {evaluateCustomCrypto as evaluateV1,customCryptoRule} from './crypto-custom-strategies.ts';
import {evaluateCustomCrypto as evaluateV2,customCryptoProfile} from './crypto-custom-mode-v2.ts';
import type {StrategyCandle,StrategyEvaluationContext} from './professional-strategies.ts';
const steps:Record<string,number>={'15m':900000,'1h':3600000,'4h':14400000};
async function bars(symbol:string,tf:string,at:number,request:typeof fetch):Promise<StrategyCandle[]>{
 const w=steps[tf],end=Math.floor(at/w)*w;
 if(!w)throw Error('CUSTOM_PROP_TIMEFRAME');
 const url=new URL('https://fapi.binance.com/fapi/v1/klines');
 url.search=new URLSearchParams({symbol,interval:tf,limit:'240',endTime:String(end-1)}).toString();
 const response=await request(url,{signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw Error('CUSTOM_PROP_CANDLE_SOURCE_UNAVAILABLE');
 const rows=await response.json();
 if(!Array.isArray(rows)||rows.length!==240)throw Error('CUSTOM_PROP_CANDLES_INCOMPLETE');
 return rows.map((r:any,i:number)=>{
  const t=Number(r[0]),[open,high,low,close,volume]=r.slice(1,6).map(Number);
  if(t!==end-(240-i)*w||Number(r[6])!==t+w-1||![open,high,low,close,volume].every(Number.isFinite)||low<=0||low>Math.min(open,close)||high<Math.max(open,close)||volume<0)throw Error('CUSTOM_PROP_BAD_CANDLE');
  return {symbol,market_type:'crypto',timeframe:tf,open_time:new Date(t).toISOString(),open,high,low,close,volume,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'};
 });
}
export async function enqueueCustomPropDemo(db:any,now=Date.now(),request:typeof fetch=fetch){
 const at=Math.floor(now/900000)*900000;
 if(now-at<5000||now-at>90000)return 0;
 const active=await db.from('connected_execution_accounts').select('*').eq('provider','bybit').eq('environment','demo').eq('enabled',true).eq('execution_enabled',true).eq('policy_overrides->approved_prop_rules->>bundle','CELL47_CRYPTO_PROP').in('runtime_control',['START','RESUME']).limit(100);
 if(active.error)throw Error('CUSTOM_PROP_ACCOUNT_LOOKUP');
 const selected=(active.data??[]).filter((a:any)=>a.policy_overrides?.approved_prop_rules?.custom_demo_owner===a.customer_id&&Array.isArray(a.policy_overrides?.approved_prop_rules?.strategy_lineup));
 if(!selected.length)return 0;
 const timestamp=new Date(at).toISOString();
 const cache=new Map<string,Promise<StrategyCandle[]>>();
 const load=(symbol:string,tf:string)=>{const k=symbol+':'+tf;let result=cache.get(k);if(!result){result=bars(symbol,tf,at,request);cache.set(k,result)}return result};
 const jobs=new Map<string,{id:string;symbol:string;accounts:any[]}>();
 for(const a of selected){
  const r=a.policy_overrides.approved_prop_rules;
  for(const id of r.strategy_lineup){
   const rule=demoCustomRule(id);
   if(!rule||rule.mode!==demoPropMode(r)||at%steps[rule.tf]!==0)continue;
   for(const symbol of rule.symbols){
    if(!(CELL47_SYMBOLS as readonly string[]).includes(symbol))continue;
    const k=id+':'+symbol;const job=jobs.get(k);if(job)job.accounts.push(a);else jobs.set(k,{id,symbol,accounts:[a]});
   }
  }
 }
 if(!jobs.size)return 0;
 const offers:any[]=[];
 for(const job of jobs.values()){
  const r=demoCustomRule(job.id)!;
  try{
   const [primary,higher]=await Promise.all([load(job.symbol,r.tf),load(job.symbol,r.higher)]);
   const ctx:StrategyEvaluationContext={symbol:job.symbol,market:'crypto',timeframe:r.tf,candles:primary,higher_timeframe_candles:higher,evaluated_at:timestamp,indicators:{} as StrategyEvaluationContext['indicators']};
   const result=customCryptoProfile(job.id)?evaluateV2(job.id,ctx):evaluateV1(job.id,ctx);
   if(result.status!=='candidate')continue;
   const side=result.direction==='buy'?1:-1,dist=side*(result.entry_low-result.stop_loss);
   if(!(dist>0))continue;
   const signal={engine:job.id,symbol:job.symbol,side,stop:result.stop_loss,fillRelative:false,reference:result.entry_low,rewardR:result.risk_reward,firstRewardR:side*(result.tp1-result.entry_low)/dist,maximumHoldMs:r.hold*steps[r.tf],custom_demo:true,custom_version:job.id};
   for(const a of job.accounts){
    if(!allowsDemoPropSignal(a,signal))continue;
    offers.push({execution_account_id:a.id,customer_id:a.customer_id,boundary:timestamp,profile_revision:a.policy_overrides.approved_prop_rules.profile_revision,signal,priority:100+offers.length});
   }
  }catch(e){console.warn('CUSTOM_PROP_MARKET_BLOCKED',job.id,job.symbol,e instanceof Error?e.message:'UNKNOWN');}
 }
 if(!offers.length||Date.now()-at>=90000)return 0;
 // Do not overwrite the retained hourly batch or publish candidates to other accounts.
 if(at%3600000===0){const b=await db.from('cell47_scan_batches').select('boundary').eq('boundary',timestamp).maybeSingle();if(b.error||!b.data)return 0;}
 const batch=await db.from('cell47_scan_batches').upsert({boundary:timestamp,signals:[],h4_atr:{}},{onConflict:'boundary',ignoreDuplicates:true});
 if(batch.error)throw Error('CUSTOM_PROP_CLOCK_ANCHOR_FAILED');
 const result=await db.from('cell47_account_intents').upsert(offers,{onConflict:'execution_account_id,boundary,signal,profile_revision',ignoreDuplicates:true});
 if(result.error)throw Error('CUSTOM_PROP_QUEUE_FAILED');
 return offers.length;
}
