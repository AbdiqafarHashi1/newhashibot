// Fixed development input. Run from the repository root with Node >=23.
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {runVipPaperSubscriber} from '../../../supabase/functions/_shared/vip-paper-subscriber.ts';
import {VIP_CONFIG_IDS} from '../../../supabase/functions/_shared/vip-signal-policy.ts';
const root='docs/research/mission1-qualification-b-20261202';
const start=1746057600000,end=1754006400000,width=900000;
const hashes:Record<string,string>={};
function read(path:string){
  const bytes=readFileSync(path);
  hashes[path]=createHash('sha256').update(bytes).digest('hex');
  return JSON.parse(gunzipSync(bytes).toString());
}
const iso=(t:number)=>new Date(t).toISOString();
const proposals=read(root+'/signals.json.gz').signals;
const receipts=[];
for(const symbol of ['BTCUSDT','ETHUSDT','SOLUSDT']){
  const rows=read(root+'/data/klines-'+symbol+'-15m-'+start+'-'+end+'.json.gz');
  for(const s of proposals){
    if(s.symbol!==symbol||!VIP_CONFIG_IDS.includes(s.strategy_id)) continue;
    if(s.at<start||s.at>=end||(s.at-start)%width) throw Error('unexpected development source time');
    const expires=s.at+s.maximum_hold_ms;
    const bars=rows.slice((s.at-start)/width,(Math.min(end,expires)-start)/width).map((r:any[])=>({
      open_time:iso(r[0]),open:Number(r[1]),high:Number(r[2]),low:Number(r[3]),close:Number(r[4]),close_time:iso(r[6]+1)
    }));
    const signal_id=[s.strategy_id,symbol,s.at].join('/');
    const plan={signal_id,strategy_id:s.strategy_id,strategy_version:'retained-b',market:'crypto' as const,
      provider:'binance_usdm',symbol,timeframe:'15m',side:s.side===1?'buy' as const:'sell' as const,
      entry_low:s.reference,entry_high:s.reference,stop_loss:s.stop,tp1:s.tp1,tp2:s.target,
      risk_reward:Math.abs((s.target-s.reference)/(s.reference-s.stop)),expires_at:iso(expires)};
    const {trade}=runVipPaperSubscriber(plan,{mode:'offline_paper',admitted_at:iso(s.at),fee_bps_per_side:5},
      {provider:plan.provider,symbol,timeframe:'15m',candles:bars},iso(end));
    receipts.push({signal_id,status:trade.status,entry:trade.effective_entry,closed_at:trade.closed_at,
      reason:trade.closure_reason,gross_r:trade.gross_r,fee_r:trade.fee_r,net_r:trade.realized_r});
  }
}
const closed=receipts.filter(r=>r.status==='CLOSED'&&r.entry!==null);
const sum=(key:'net_r'|'gross_r'|'fee_r')=>closed.reduce((s,r)=>s+(r[key]??0),0);
console.log(JSON.stringify({hashes,proposals:receipts.length,activated:receipts.filter(r=>r.entry!==null).length,
  completed:closed.length,positive:closed.filter(r=>(r.net_r??0)>0).length,
  gross_r:sum('gross_r'),fee_r:sum('fee_r'),net_r:sum('net_r'),receipts},null,2));
