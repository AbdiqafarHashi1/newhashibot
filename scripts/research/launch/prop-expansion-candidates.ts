import type {StrategyCandle} from '../../../supabase/functions/_shared/professional-strategies.ts';

export const PROP_EXPANSION_IDS = {
  gold:'gold.research-ny-london-rejection',
  silver:'silver.research-gold-followthrough',
  dow:'us30.research-opening-retest',
} as const;

type Bar = StrategyCandle;
type Offer = {id:string;bar:Bar;side:1|-1;stop:number;target:number;hold:number};
const ny = new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const london = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const M15 = 900_000;
const closeAt = (bar: Bar) => Date.parse(bar.open_time)+M15;
const minute = (t:number,f:Intl.DateTimeFormat) => {
  const [h,m]=f.format(t).split(':').map(Number);
  return h*60+m;
};
const day = (t:number) => new Date(t).toISOString().slice(0,10);
const mid = (bar:Bar) => (bar.close+bar.ask_close!)/2;

function grouped(rows:readonly Bar[]){
 const output = new Map<string,Bar[]>();
 for (const bar of rows) {
   const key=day(closeAt(bar)),list=output.get(key)??[];
   list.push(bar);
   output.set(key,list);
 }
 return output;
}
function range(rows:readonly Bar[]){
 return {hi:Math.max(...rows.map(b=>b.high)),lo:Math.min(...rows.map(b=>b.low))};
}
function push(out:Offer[], id:string, bar:Bar, side:1|-1, stop:number, target:number, hold:number, minimumR=1.2){
 const risk=side*(bar.close-stop);
 if(risk>0&&stop>0&&target>0&&side*(target-bar.close)/risk>=minimumR)
   out.push({id,bar,side,stop,target,hold});
}

export function expansionOffers(gold:readonly Bar[], silver:readonly Bar[], dow:readonly Bar[]){
 const out:Offer[]=[];
 for(const [,rows] of grouped(gold)){
  const reference=rows.filter(b=>{const m=minute(closeAt(b),london);return m>480&&m<=540;});
  if(reference.length!==4)continue;
  const {hi,lo}=range(reference),width=hi-lo;
  if(!(width>0))continue;
  for(const b of rows){
   const m=minute(closeAt(b),ny);
   if(m<=570||m>690)continue;
   const buy=b.low<=lo-.1*width&&b.close>lo&&b.close>(b.high+b.low)/2;
   const sell=b.high>=hi+.1*width&&b.close<hi&&b.close<(b.high+b.low)/2;
   if(buy===sell)continue;
   const side=buy?1:-1;
   push(out,PROP_EXPANSION_IDS.gold,b,side,(buy?b.low:b.high)-side*.1*width,(hi+lo)/2,8);
   break;
  }
 }
 const goldCloses = new Map(gold.map(b=>[closeAt(b),b]));
 for(const [,rows] of grouped(silver)){
  const i=rows.findIndex(b=>minute(closeAt(b),ny)===570);
  if(i<4)continue;
  const before=rows[i-4],current=rows[i],at=closeAt(current),l0=goldCloses.get(at-4*M15),l1=goldCloses.get(at);
  if(!l0||!l1||at-closeAt(before)!==4*M15)continue;
  const move=mid(l1)/mid(l0)-1,silverMove=mid(current)/mid(before)-1,side=move>0?1:-1;
  if(Math.abs(move)<.005||side*silverMove<=0||Math.abs(silverMove)>.5*Math.abs(move))continue;
  for(let j=i+1;j<=i+4&&j<rows.length;j++){
   const bar=rows[j];
   if(closeAt(bar)!==at+(j-i)*M15)break;
   if(side*(bar.close-current.close)<=0||side*(bar.close-rows[j-1].close)<=0)continue;
   push(out,PROP_EXPANSION_IDS.silver,bar,side,bar.close*(1-side*.005),bar.close*(1+side*.01),12);
   break;
  }
 }
 for(const [,rows] of grouped(dow)){
  const opening=rows.filter(b=>{const m=minute(closeAt(b),ny);return m>570&&m<=600;});
  if(opening.length!==2)continue;
  const {hi,lo}=range(opening),width=hi-lo;
  if(!(width>0))continue;
  let side:1|-1|undefined;
  for(const b of rows){
   const m=minute(closeAt(b),ny);
   if(m<=600||m>720)continue;
   if(!side){
    if(b.close>hi+.1*width)side=1;
    else if(b.close<lo-.1*width)side=-1;
    continue;
   }
   const boundary=side===1?hi:lo,wick=side===1?b.low:b.high;
   if(side*(wick-boundary)>0)continue;
   if(side*(wick-boundary)>=-.4*width&&side*(b.close-boundary)>0&&side*(b.close-b.open)>0){
    const stop=wick-side*.1*width;
    push(out,PROP_EXPANSION_IDS.dow,b,side,stop,b.close+2*(b.close-stop),8);
   }
   break;
  }
 }
 return out.sort((a,b)=>closeAt(a.bar)-closeAt(b.bar)||a.id.localeCompare(b.id));
}
