import {CELL47_ENGINES,CELL47_SYMBOLS,type Cell47Engine,type Cell47Symbol} from './cell47-profile.ts';

export interface Cell47Bar {t:number;o:number;h:number;l:number;c:number;v:number}
export interface Cell47Signal {symbol:Cell47Symbol;engine:Cell47Engine;side:1|-1;stop:number;fillRelative:boolean}
const HOUR = 3600;
const mean = (values:number[]) => values.reduce((sum,x)=>sum+x,0)/values.length;
const ema = (values:number[],period:number) => {
  let last=values[0];
  return values.map(value=>last=last+2*(value-last)/(period+1));
};
function wilder(values:number[],period:number) {
  let last=NaN;
  return values.map((value,i)=>{
    if (i===period-1) last=mean(values.slice(0,period));
    else if(i>=period) last+=(value-last)/period;
    return last;
  });
}
function aggregate(rows:readonly Cell47Bar[],hours:number) {
  const bars:Cell47Bar[]=[];
  for(let i=0;i+hours<=rows.length;i++){
    if(rows[i].t%(hours*HOUR)!==0)continue;
    const group=rows.slice(i,i+hours);
    bars.push({t:group[0].t,o:group[0].o,h:Math.max(...group.map(b=>b.h)),l:Math.min(...group.map(b=>b.l)),c:group.at(-1)!.c,v:group.reduce((sum,b)=>sum+b.v,0)});
    i+=hours-1;
  }
  return bars;
}
function atr(rows:readonly Cell47Bar[]) {
  return wilder(rows.map((b,i)=>i===0?b.h-b.l:Math.max(b.h-b.l,Math.abs(b.h-rows[i-1].c),Math.abs(b.l-rows[i-1].c))),14);
}
function adx(rows:readonly Cell47Bar[]) {
  const up:number[]=[],down:number[]=[];
  rows.slice(1).forEach((b,i)=>{
    const higher=b.h-rows[i].h,lower=rows[i].l-b.l;
    up.push(higher>Math.max(0,lower)?higher:0);
    down.push(lower>Math.max(0,higher)?lower:0);
  });
  const plus=wilder(up,14),minus=wilder(down,14);
  return [...Array<number>(14).fill(NaN),...wilder(plus.slice(13).map((p,i)=>{
    const m=minus[i+13];
    return p+m ? 100*Math.abs(p-m)/(p+m) : 0;
  }),14)];
}

/** Research parity uses the same confirmed hourly candles as the saved Python planner. */
export function cell47ConfirmedSignals(market:Record<string,readonly Cell47Bar[]>,boundary:number) {
  if(boundary%HOUR || Object.keys(market).length!==CELL47_SYMBOLS.length) throw Error('CELL47_HOURLY_BOUNDARY_REQUIRED');
  const signals:Cell47Signal[]=[];
  const h4Atr:Partial<Record<Cell47Symbol,number>>={};
  for(const symbol of CELL47_SYMBOLS){
    const bars=market[symbol];
    if(!bars || bars.length<1800 || bars.length>2800 || bars.some((b,i)=>b.t!==boundary-(bars.length-i)*HOUR || ![b.o,b.h,b.l,b.c,b.v].every(Number.isFinite) || b.l<=0 || b.l>Math.min(b.o,b.c)||b.h<Math.max(b.o,b.c)||b.v<0))throw Error('CELL47_CONTIGUOUS_HOURLY_INPUT_REQUIRED');
    const h4=aggregate(bars,4),daily=aggregate(bars,24);
    const width=atr(h4),strength=adx(h4),slow=ema(h4.map(b=>b.c),200),macro=ema(h4.map(b=>b.c),50),dailyTrend=ema(daily.map(b=>b.c),50);
    const gaps=new Map<1|-1,{near:number;far:number}>();
    let day=-1;
    const last=h4.length-1;
    const add=(engine:Cell47Engine,side:1|-1,stop:number,fillRelative=false)=>{
      const flat=last>=24&&Math.abs(macro[last]-macro[last-24])/macro[last]<.015;
      if(flat || side*(h4[last].c-macro[last])>0) signals.push({symbol,engine,side,stop,fillRelative});
    };
    h4.forEach((b,i)=>{
      const closeAt=b.t+4*HOUR;
      while(day+1<daily.length && daily[day+1].t+24*HOUR<=closeAt)day++;
      if(!(width[i]>0) || !Number.isFinite(strength[i]))return;
      for(const [side,{near,far}] of gaps){
        if(side*(b.c-far)<0){gaps.delete(side);continue;}
        const excursion=side===1?b.l:b.h;
        const rejection=b.h>b.l ? (side===1?b.c-b.l:b.h-b.c)/(b.h-b.l):0;
        if(day>=49 && side*(daily[day].c-dailyTrend[day])>0 && strength[i]>20 && side*(excursion-near)<=0 && rejection>=.65){
          if(closeAt===boundary)add('C1_FVG',side,far-side*.5*width[i]);
          gaps.delete(side);
        }
      }
      if(i>=2 && Math.abs(h4[i-1].c-h4[i-1].o)>1.2*width[i]){
        if(h4[i-2].h<b.l)gaps.set(1,{near:b.l,far:h4[i-2].h});
        if(h4[i-2].l>b.h)gaps.set(-1,{near:b.h,far:h4[i-2].l});
      }
      if(closeAt===boundary && i>=199 && strength[i]>25 && b.v>1.5*mean(h4.slice(i-20,i).map(x=>x.v))){
        const history=h4.slice(i-55,i);
        if(b.c>Math.max(slow[i],...history.map(x=>x.h)))add('C2_DONCHIAN',1,2*width[i],true);
        if(b.c<Math.min(slow[i],...history.map(x=>x.l)))add('C2_DONCHIAN',-1,2*width[i],true);
      }
    });
    if(h4[last].t+4*HOUR===boundary && width[last]>0) h4Atr[symbol]=width[last];
    const i=bars.length-1,b=bars[i],prev=bars[i-1],hourlyAtr=atr(bars)[i];
    const closes=bars.map(row=>row.c),fast=ema(closes,20),hourlySlow=ema(closes,50);
    if(strength[last]>=22&&hourlyAtr>0&&b.v>1.3*mean(bars.slice(i-20,i).map(row=>row.v))){
      for(const side of [1,-1] as const){
        const extreme=side===1?'l':'h',breaker=side===1?'h':'l';
        if(side*(h4[last].c-macro[last])>0 && side*(fast[i]-hourlySlow[i])>0 && side*(prev[extreme]-fast[i-1])<=0 && side*(prev.c-hourlySlow[i-1])>0 && side*(b.c-b.o)>0 && side*(b.c-prev[breaker])>0){
          const swing=side*Math.min(...bars.slice(i-2).map(row=>side*row[extreme]));
          add('C6_EMA20_50_PULLBACK',side,swing-side*.6*hourlyAtr);
        }
      }
    }
  }
  const btc=market.BTCUSDT.at(-1)!;
  const flash=btc.c/btc.o-1;
  return {h4Atr,signals:signals.filter(s=>s.symbol==='BTCUSDT'||s.side*flash>=-.02-1e-12)
    .sort((a,b)=>CELL47_ENGINES.indexOf(a.engine)-CELL47_ENGINES.indexOf(b.engine)||CELL47_SYMBOLS.indexOf(a.symbol)-CELL47_SYMBOLS.indexOf(b.symbol)||b.side-a.side)};
}
