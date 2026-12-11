/** Read-only replay of existing VIP and Personal entry rules on available USD-M bars.
 * Native Spot rules are deliberately not evaluated on perpetual candles. */
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {evaluateLaunchFamily} from '../../../supabase/functions/_shared/launch-strategy-families.ts';
import {evaluateMissionCrypto} from '../../../supabase/functions/_shared/mission1-crypto-candidates.ts';
import {trendRetestRule} from '../../../supabase/functions/_shared/vip-engine/trend-retest.ts';
import {advance,initialState} from '../../../supabase/functions/_shared/vip-engine/state_manager.ts';
import {turboCandidates} from '../../../supabase/functions/_shared/crypto-personal-turbo.ts';
import type {StrategyCandle} from '../../../supabase/functions/_shared/professional-strategies.ts';
import type {Bar,Market} from '../../../supabase/functions/_shared/vip-engine/types.ts';
const root='docs/research/mission1-qualification-b-20261202/data',start=1746057600000,end=1754006400000,Q=900000,H=3600000,F=14400000;
const symbols=['BTCUSDT','ETHUSDT','SOLUSDT'] as const;
const hashes:Record<string,string>={};
const read=(name:string):number[][]=>{const raw=readFileSync(root+'/'+name);hashes[name]=createHash('sha256').update(raw).digest('hex');return JSON.parse(gunzipSync(raw).toString());};
const bars=(r:number[][],width:number):Bar[]=>r.map(x=>({at:+x[0]+width,open:+x[1],high:+x[2],low:+x[3],close:+x[4],volume:+x[5],quoteVolume:+x[7]}));
function aggregate(rows:Bar[],width:number){const n=width/Q,result:Bar[]=[];for(let i=0;i+n<=rows.length;i+=n){const b=rows.slice(i,i+n);if(b[0].at%width!==Q||b.some((v,j)=>v.at!==b[0].at+j*Q))throw Error('GAP');result.push({at:b.at(-1)!.at,open:b[0].open,high:Math.max(...b.map(v=>v.high)),low:Math.min(...b.map(v=>v.low)),close:b.at(-1)!.close,volume:b.reduce((s,v)=>s+v.volume,0),quoteVolume:b.reduce((s,v)=>s+v.quoteVolume!,0)});}return result;}
const candle=(symbol:string,b:Bar):StrategyCandle=>({symbol,market_type:'crypto',timeframe:'4h',open_time:new Date(b.at-F).toISOString(),open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume,quote_volume:b.quoteVolume,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'});
const data=symbols.map(symbol=>{const q=bars(read(`klines-${symbol}-15m-${start}-${end}.json.gz`),Q),h=aggregate(q,H),f=[...bars(read(`klines-${symbol}-4h-1740787200000-${start}.json.gz`),F),...aggregate(q,F)];if(q.length!==(end-start)/Q||q.some((b,i)=>b.at!==start+(i+1)*Q)||f.some((b,i)=>i>0&&b.at!==f[i-1].at+F))throw Error('DATA_GAP');return {symbol,q,h,f,candles:f.map(b=>candle(symbol,b))};});
type Offer={id:string;family:string;symbol:string;at:number;side:1|-1;reference:number;stop:number;target:number;deadline:number;origin:string};
const offers:Offer[]=[];
function add(family:string,symbol:string,at:number,side:1|-1,reference:number,stop:number,target:number,hold:number,origin:string){if(!(Math.min(reference,stop,target)>0&&side*(reference-stop)>0&&side*(target-reference)>0))return;offers.push({id:[family,symbol,side,at].join(':'),family,symbol,at,side,reference,stop,target,deadline:at+hold,origin});}
// Preserve source selection: primary pullback all three; VIP continuation SOL only.
for(const d of data)for(let j=199;j<d.f.length;j++){const at=d.f[j].at;if(at<start||at>=end)continue;const ctx={symbol:d.symbol,market:'crypto' as const,timeframe:'4h' as const,candles:d.candles.slice(0,j+1),evaluated_at:new Date(at).toISOString()};const p=evaluateLaunchFamily(ctx,'trend_pullback',48,1.5,5);if(p.status==='candidate')add('PERSONAL_4H_PULLBACK',d.symbol,at,p.direction==='buy'?1:-1,p.entry_low,p.stop_loss,p.tp2,192*F,'exact_existing_personal_rule');if(d.symbol==='SOLUSDT'){const s=evaluateMissionCrypto({...ctx,candles:ctx.candles.slice(-240)},'crypto.m1-swing-continuation-4h-v1');if(s.status==='candidate')add('swing_continuation',d.symbol,at,s.direction==='buy'?1:-1,s.entry_low,s.stop_loss,s.tp2,144*H,'exact_vip_continuation');}}
let state=initialState();const rule=trendRetestRule('vip_crypto',false);
for(let i=80;i<(end-start)/Q;i++){const at=start+i*Q;const markets:Market[]=data.map(d=>({symbol:d.symbol,bars:{'15m':d.q.slice(Math.max(0,i-240),i),'1h':d.h.slice(Math.max(0,Math.floor(i/4)-240),Math.floor(i/4)),'4h':d.f.filter(b=>b.at<=at).slice(-240)}}));
 const r=advance(state,{at,markets,publication:true,signalModeEntries:true,signalMode:{mode:'PUBLISH',allows:()=>false},selectedStrategies:[rule],strategyEligible:(id,s)=>id==='CR-EMA-SCALP'&&s==='SOLUSDT',publishChannels:new Set(['vip_crypto']),cost:(s,e,x)=>(e+x)*.0008});state=r.state;
 for(const e of r.events)if(e.signal_status==='CONFIRMED'&&e.strategy_id==='CR-EMA-SCALP')add(e.strategy_id,e.symbol,at,e.direction==='LONG'?1:-1,e.entry_price,e.sl,e.tp1,H,'exact_vip_scanner_confirmation');
 for(const d of data){const b=d.q[i-1],day=Math.floor((at-1)/86400000)*86400000,first=d.q[(day-start)/Q];if(first&&at>day+Q&&at<day+86400000){const prev=d.q[i-2],span=first.high-first.low;
 // Published opening-candle breakout: one UTC daily range, 1R from range high.
 // Closed-close adaptation: first confirmed cross, next bar open; no lookahead fill.
 if(span>0&&prev.close<=first.high&&b.close>first.high&&b.close<first.high+span&&!offers.some(x=>x.family==='ORB15_SOURCE'&&x.symbol===d.symbol&&x.at>day&&x.at<day+86400000))add('ORB15_SOURCE',d.symbol,at,1,b.close,first.low,first.high+span,day+86400000-at,'published_ORB_closed_bar_adaptation');}
 for(const s of turboCandidates(d.symbol,15,at,d.q.slice(i-80,i))){const risk=s.side*(s.reference-s.stop);add('TURBO_'+s.family,s.symbol,at,s.side,s.reference,s.stop,s.reference+s.side*1.8*risk,8*Q,'existing_turbo_entry_fixed_exit_comparison');}
 }
}
console.log(JSON.stringify({scope:'three_symbol_15m_USDM_development',start,end,hashes,offers:offers.sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id))}));
