import {writeFileSync} from 'node:fs';
import {candles, observed, unpack} from '../commercial-c/native.mjs';
import {advance,initialState} from '../../../supabase/functions/_shared/vip-engine/state_manager.ts';
import {goldMomentumAt,goldMomentumSignal} from '../../../supabase/functions/_shared/vip-engine/forex-gold-momentum.ts';
import {halfHourBars,signalModeStrategies} from '../../../supabase/functions/_shared/vip-engine/forex-signal-mode.ts';
import {fxPractical} from '../../../supabase/functions/_shared/vip-engine/practical-strategies.ts';
import {forexChartCost} from '../../../supabase/functions/_shared/vip-engine/forex-reference-cost.ts';
import {WIDTH} from '../../../supabase/functions/_shared/vip-engine/types.ts';

const data=unpack(process.argv[2]), symbol='XAUUSD', five=candles(symbol,data.series[symbol]);
const fiveTimes=new Set(five.map(b=>Date.parse(b.open_time)));
const quarters=observed(five,15).filter(b=>[0,5,10].every(m=>fiveTimes.has(Date.parse(b.open_time)+m*60000)));
const hours=observed(five,60), four=observed(five,240);
const frames=Object.fromEntries(Object.entries({'5m':five,'15m':quarters,'1h':hours,'4h':four}).map(([tf,bars])=>[tf,{
  index:0,raw:bars,closed:bars.map(b=>({at:Date.parse(b.open_time)+WIDTH[tf],open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})),
}]));
const momentum=goldMomentumSignal, pull=fxPractical.find(r=>r.id==='FX-GOLD-M5-PULLBACK'),
  band=fxPractical.find(r=>r.id==='FX-GOLD-M5-BAND'), rotation=signalModeStrategies.find(r=>r.id==='FX-BALANCE');
const books={momentum:[momentum],pullback:[pull],rotation:[rotation],band:[band],private_book:[momentum,pull,rotation],
  with_band:[momentum,pull,rotation,band]};
const states=Object.fromEntries(Object.keys(books).map(k=>[k,initialState()]));
const rows=Object.fromEntries(Object.keys(books).map(k=>[k,[]]));
for(let at=data.start*60000;at<data.end*60000;at+=WIDTH['5m']){
  const bars={};
  for(const [tf,s] of Object.entries(frames)){
    while(s.index<s.closed.length && s.closed[s.index].at<=at)s.index++;
    bars[tf]=s.closed.slice(Math.max(0,s.index-240),s.index);
  }
  if(bars['5m'].at(-1)?.at!==at)continue;
  bars['30m']=halfHourBars(bars['15m']);
  const h=frames['1h'].index;
  const goldMomentum=bars['1h'].at(-1)?.at===at?goldMomentumAt(hours.slice(Math.max(0,h-240),h),at):undefined;
  for(const [k,rules] of Object.entries(books)){
    const step=advance(states[k],{at,clockWidth:WIDTH['5m'],markets:[{symbol,bars,goldMomentum}],calendar:{observedAt:at,events:[]},
      selectedStrategies:rules,signalModeEntries:true,forexRelease:()=>true,publication:true,
      signalMode:{mode:'SHADOW',researchFamilies:[],releasedFamilies:[],allows:()=>false},
      cost:(s,entry,exit,opened,closed)=>forexChartCost(s,entry,exit,opened,closed,[])});
    states[k]=step.state;
    for(const e of step.events)if(e.signal_status==='CONFIRMED')rows[k].push({id:e.parent_conditional_id,at,
      strategy:e.strategy_id,side:e.direction==='LONG'?1:-1,entry:e.entry_price,stop:e.sl,target:e.tp1,window:e.entry_window});
  }
}
writeFileSync(process.argv[3],JSON.stringify(rows));
