// Input is final net after costs. Never charge fees twice, infer zero from a
// missing receipt or pool USDT, paper R and two copies of the same signal.
export type Receipt={key:string;venue:'BYBIT'|'BINANCE'|'PAPER';closed:number|null;net:number|null;method:string};
const sum=(a:number[])=>a.reduce((x,y)=>x+y,0);
const avg=(a:number[])=>a.length?sum(a)/a.length:null;
export function metrics(rows:readonly Receipt[]){
 if(new Set(rows.map(x=>x.venue)).size>1)throw Error('SPLIT_VENUES_FIRST');
 const seen=new Set<string>(),events=new Map<number,number>();
 const done:number[]=[];
 for(const x of rows){
  if(!x.key||seen.has(x.key))throw Error('DUPLICATE_OR_MISSING_RECEIPT');
  seen.add(x.key);
  if(x.net===null||x.closed===null)continue;
  if(!Number.isFinite(x.net)||!Number.isSafeInteger(x.closed)||x.closed<=0)throw Error('BAD_RESULT');
  done.push(x.net);events.set(x.closed,(events.get(x.closed)??0)+x.net);
 }
 let equity=0,peak=0,drawdown=0;
 for(const [,net] of [...events].sort(([x],[y])=>x-y)){
  equity+=net;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,peak-equity);
 }
 const wins=done.filter(x=>x>0),losses=done.filter(x=>x<0);
 return {closed:done.length,pending:rows.length-done.length,wins:wins.length,losses:losses.length,flat:done.length-wins.length-losses.length,
   winPct:done.length?100*wins.length/done.length:null,net:done.length?equity:null,averageWin:avg(wins),averageLoss:avg(losses),
   expectancy:avg(done),profitFactor:losses.length?sum(wins)/-sum(losses):null,maxRealizedDrawdown:done.length?drawdown:null};
}
export function report(rows:Receipt[]){
 return Object.fromEntries([...new Set(rows.map(r=>r.venue))].map(v=>{
  const part=rows.filter(r=>r.venue===v);
  return [v,{unit:v==='PAPER'?'R':'USDT',total:metrics(part),methods:Object.fromEntries(
    [...new Set(part.map(r=>r.method))].sort().map(m=>[m,metrics(part.filter(r=>r.method===m))]))}];
 }));
}
