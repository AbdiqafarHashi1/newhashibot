// Offline development only. Run with node --import tsx, the November archive
// in CLOSED-FRAME-REVIEW.md and an optional private directory of *.json files.
// Each private file contains [{s, f, bars: [[closeMs,open,high,low,close], ...]}].
// Use undisputed same-feed native 5m and 15m candles from 2026-12-19T00:00Z
// through 2026-12-20T21:00Z. Never mix venues or quote a missing path.
// The existing track-comparison/bars.sql also works with that exact UTC
// window. The public archive covers one 5m symbol and eight 15m symbols.
//
// Separate receipt cross-check for the December 20 Nairobi cohort. These
// are overlapping daily modeled outcomes. Do not count them as exchange P&L.
/*
select s.track, s.cost<=0.25*s.dir*(s.entry-s.stop) as affordable,
 count(*) as qualified, count(*) filter(where s.opportunity_id is not null) as published,
 count(*) filter(where s.opportunity_id is not null and
  s.dir*((c.observation#>>'{bars,-1,close}')::numeric-
         (c.observation#>>'{bars,-1,open}')::numeric)<s.cost) as published_small_body,
 count(s.net_r) as mature, count(*) filter(where s.net_r>0) as positive, round(avg(s.net_r),3) as mean_r
from hashibot_private.strategy_learning_samples s
join hashibot_private.strategy_gpt_candidates c using(candidate_key)
where s.created_at>='2026-12-19 21:00Z' and s.created_at<'2026-12-20 21:00Z'
 and s.market='crypto' and s.track in ('SCALP','INTRADAY')
 and s.price_pass and s.local_reason is null
group by 1,2;
*/
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { scannerObservation } from '../../supabase/functions/_shared/scanner-observation.ts';
import { discoverStrategyCandidates, admitStrategyCandidate } from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import { alignStrategyStop, spaceCryptoSetup } from '../../supabase/functions/_shared/strategy-spacing.ts';
import { cryptoSignalConfirmation } from '../../supabase/functions/_shared/crypto-signal-confirmation.ts';
import { intradayExit } from '../../supabase/functions/_shared/strategy-intraday-exit.ts';
import { costHeadroomBps } from '../../supabase/functions/_shared/strategy-blocks.ts';

const [archive, recent] = process.argv.slice(2);
if (!archive) throw Error('Expected November directory and optionally a private development directory');
const tick = { AVAXUSDT:.001, DOTUSDT:.0001, SOLUSDT:.01, LINKUSDT:.001, ADAUSDT:.0001,
  BTCUSDT:.1, XRPUSDT:.0001, DOGEUSDT:.00001, BNBUSDT:.01, ETHUSDT:.01 };
const step = {'5m':300000,'15m':900000};
const series = [];
const read = (group,s,f,path) => {
  if (!(s in tick) || !(f in step)) return;
  const bars = JSON.parse(gunzipSync(readFileSync(path))).map(r=>({
    at:r[0]+step[f],open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5]}));
  series.push({group,s,f,bars});
};
for (const file of readdirSync(archive).sort()) {
  const [,s,f]=file.split('-');
  read('November',s,f,archive+'/'+file);
}
for (const s of ['BTCUSDT','ETHUSDT','SOLUSDT']) {
  read('May-July',s,'15m','docs/research/mission1-qualification-b-20261202/data/klines-'+s+'-15m-1746057600000-1754006400000.json.gz');
}
if (recent) for (const file of readdirSync(recent).filter(x=>x.endsWith('.json')).sort()) {
  for (const row of JSON.parse(readFileSync(recent+'/'+file))) {
    const {s=row.symbol,f=row.frame,bars}=row;
    if (!(s in tick) || !(f in step)) continue;
    series.push({group:'December',s,f,bars:bars.map(([at,open,high,low,close])=>({at,open,high,low,close,volume:0}))});
  }
}

for(const {group,s,f,bars} of series){
  if(series.filter(r=>r.group===group&&r.s===s&&r.f===f).length!==1||
     bars.some((b,i)=>!Number.isSafeInteger(b.at)||b.at%step[f]||i>0&&b.at<=bars[i-1].at||
       ![b.open,b.high,b.low,b.close].every(x=>Number.isFinite(x)&&x>0)||
       b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)))
    throw Error('Duplicate or invalid candle series '+[group,s,f].join('/'));
}

// One vote per other instrument, using a simultaneous completed one-hour
// change. No future availability filter is applied to the peers.
const breadth = new Map();
function key(group,f,t){return [group,f,t].join(':');}
for (const {group,f,s,bars} of series) {
  const n=3600000/step[f];
  for(let j=n;j<bars.length;j++) {
    if(bars[j].at-bars[j-n].at!==3600000)continue;
    const k=key(group,f,bars[j].at);
    if(!breadth.has(k))breadth.set(k,new Map());
    breadth.get(k).set(s,Math.sign(bars[j].close-bars[j-n].close));
  }
}

// A new closed-bar idea. A previously reclaimed edge must hold through a
// pullback and reject a retest on the trigger. Require a higher low or lower
// high and a better entry, with the same observed extreme as the objective.
function defended(o,track) {
  const b=o.bars,last=b.at(-1),atr=o.facts.atr14,d=Math.sign(last.close-last.open);
  if(!d||d*(last.close-(last.high+last.low)/2)<=0)return;
  const hi=x=>d===1?x.high:-x.low,lo=x=>d===1?x.low:-x.high;
  for(let age=2;age<=5;age++){
    const sweep=b.at(-age-1),prior=b.slice(-age-21,-age-1),after=b.slice(-age);
    const boundary=Math.min(...prior.map(lo)),goal=Math.max(...prior.map(hi));
    if(lo(sweep)>=boundary||d*sweep.close<=boundary||d*sweep.close<=d*sweep.open||
       after.some(z=>lo(z)<=lo(sweep)||d*z.close<=boundary||hi(z)>=goal)||
       lo(last)>boundary+.25*atr||d*last.close>=d*sweep.close||d*last.close<=d*b.at(-2).close)continue;
    const side=d===1?'buy':'sell',family='FAILED_BREAKOUT';
    return {id:['strategy-gpt','1.0.0',family,o.id,side,track].join(':'),version:'1.0.0',
      strategyId:family,setupFamily:family,market:'crypto',side,referenceEntry:last.close,
      stop:d*(lo(sweep)-.1*atr),tp1:d*goal,tp2:d*goal,confirmationBoundary:d*boundary,
      observationId:o.id,source,symbol:o.symbol,sourceSymbol:o.sourceSymbol,timeframe:o.frame,
      track,confirmedAt:last.at,atr,maxHoldBars:track==='SCALP'?12:16,entryExpiresAt:last.at+300000,
      management:{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false},
      thesis:'Paper defended edge',invalidationReason:'Lost level',
      evidence:{sourceClose:last.at,levelsChangedForEligibility:false}};
  }
}

const source={source:'BYBIT_LINEAR_KLINES',provider:'BYBIT',identity:'scenario',url:null,priceBasis:'LAST_TRADE'};
function simulate(c,a,path) {
  const plan=intradayExit(c,a),partial=plan.management.kind==='TP1_THEN_RUNNER';
  const d=c.side==='buy'?1:-1,e=a.entryPrice,cost=a.modeledCostPerUnit;
  let qty=1,gain=0;
  for(const z of path){
    const adverse=d===1?z.low:-z.high,favorable=d===1?z.high:-z.low;
    const stop=qty===1?c.stop:e;
    let fill=null,stopped=false;
    if(adverse<=d*stop){fill=d*Math.min(d*stop,d*z.open);stopped=qty===1;}
    else if(qty===1&&partial&&favorable>=d*plan.tp1){
      gain=.5*d*(plan.tp1-e);qty=.5;
      // Resolve an ambiguous first-target and breakeven bar conservatively.
      if(adverse<=d*e)fill=e;
    }
    if(fill===null&&favorable>=d*c.tp2)fill=c.tp2;
    if(fill===null&&z===path.at(-1))fill=z.close;
    if(fill!==null)return {end:z.at,early:stopped&&z.at-c.confirmedAt<=2*step[c.timeframe],
      net:(qty*d*(fill-e)+gain-cost)/(d*(e-c.stop)+cost)};
  }
  throw Error('No complete horizon');
}

const events=[];
for(const {group,s,f,bars} of series){
  const track=f==='5m'?'SCALP':'INTRADAY',n=track==='SCALP'?12:16;
  for(let i=59;i+n<bars.length;i++){
    const b=bars.slice(i-59,i+1),t=bars[i].at,now=t+100;
    if(group==='November'&&t<Date.parse('2026-11-01T00:00Z'))continue;
    if(t-b.at(-32).at!==31*step[f]||bars[i+n].at-t!==n*step[f])continue;
    const o=scannerObservation(s,'vip_crypto',f,b,source,[],now);
    if(!o)continue;
    const prior=discoverStrategyCandidates(o,{now,tracks:[track]}).candidates;
    const extra=prior.some(x=>x.strategyId==='FAILED_BREAKOUT')?undefined:defended(o,track);
    const next=bars[i+1].open,tickSize=tick[s],spread=Math.max(next*.0002,tickSize);
    const quote={sourceSymbol:s,provider:source.provider,identity:source.identity,priceBasis:source.priceBasis,
      observedAt:now,bid:next-spread/2,ask:next+spread/2,tickSize};
    for(const raw of extra?[...prior,extra]:prior){
      const spaced=spaceCryptoSetup(raw,o.bars),c=alignStrategyStop(spaced,tickSize);
      const d=c.side==='buy'?1:-1;
      const peers=[...breadth.get(key(group,f,t))].filter(([name])=>name!==s);
      const vote=peers.length<2?null:peers.reduce((v,[,x])=>v+d*x,0);
      for(const slip of [5,14]){
        const policy={roundTripFeeBps:11,slippageBps:slip,fundingBps:1,spreadReserveFraction:1,
          costEvidenceId:'scenario',minimumNetRewardR:1,maximumSpreadBps:10,maximumAdverseAtr:.5,quoteMaxAgeMs:15000};
        const a=admitStrategyCandidate(c,quote,policy,now);
        if(a.reasons.includes('STRATEGY_CANDIDATE_INVALID'))throw Error('Invalid candidate');
        if(!a.eligible||cryptoSignalConfirmation(c,o.bars,a).length)continue;
        events.push({group,s,f,t,slip,head:costHeadroomBps(spaced),extra:raw===extra,
          riskBps:1e4*d*(spaced.referenceEntry-spaced.stop)/spaced.referenceEntry,
          bodyBps:1e4*d*(o.bars.at(-1).close-o.bars.at(-1).open)/spaced.referenceEntry,
          vote,bodyOverCost:d*(o.bars.at(-1).close-o.bars.at(-1).open)>=a.modeledCostPerUnit,
          affordable:a.modeledCostPerUnit<=.25*d*(a.entryPrice-c.stop),
          ...simulate(c,a,bars.slice(i+1,i+n+1))});
      }
    }
  }
}
// Rank only within simultaneous qualified candidates. "first" measures
// the first accepted trade if all other requests in the slot timed out.
// It is a stress scenario, not a proposed quota. Use completed prices and
// pre-quote stop only for the score. Each simulation suppresses overlap.
function report(rows,weight=()=>0,first=false){
  let previous;
  const busy=new Map(),net=[];
  for(const r of [...rows].sort((a,b)=>a.t-b.t||weight(b)-weight(a)||b.head-a.head||a.s.localeCompare(b.s))){
    if(busy.get(r.s)>r.t||(first&&previous===r.t))continue;
    previous=r.t;
    busy.set(r.s,r.end);net.push(r);
  }
  const n=net.length;
  return n?[n,net.filter(x=>x.early).length,net.filter(x=>x.net>0).length,
    +(net.reduce((v,x)=>v+x.net,0)/n).toFixed(3)]:null;
}
console.log('Each group shows trades, initial stops in first two bars, positive outcomes, mean R');
for(const group of new Set(series.map(r=>r.group)))for(const f of ['5m','15m'])for(const slip of [5,14]){
  const rows=events.filter(r=>r.group===group&&r.f===f&&r.slip===slip);
  if(!rows.length)continue;
  const main=rows.filter(x=>!x.extra);
  console.log(JSON.stringify({group,f,slip,baseline:report(main),opposed:report(main.filter(x=>x.vote!==null&&x.vote<0)),
    supported:report(main.filter(x=>x.vote>0)),body:report(main.filter(x=>x.bodyOverCost)),
    affordable:report(main.filter(x=>x.affordable)),defended:report(rows.filter(x=>x.extra)),
    allByRisk:report(main,x=>x.riskBps),firstByHeadroom:report(main,undefined,true),
    firstByRisk:report(main,x=>x.riskBps,true),firstByBody:report(main,x=>x.bodyBps,true),
    firstByBoth:report(main,x=>Number(x.bodyBps>=16)+Number(x.riskBps>=64),true)}));
}
