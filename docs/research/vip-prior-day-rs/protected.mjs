// Node 24, isolated offline research process. No changes to application modules.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {gunzipSync} from 'node:zlib';
import {runVipPaperSubscriber as gated} from '../../../supabase/functions/_shared/vip-paper-subscriber.ts';
const candidate='research.prior-day-liquid-leader';
assert.throws(()=>gated({strategy_id:candidate,expires_at:''},{admitted_at:''},{timeframe:'15m'},''),/strategy_not_crypto_vip/);
// Research copy admits this candidate and skips its gated renderer. Accounting is unchanged.
const gate='if (!(PERSONAL_CRYPTO_STRATEGIES as readonly string[]).includes(plan.strategy_id))';
registerHooks({load(url,ctx,next){
  const result=next(url,ctx);
  if(!url.endsWith('/vip-paper-subscriber.ts?research')) return result;
  const src=readFileSync(new URL(url),'utf8');
  assert.equal(src.split(gate).length,2);
  return {...result,source:src.replace('const preview=renderCanonicalVipSignal(', 'const preview=plan.strategy_id==="research.prior-day-liquid-leader"?null:renderCanonicalVipSignal(').replace(gate,`if (plan.strategy_id !== '${candidate}' && !(PERSONAL_CRYPTO_STRATEGIES as readonly string[]).includes(plan.strategy_id))`)};
}});
const {runVipPaperSubscriber:run}=await import('../../../supabase/functions/_shared/vip-paper-subscriber.ts?research');
const start=1746057600000,end=1754006400000,w=900000;
const symbols=['BTCUSDT','ETHUSDT','SOLUSDT'],prices={},rates={};
function read(name){
  return JSON.parse(gunzipSync(readFileSync(new URL('../mission1-qualification-b-20261202/data/'+name+'-'+start+'-'+end+'.json.gz',import.meta.url))));
}
const iso=t=>new Date(t).toISOString();
for(const s of symbols){
  prices[s]=read('klines-'+s+'-15m').map(([t,o,h,l,c],i)=>{
    assert.equal(t,start+i*w);
    return {open_time:iso(t),open:+o,high:+h,low:+l,close:+c};
  });
  assert.equal(prices[s].length,(end-start)/w);
  rates[s]=read('funding-'+s+'-rates');
}
const groups=new Map();
for(let i=96;i<prices.BTCUSDT.length;i+=96){
  const score=s=>prices[s][i-1].close/prices[s][i-96].open-1;
  const s=[...symbols].sort((a,b)=>score(b)-score(a))[0];
  if(score(s)<=0) continue;
  const bars=prices[s], reference=bars[i+1].open;
  const risk=reference*Math.sqrt(bars.slice(i-96,i).reduce((sum,b)=>sum+Math.log(b.close/b.open)**2,0));
  const expiry=start+(i+95)*w;
  const plan={signal_id:candidate+'/'+s+'/'+i,strategy_id:candidate,strategy_version:'frozen1',market:'crypto',provider:'binance_usdm',symbol:s,timeframe:'15m',side:'buy',entry_low:reference,entry_high:reference,stop_loss:reference-risk,tp1:reference+risk,tp2:reference+2*risk,risk_reward:2,expires_at:iso(expiry)};
  for(const delay of [0,15]) for(const cost of [8,15]){
    const j=i+1+delay/15,arrival=start+j*w;
    const events=rates[s].filter(e=>arrival<e.fundingTime && e.fundingTime<expiry);
    assert.equal(events.length,2);
    const policy={mode:'offline_paper',admitted_at:iso(arrival),fee_bps_per_side:cost};
    const feed={provider:plan.provider,symbol:s,timeframe:'15m',candles:bars.slice(j,i+95)};
    const terminal=run(plan,policy,feed,iso(expiry)).trade;
    assert.equal(terminal.status,'CLOSED');
    let paid=0,min=0,max=0;
    for(const e of events){
      const boundary=Math.floor(e.fundingTime/w)*w;
      const before=run(plan,policy,feed,iso(boundary)).trade;
      const after=run(plan,policy,feed,iso(boundary+w)).trade;
      const amounts=[before.remaining,after.remaining];
      if(before.effective_entry===null && after.effective_entry!==null) amounts.push(1);
      const unit=Number(e.markPrice)*Number(e.fundingRate);
      paid+=before.remaining*unit;
      min+=Math.min(...amounts.map(n=>n*unit));
      max+=Math.max(...amounts.map(n=>n*unit));
    }
    const entered=terminal.effective_entry!==null;
    const raw=entered?terminal.realized_r*risk/reference*10000:0;
    const feeFunding=paid/reference*10000;
    const originalEntry=bars[j].open,exit=bars[i+95].open;
    const original=10000*(exit-originalEntry-events.reduce((v,e)=>v+e.markPrice*e.fundingRate,0))/originalEntry-cost*(1+exit/originalEntry);
    if(!delay) assert(entered);
    if(entered) assert.equal(terminal.remaining,0);
    for(const period of ['ALL',iso(arrival).slice(0,7)]){
      const key=[period,delay,cost].join(',');
      const group=groups.get(key)??[];
      group.push({entered,reason:terminal.closure_reason,original,raw,net:raw-feeFunding,double:raw-2*feeFunding,lo:raw-max/reference*10000,hi:raw-min/reference*10000});
      groups.set(key,group);
    }
  }
}
console.log('period,delay,cost,n,entered,stop,be,tp2,open_expiry,fixed_bps,protected_bps,no_funding,double_funding,funding_lo,funding_hi,win_pct_entered,pf');
for(const [key,g] of groups){
  const mean=k=>(g.reduce((v,r)=>v+r[k],0)/g.length).toFixed(3);
  const count=k=>g.filter(r=>r.entered&&r.reason===k).length;
  const entered=g.filter(r=>r.entered).length;
  const pos=g.reduce((a,r)=>a+Math.max(r.net,0),0),neg=g.reduce((a,r)=>a-Math.min(r.net,0),0);
  if(key.startsWith('ALL'))assert.equal(g.length,65);
  if(key==='ALL,0,15')assert.equal(mean('original'),'52.239');
  if(key==='ALL,15,15')assert.equal(mean('original'),'54.103');
  assert.equal(entered,['STOP_LOSS','BREAK_EVEN_STOP','TP2','EXPIRED'].reduce((a,k)=>a+count(k),0));
  assert(g.every(r=>r.lo<=r.net+1e-9&&r.net<=r.hi+1e-9));
  console.log([key,g.length,entered,...['STOP_LOSS','BREAK_EVEN_STOP','TP2','EXPIRED'].map(count),...['original','net','raw','double','lo','hi'].map(mean),(100*g.filter(r=>r.net>0).length/entered).toFixed(2),(pos/neg).toFixed(3)].join(','));
}
