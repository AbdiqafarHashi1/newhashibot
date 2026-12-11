/** Frozen development arms. Emit the scanner's actual confirmations before evaluating subscriber arrivals. */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { advance, initialState } from '../../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { fxPractical } from '../../../supabase/functions/_shared/vip-engine/practical-strategies.ts';
import { scheduledBarClosed } from '../../../supabase/functions/_shared/conditional-market.ts';
import { forexCarryUnits } from '../../../supabase/functions/_shared/vip-forex-subscriber.ts';
import { WIDTH, type Bar, type Market } from '../../../supabase/functions/_shared/vip-engine/types.ts';

const root='docs/research/', out=root+'integrated-signal-mode/', five=WIDTH['5m'], quarter=WIDTH['15m'];
const sha=(buf:Buffer)=>createHash('sha256').update(buf).digest('hex');
const read=(p:string)=>JSON.parse(readFileSync(p,'utf8'));
const sources:Record<string,string>={};
function verified(dir:string,prefix:string) {
  const file=readdirSync(dir).find(s=>s.startsWith(prefix)&&s.endsWith('.json.gz'))!;
  const manifest=read(dir+'/'+file.replace('.json.gz','.manifest.json')), buf=gunzipSync(readFileSync(dir+'/'+file));
  const hash=sha(buf);
  if(hash!==(manifest.rows_sha256??manifest.rowsSha256))throw Error(file);
  sources[file]=hash;return JSON.parse(buf.toString());
}
type Quote=Bar & {askOpen:number;askHigh:number;askLow:number;askClose:number};
type Asset={symbol:string; small:Map<number,Quote>; quarters:Map<number,Bar>; h4:Map<number,Bar>; funding:{at:number;rate:number;mark:number}[]};
const assets:Asset[]=[];
function roll(bars:Map<number,Quote>,width:number) {
  const result=new Map<number,Bar>(); let group:Quote[]=[];
  for (const b of bars.values()) {
    if(b.at%width===five)group=[];
    group.push(b);
    if(b.at%width || group.length!==width/five || group[0].at!==b.at-width+five)continue;
    result.set(b.at,{at:b.at,open:group[0].open,high:Math.max(...group.map(x=>x.high)),low:Math.min(...group.map(x=>x.low)),
      close:b.close,volume:group.reduce((a,x)=>a+x.volume,0),askLow:Math.min(...group.map(x=>x.askLow))});
  }
  return result;
}
for(const symbol of ['GBPUSD','USDJPY','BTCUSDT','ETHUSDT','SOLUSDT']){
  const small=new Map<number,Quote>(), isCrypto=symbol.endsWith('USDT');
  let quarters:Map<number,Bar>, funding:Asset['funding']=[];
  if(isCrypto){
    const dir=root+'mission1-qualification-b-20261202/data';
    const native=verified(dir,'klines-'+symbol+'-15m-');
    quarters=new Map(native.map((r:any[])=>[r[0]+quarter,{at:r[0]+quarter,open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5]}]));
    funding=verified(dir,'funding-'+symbol+'-').map((r:any)=>({at:+r.fundingTime,rate:+r.fundingRate,mark:+r.markPrice}));
    for(const m of read(out+'perp-arrival-sources.json').filter((m:any)=>m.symbol===symbol)){
      const b=readFileSync('.tmp/signal-perp-arrivals/'+m.name);
      if(sha(b)!==m.rows_sha256)throw Error(m.name);
      for(const [t,o,h,l,c] of JSON.parse(b.toString()))small.set(t+five,{at:t+five,open:o,high:h,low:l,close:c,volume:1,askOpen:o,askLow:l,askHigh:h,askClose:c});
    }
    for(const [t,b] of roll(small,quarter)){
      const nativeBar=quarters.get(t);
      if(!nativeBar||['open','high','low','close'].some(k=>b[k as 'open']!==nativeBar[k as 'open']))throw Error('M5/M15 source mismatch '+symbol+' '+t);
    }
  } else {
    for(const month of ['02','03'])for(const r of verified(root+'mission1-forex-20261203/data',symbol+'-5m-2026-'+month)){
      const t=Date.parse(r.open_time)+five;
      small.set(t,{at:t,open:r.open,high:r.high,low:r.low,close:r.close,volume:r.volume,askOpen:r.ask_open,askHigh:r.ask_high,askLow:r.ask_low,askClose:r.ask_close});
    }
    quarters=roll(small,quarter);
  }
  assets.push({symbol,small,quarters,h4:isCrypto?new Map():roll(small,WIDTH['4h']),funding});
}

type Plan={id:string;symbol:string;strategy:string;side:number;at:number;entry:number;stop:number;target:number;end:number;zone:number};
function plans(symbols:Asset[],ids:string[]) {
  const all:Plan[]=[], series=new Map(symbols.map(a=>[a.symbol,{q:[] as Bar[],h:[] as Bar[]}]));
  const clock=[...new Set(symbols.flatMap(a=>[...a.quarters.keys()]))].sort((a,b)=>a-b);
  let state=initialState();
  for (const at of clock){
    const markets:Market[]=symbols.map(a=>{
      const s=series.get(a.symbol)!, q=a.quarters.get(at), h=a.h4.get(at);
      if(q){s.q.push(q);if(s.q.length>240)s.q.shift();}
      if(h){s.h.push(h);if(s.h.length>240)s.h.shift();}
      return {symbol:a.symbol,bars:{'15m':s.q,'4h':s.h}};
    });
    const reaction=advance(state,{at,markets,publication:true,signalModeEntries:true,forexRelease:()=>true,
      selectedStrategies:fxPractical.filter(rule=>ids.includes(rule.id)),calendar:{observedAt:at,events:[]},
      signalMode:{mode:'SHADOW',researchFamilies:[],releasedFamilies:[],allows:id=>ids.includes(id)}});
    state=reaction.state;
    for(const e of reaction.events)if(e.signal_status==='CONFIRMED'){
      all.push({id:e.parent_conditional_id,strategy:e.strategy_id,symbol:e.symbol,side:e.direction==='LONG'?1:-1,at,entry:e.entry_price,
        stop:e.sl,target:e.tp1,zone:.35*Math.abs(e.entry_price-e.sl),end:e.entry_window?.exit_ms??Date.parse(e.exit_by!)});
    }
  }
  return all;
}
type Fill={state:string;r?:number;end?:number};
function settle(p:Plan,a:Asset,delay:number,stress:boolean):Fill{
  const crypto=a.symbol.endsWith('USDT'), risk=Math.abs(p.entry-p.stop), long=p.side===1;
  let fill:number|undefined, opened=0;
  // If a currency time limit falls during the scheduled weekend, use the first tradable open.
  // A gap during trading hours remains unresolved.
  const horizon=!crypto && scheduledBarClosed(a.symbol,p.end-five,five,'EXNESS_BROKER_BID_ASK') ? p.end+3*WIDTH['1d'] : p.end;
  for(let at=p.at;at<horizon;at+=five){
    const q=a.small.get(at+five);
    if(!q){if(!crypto && scheduledBarClosed(a.symbol,at,five,'EXNESS_BROKER_BID_ASK'))continue;return {state:'unresolved_gap_or_cutoff'};}
    const lo=long?q.low:q.askLow, hi=long?q.high:q.askHigh, open=long?q.open:q.askOpen;
    const stop=long?lo<=p.stop:hi>=p.stop, target=long?hi>=p.target:lo<=p.target;
    if(fill===undefined){
      const next=long?q.askOpen:q.open;
      if(at>=p.at+delay*60000 && Math.abs(next-p.entry)<=p.zone && p.side*(open-p.stop)>0 && p.side*(p.target-open)>0){fill=next;opened=at;}
      else {
        if(stop||target)return {state:'barrier_before_entry'};
        if(at>=p.at+15*60000)return {state:'expired_zone'};
        continue;
      }
    }
    const reopen=at>=p.end;
    if(!(stop||target||at+five===p.end||reopen))continue;
    const exit=reopen?open:stop?(long?Math.min(open,p.stop):Math.max(open,p.stop)):target?p.target:long?q.close:q.askClose;
    const closed=reopen?at:at+five;
    const cost=crypto? (stress?.0015:.0008)*(fill+exit)+a.funding.filter(f=>f.at>opened && f.at<=closed).reduce((s,f)=>s+p.side*f.mark*f.rate,0):
      (stress?1.5:.5)*(fill+exit)/10000 + (stress?5:3.5)*(a.symbol.startsWith('USD')?fill+exit:2)/100000 +
      fill*forexCarryUnits(opened,closed)*(stress?.0003:.0001);
    return {state:reopen?'reopen_time':stop?'stop':target?'target':'time',end:closed,r:(p.side*(exit-fill)-cost)/risk};
  }
  return {state:'unresolved'};
}
function stats(ps:Plan[],lag:number,stress:boolean,dates:string[]){
  const fills=ps.map(p=>({...settle(p,assets.find(a=>a.symbol===p.symbol)!,lag,stress),day:new Date(p.at).toISOString().slice(0,10)}));
  const closed=fills.filter(x=>x.r!==undefined).sort((a,b)=>a.end!-b.end!);
  let eq=0,peak=0,dd=0,gain=0,loss=0,wins=0;
  const states:Record<string,number>={},monthly:Record<string,number>=Object.fromEntries(dates.map(d=>[d.slice(0,7),0])),actions:Record<string,number>={};
  for(const f of fills)states[f.state]=(states[f.state]??0)+1;
  for(const f of closed){const v=f.r!;eq+=v;peak=Math.max(eq,peak);dd=Math.max(dd,peak-eq);gain+=Math.max(0,v);loss+=Math.max(0,-v);wins+=Number(v>0);
    monthly[new Date(f.end!).toISOString().slice(0,7)]+=v;actions[f.day]=(actions[f.day]??0)+1;}
  return {plans:ps.length,closes:closed.length,wins,net_r:eq,pf:loss?gain/loss:null,expectancy_r:closed.length?eq/closed.length:null,drawdown_r:dd,
    days:dates.length,closes_per_day:closed.length/dates.length,days_with_five:Object.values(actions).filter(n=>n>=5).length,monthly_r:monthly,states};
}
const books:Record<string,any>={};
for(const ids of [['CR-COMPRESSION'],['FX-COMPRESSION'],['FX-H4-CHANNEL'],['FX-COMPRESSION','FX-H4-CHANNEL']]){
  const crypto=ids[0].startsWith('CR-'),pool=assets.filter(a=>a.symbol.endsWith('USDT')===crypto),ps=plans(pool,ids);
  const dates=[...new Set(pool.flatMap(a=>[...a.small.keys()].map(t=>new Date(t-five).toISOString().slice(0,10))))]
    .filter(d=>crypto||![0,6].includes(new Date(d).getUTCDay())).sort();
  const arms=(p:Plan[])=>Object.fromEntries([0,5,15].flatMap(lag=>[false,true].map(stress=>[lag+'m/'+(stress?'adverse':'ordinary'),stats(p,lag,stress,dates)])));
  books[ids.join('+')]={all:arms(ps),symbols:Object.fromEntries(pool.map(a=>[a.symbol,arms(ps.filter(p=>p.symbol===a.symbol))])),
    confirmations_sha256:sha(Buffer.from(ps.map(p=>p.id).join('\n')))};
}
writeFileSync(out+'practical.json',JSON.stringify({sources,books,calendar:'FX entries conditional on a clear calendar; historical event snapshots unavailable.',
  basis:'M5 OHLC arrivals, observed FX bid/ask, stop first within a bar, gaps unresolved. Official M5 Binance USD-M archives matched to native M15. Funding charged at settlement bar end.'},null,2)+'\n');
