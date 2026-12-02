import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {COMMERCIAL_INTRADAY_CONFIGS,evaluateCommercialIntraday} from '../../../supabase/functions/_shared/crypto-commercial-intraday.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../../supabase/functions/_shared/professional-strategies.ts';
const scope=process.argv[2]??'HISTORY',path=scope==='HISTORY'?'.tmp/qualification-b-input.json':'.tmp/personal-crypto-input.json';
const raw=readFileSync(path),data=JSON.parse(raw.toString());
const protocol=JSON.parse(readFileSync('docs/research/mission1-commercial-c-20261202/protocol.json','utf8'));
if(!['HISTORY','NOVEMBER','NOVEMBER_EXPANDED'].includes(scope))throw Error('FROZEN_SCOPE_REQUIRED');
const period=scope==='HISTORY'?protocol.scope.development:protocol.scope.known_confirmation;
if(data.start!==Date.parse(period[0])||data.end!==Date.parse(period[1]))throw Error('FROZEN_PERIOD_OR_HOLDOUT_EMBARGO');
const symbols=scope==='NOVEMBER_EXPANDED'?Object.keys(data.frames):['BTCUSDT','ETHUSDT','SOLUSDT'];
const frames:Record<string,StrategyCandle[]>={};
for(const symbol of symbols){let rows=data.frames[symbol]['15m'];if(!rows){const groups=new Map<number,any[]>();for(const b of data.frames[symbol]['5m']){const at=Math.floor(b.t/900000)*900000;groups.set(at,[...groups.get(at)??[],b]);}rows=[...groups].filter(([at,g])=>g.length===3&&g.every((b,i)=>b.t===at+i*300000)).map(([at,g])=>({t:at,o:g[0].o,c:g[2].c,h:Math.max(...g.map(b=>b.h)),l:Math.min(...g.map(b=>b.l)),v:g.reduce((s,b)=>s+b.v,0),qv:g.reduce((s,b)=>s+b.qv,0)}));}
frames[symbol]=rows.map((r:any)=>({symbol,market_type:'crypto',timeframe:'15m',open_time:new Date(r.t).toISOString(),open:r.o,high:r.h,low:r.l,close:r.c,volume:r.v,quote_volume:r.qv,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'}));}
const signals:any[]=[],rejections:Record<string,number>={},counts:Record<string,number>={},seen=new Set<string>(),clocks=new Set<number>();
for(const rows of Object.values(frames))for(const b of rows){const at=Date.parse(b.open_time)+900000;if(at>=data.start&&at<data.end)clocks.add(at);}
const indices=Object.fromEntries(symbols.map(s=>[s,0]));
for(const at of [...clocks].sort((a,b)=>a-b)) {
 const peers:Record<string,StrategyCandle[]>={};
 for(const symbol of symbols){const rows=frames[symbol];while(indices[symbol]<rows.length&&Date.parse(rows[indices[symbol]].open_time)+900000<=at)indices[symbol]++;peers[symbol]=rows.slice(Math.max(0,indices[symbol]-128),indices[symbol]);}
 for(const symbol of symbols)for(const config of COMMERCIAL_INTRADAY_CONFIGS) {
  const ctx={symbol,market:'crypto',timeframe:'15m',candles:peers[symbol],evaluated_at:new Date(at).toISOString()} as StrategyEvaluationContext;
  const r=evaluateCommercialIntraday(ctx,config.id,{peers,universe:symbols,funding:data.funding[symbol]});
  if(r.status!=='candidate'){const key=config.id+':'+r.rejection_reason;rejections[key]=(rejections[key]??0)+1;continue;}
  const event=Number(r.score_breakdown.event_time),key=config.id+':'+symbol+':'+event;
  if(event&&seen.has(key))continue;if(event)seen.add(key);
  counts[config.id]=(counts[config.id]??0)+1;
  signals.push({strategy_id:config.id,symbol,timeframe:'15m',at,side:r.direction==='buy'?1:-1,reference:r.entry_low,stop:r.stop_loss,tp1:r.tp1,target:r.tp2,maximum_hold_ms:config.hold*900000,partial_fraction:0,features:r.score_breakdown});
 }
}
writeFileSync('.tmp/commercial-c-signals-'+scope+'.json',JSON.stringify({scope,symbols,start:data.start,end:data.end,input_sha256:createHash('sha256').update(raw).digest('hex'),counts,rejections,signals}));console.log(JSON.stringify({scope,counts,rejections}));
