// Run from repository root using Node 24 and tar. Reused Nov 1–26 UTC only.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {runVipPaperSubscriber} from '../../../supabase/functions/_shared/vip-paper-subscriber.ts';
import {LAUNCH_SYMBOLS as symbols} from '../../../supabase/functions/_shared/launch-strategy-families.ts';
import {CRYPTO_VIP_CONFIG_IDS as ids,assertVipStrategy} from '../../../supabase/functions/_shared/vip-signal-policy.ts';
import {assertPublishableSignal} from '../../../supabase/functions/_shared/signal-publication-guard.ts';
const root='docs/research/personal-edge-20261127/',archive=root+'crypto-source-data.tar.gz';
assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'),JSON.parse(readFileSync(root+'crypto-source-data.json')).sha256);
const source=JSON.parse(gunzipSync(readFileSync(root+'fresh-crypto-signals.json.gz')));
const {start,end}=source;
assert.equal(end,Date.UTC(2026,10,27));assert.equal(start,Date.UTC(2026,10,1));
const names=execFileSync('tar',['tzf',archive],{encoding:'utf8'}).split('\n');
function read(prefix){
  const matches=names.filter(n=>n.startsWith(prefix)&&n.endsWith('-'+end+'.json.gz'));
  assert.equal(matches.length,1);
  return JSON.parse(gunzipSync(execFileSync('tar',['xOzf',archive,matches[0]],{maxBuffer:2000000})));
}
// A delivery sensitivity, not a claim that any of these proposals was published.
const skipStale=process.argv.includes('--no-stale');
const iso=t=>new Date(t).toISOString(), counts={},groups=new Map();
for(const symbol of symbols){
  const minutes=symbol==='DOGEUSDT'?5:15,width=minutes*60000,timeframe=minutes+'m';
  const bars=read('klines-'+symbol+'-'+timeframe+'-').filter(r=>r[0]>=start);
  assert.equal(bars.length,(end-start)/width);
  const candles=bars.map(([t,o,h,l,c],i)=>{
    assert.equal(t,start+i*width);
    return {open_time:iso(t),open:+o,high:+h,low:+l,close:+c};
  });
  const rates=read('funding-'+symbol+'-rates-');
  const proposals=source.signals.filter(s=>s.symbol===symbol&&ids.includes(s.strategy_id));
  counts[symbol]=ids.map(id=>proposals.filter(s=>s.strategy_id===id).length);
  for(const s of proposals){
    assertVipStrategy(s.strategy_id);
    assert.throws(()=>assertPublishableSignal(s,null,null,s.at),/CANONICAL_SIGNAL_REQUIRED/);
    assert(s.strategy_id!==ids[2]||(symbol==='ETHUSDT'&&s.timeframe==='1h'));
    assert(s.at>=start&&s.at<end);
    for(const delay of (minutes===5?[0,5,15]:[0,15])){
      const arrival=s.at+delay*60000,expiry=s.at+s.maximum_hold_ms;
      const missed=skipStale&&delay>0&&candles.slice((s.at-start)/width,(arrival-start)/width).some(b=>
        s.side===1?b.low<=s.stop||b.high>=s.tp1:b.high>=s.stop||b.low<=s.tp1);
      const plan={signal_id:[s.strategy_id,symbol,s.at].join('/'),strategy_id:s.strategy_id,strategy_version:'retained',market:'crypto',provider:'binance_usdm',symbol,timeframe,side:s.side===1?'buy':'sell',entry_low:s.reference,entry_high:s.reference,stop_loss:s.stop,tp1:s.tp1,tp2:s.target,risk_reward:Math.abs((s.target-s.reference)/(s.reference-s.stop)),expires_at:iso(expiry)};
      const feed={provider:plan.provider,symbol,timeframe,candles:candles.slice((arrival-start)/width,(Math.min(end,expiry)-start)/width)};
      for(const cost of [8,15]){
        const policy={mode:'offline_paper',admitted_at:iso(arrival),fee_bps_per_side:cost};
        const t=missed?{status:'MISSED_BEFORE_ARRIVAL',effective_entry:null}:runVipPaperSubscriber(plan,policy,feed,iso(end)).trade;
        let net=null;
        if(t.status==='CLOSED'&&t.effective_entry!==null){
          let funding=0;
          for(const f of rates.filter(f=>f.fundingTime>=arrival&&f.fundingTime<Date.parse(t.closed_at))){
            const at=Math.floor(f.fundingTime/width)*width;
            const before=runVipPaperSubscriber(plan,policy,feed,iso(at)).trade;
            const after=runVipPaperSubscriber(plan,policy,feed,iso(at+width)).trade;
            const rate=s.side*Number(f.markPrice)*Number(f.fundingRate);
            const sizes=[before.remaining,after.remaining];
            if(before.effective_entry===null&&after.effective_entry!==null)sizes.push(1);
            funding+=f.fundingTime===at?before.remaining*rate:Math.max(...sizes.map(q=>q*rate));
          }
          net=t.realized_r-funding/Math.abs(t.effective_entry-s.stop);
        }
        for(const panel of ['ten',...(delay===0&&cost===15?[symbol]:[]),...(['BTCUSDT','ETHUSDT','SOLUSDT'].includes(symbol)?['core']:[])]){
          const key=[panel,delay,cost].join(',');
          if(!groups.has(key))groups.set(key,[]);
          groups.get(key).push({net,entry:t.effective_entry,status:t.status});
        }
      }
    }
  }
}
console.log('IDs in count order',ids.join(','));
for(const [s,n] of Object.entries(counts))console.log(s,n.join(','));
console.log('panel,delay,cost,available_proposals,activated,completed,positive,win_pct,sum_net_R,PF');
for(const [key,v] of [...groups].sort()){
  const closed=v.flatMap(x=>x.net===null?[]:[x.net]),positive=closed.filter(x=>x>0),loss=closed.filter(x=>x<0);
  const sum=a=>a.reduce((s,x)=>s+x,0);
  console.log([key,v.length,v.filter(x=>x.entry!==null).length,closed.length,positive.length,(100*positive.length/closed.length).toFixed(2),sum(closed).toFixed(3),loss.length?(-sum(positive)/sum(loss)).toFixed(3):'undefined'].join(','));
}
