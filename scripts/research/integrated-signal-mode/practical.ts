/** Historical compression and H4-channel evidence. */
import { writeFileSync } from 'node:fs';
import { advance, initialState } from '../../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { fxPractical } from '../../../supabase/functions/_shared/vip-engine/practical-strategies.ts';
import { WIDTH, type Bar, type Market } from '../../../supabase/functions/_shared/vip-engine/types.ts';
import { assets, out, five, sha, sources, stats, type Asset, type Plan } from './replay-inputs.ts';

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
