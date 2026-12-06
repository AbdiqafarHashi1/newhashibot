export const primary='crypto.launch-trend-pullback-48-1.5-5';
const W=14400000;
export function makeGate(datasets,symbols){
 const closes=new Map(datasets.filter(d=>d.timeframe==='4h').map(d=>[d.symbol,new Map(d.candles.map(b=>[Date.parse(b.open_time)+W,b.close]))]));
 if(symbols.length!==10||new Set(symbols).size!==10)throw Error('ten distinct symbols required');
 return (s,now)=>{
  if(s.strategy!==primary)return true;
  const t=Date.parse(s.sourceClose);
  if(!Number.isFinite(t)||t>now||now-t>=W)return false;
  const returns=new Map();
  for(const symbol of symbols){
   const series=closes.get(symbol);
   for(let k=0;k<=6;k++)if(!(series?.get(t-k*W)>0))return false;
   returns.set(symbol,series.get(t)/series.get(t-6*W)-1);
  }
  const sorted=[...returns.values()].sort((a,b)=>a-b),median=(sorted[4]+sorted[5])/2;
  return s.side==='buy'?returns.get(s.symbol)>median:s.side==='sell'&&returns.get(s.symbol)<median;
 };
}
