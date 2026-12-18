import {ownerPersonalProfile,ownerPersonalChoice,ownerPersonalSignalAllowed,evaluateOwnerPersonal} from './owner-crypto-personal-trial.ts';
import type {StrategyCandle,StrategyEvaluationContext} from './professional-strategies.ts';
const steps:Record<string,number>={'5m':300000,'15m':900000,'1h':3600000,'4h':14400000};
async function candles(symbol:string,tf:string,at:number,count:number,request:typeof fetch):Promise<StrategyCandle[]>{
 const w=steps[tf],end=Math.floor(at/w)*w;
 if(!w||count>1500)throw Error('OWNER_PERSONAL_CANDLE_SCOPE');
 const url=new URL('https://fapi.binance.com/fapi/v1/klines');url.search=new URLSearchParams({symbol,interval:tf,limit:String(count),endTime:String(end-1)}).toString();
 const response=await request(url,{signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw Error('OWNER_PERSONAL_CANDLE_SOURCE');
 const rows=await response.json();
 if(!Array.isArray(rows)||rows.length!==count)throw Error('OWNER_PERSONAL_CANDLE_COUNT');
 return rows.map((r:any,i:number)=>{
  const t=Number(r[0]),[open,high,low,close,volume]=r.slice(1,6).map(Number);
  if(t!==end-(count-i)*w||Number(r[6])!==t+w-1||![open,high,low,close,volume].every(Number.isFinite)||low<=0||low>Math.min(open,close)||high<Math.max(open,close)||volume<0)throw Error('OWNER_PERSONAL_CANDLE_INVALID');
  return {symbol,market_type:'crypto',timeframe:tf,open_time:new Date(t).toISOString(),open,high,low,close,volume,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'};
 });
}
export async function enqueueOwnerPersonalTrials(db:any,now=Date.now(),request:typeof fetch=fetch){
 const at=Math.floor(now/300000)*300000;if(now-at<5000||now-at>=90000)return 0;
 const q=await db.from('connected_execution_accounts').select('*').eq('provider','bybit').in('environment',['demo','live']).eq('account_mode','PERSONAL').eq('enabled',true).eq('execution_enabled',true).eq('policy_overrides->owner_crypto_personal_trial->>bundle','OWNER_CRYPTO_PERSONAL_TRIAL').in('runtime_control',['START','RESUME']).limit(100);
 if(q.error)throw Error('OWNER_PERSONAL_ACCOUNT_LOOKUP');
 const tasks=new Map<string,{id:string;symbol:string;accounts:any[]}>();
 for(const a of q.data??[]){
  const p=ownerPersonalProfile(a);if(!p)continue;
  const permit=await db.rpc('owner_crypto_personal_permitted',{p_account:a.id});
  if(permit.error||permit.data!==true)continue;
  for(const id of p.strategy_lineup){const c=ownerPersonalChoice(id);if(!c||at%steps[c.tf]!==0)continue;
   for(const symbol of c.symbols){const key=id+':'+symbol,job=tasks.get(key);if(job)job.accounts.push(a);else tasks.set(key,{id,symbol,accounts:[a]});}
  }
 }
 if(!tasks.size)return 0;
 const cache=new Map<string,Promise<StrategyCandle[]>>();
 const load=(symbol:string,tf:string,count:number)=>{const key=symbol+':'+tf+':'+count;if(!cache.has(key))cache.set(key,candles(symbol,tf,at,count,request));return cache.get(key)!;};
 const boundary=new Date(at).toISOString(),offers:any[]=[],jobs=[...tasks.values()];
 for(let i=0;i<jobs.length;i+=5){
  if(Date.now()-at>=90000)break;
  await Promise.all(jobs.slice(i,i+5).map(async job=>{
   try{
    const c=ownerPersonalChoice(job.id)!;
    const [primary,higher]=await Promise.all([load(job.symbol,c.tf,c.bars),c.higher===c.tf?Promise.resolve([]):load(job.symbol,c.higher,240)]);
    const ctx:StrategyEvaluationContext={symbol:job.symbol,market:'crypto',timeframe:c.tf,candles:primary,higher_timeframe_candles:higher,evaluated_at:boundary,indicators:{} as StrategyEvaluationContext['indicators']};
    const result=evaluateOwnerPersonal(c.id,ctx);if(!result||result.status!=='candidate')return;
    const side=result.direction==='buy'?1:-1,dist=side*(result.entry_low-result.stop_loss);
    if(!(dist>0))return;
    const signal={engine:c.id,symbol:job.symbol,side,stop:result.stop_loss,fillRelative:false,reference:result.entry_low,rewardR:result.risk_reward,firstRewardR:side*(result.tp1-result.entry_low)/dist,maximumHoldMs:c.hold*steps[c.tf],custom_version:c.id,owner_personal_trial:true};
    for(const a of job.accounts)if(ownerPersonalSignalAllowed(a,signal))offers.push({execution_account_id:a.id,customer_id:a.customer_id,boundary,profile_revision:ownerPersonalProfile(a).profile_revision,signal,priority:200+offers.length});
   }catch(e){console.warn('OWNER_PERSONAL_MARKET_BLOCKED',job.id,job.symbol,e instanceof Error?e.message:'UNKNOWN');}
  }));
 }
 if(!offers.length||Date.now()-at>=90000)return 0;
 // The legacy publisher always runs first; never replace an existing batch.
 const b=await db.from('cell47_scan_batches').upsert({boundary,signals:[],h4_atr:{}},{onConflict:'boundary',ignoreDuplicates:true});
 if(b.error)throw Error('OWNER_PERSONAL_BATCH_ANCHOR');
 const r=await db.from('cell47_account_intents').upsert(offers,{onConflict:'execution_account_id,boundary,signal,profile_revision',ignoreDuplicates:true});
 if(r.error)throw Error('OWNER_PERSONAL_QUEUE_FAILED');return offers.length;
}
