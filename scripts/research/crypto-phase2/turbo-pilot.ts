/** Reproducible development-only OHLC pilot. No network, holdout or broker orders. */
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {turboCandidates,planTurboBasket,manageTurboBasket,TURBO_DEMO_POLICY,type TurboPlan,type TurboPosition,type TurboSymbol,type TurboCosts} from '../../../supabase/functions/_shared/crypto-personal-turbo.ts';
import type {Bar} from '../../../supabase/functions/_shared/vip-engine/types.ts';
const native5=process.argv.includes('--doge-native5');
const dir=native5?'docs/research/personal-edge-20261127/data':'docs/research/mission1-qualification-b-20261202/data',start=native5?1793491200000:1746057600000,end=native5?1795737600000:1754006400000,width=native5?300000:900000;
const frame=native5?5:15;
const symbols:readonly TurboSymbol[]=native5?['DOGEUSDT']:['BTCUSDT','ETHUSDT','SOLUSDT'];
const sources:Record<string,string>={},data=new Map<TurboSymbol,Bar[]>(),funding=new Map<number,{symbol:TurboSymbol;rate:number;mark:number}[]>();
function read(path:string){const raw=readFileSync(path);sources[path]=createHash('sha256').update(raw).digest('hex');return JSON.parse(gunzipSync(raw).toString());}
for(const symbol of symbols){
 const sourceStart=native5?1793404800000:start;
 const rows:unknown[][]=read(dir+'/klines-'+symbol+'-'+frame+'m-'+sourceStart+'-'+end+'.json.gz').filter((r:unknown[])=>Number(r[0])>=start);
 const bars=rows.map(r=>({at:Number(r[0])+width,open:Number(r[1]),high:Number(r[2]),low:Number(r[3]),close:Number(r[4]),volume:Number(r[5])}));
 if(bars.length!==(end-start)/width||bars.some((b,i)=>b.at!==start+(i+1)*width||![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.low<=0||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||b.volume<0))throw Error('INVALID_ARCHIVE');
 data.set(symbol,bars);
 const fees=read(dir+'/funding-'+symbol+'-rates-'+start+'-'+end+'.json.gz') as {fundingTime:number;fundingRate:string;markPrice:string}[];
 for(const f of fees){const at=Number(f.fundingTime);if(!Number.isSafeInteger(at)||at<start||at>=end||!Number.isFinite(Number(f.fundingRate))||!(Number(f.markPrice)>0))throw Error('INVALID_FUNDING');if(at%width>1000)throw Error('UNEXPECTED_FUNDING_TIMESTAMP');const boundary=at-at%width,list=funding.get(boundary)??[];list.push({symbol,rate:Number(f.fundingRate),mark:Number(f.markPrice)});funding.set(boundary,list);}
}
type Basket={plan:TurboPlan;remaining:number;partial:number;stop:number;peak:number;net:number};
function replay(exit:'QUICK'|'PARTIAL_RUNNER',costs:TurboCosts){
 const policy={...TURBO_DEMO_POLICY,exit};const active=new Map<TurboSymbol,Basket>(),trades:{family:string;net:number;reason:string}[]=[];
 const entries:Record<string,number>={},monthly:Record<string,number>={},stats:Record<string,number>={};
 let cash=5000,peak=5000,dayStart=5000,day='',locked=false,peakLocked=false,drawdown=0,fees=0,fund=0,admissions=0,opportunities=0;
 const count=(k:string)=>{stats[k]=(stats[k]??0)+1;};
 const settle=(b:Basket,qty:number,price:number,reason:string)=>{if(!(qty>0&&qty<=b.remaining+1e-8&&price>0))throw Error('INVALID_SIM_FILL');const fill=price*(1-b.plan.side*costs.slippage),fee=fill*qty*costs.fee,net=b.plan.side*(fill-b.plan.entry)*qty-fee;cash+=net;b.net+=net;fees+=fee;b.remaining=Math.max(0,b.remaining-qty);if(b.remaining<1e-8){active.delete(b.plan.symbol);trades.push({family:b.plan.family,net:b.net,reason});}};
 for(let i=80;i<(end-start)/width;i++){
  const at=start+i*width,dayKey=new Date(at+3*3600000).toISOString().slice(0,10);
  const marks=(close:boolean)=>[...active.values()].reduce((n,b)=>n+b.plan.side*((close?data.get(b.plan.symbol)![i].close:data.get(b.plan.symbol)![i].open)-b.plan.entry)*b.remaining,0);
  const equity=()=>cash+marks(false);
  for(const f of funding.get(at)??[]){const b=active.get(f.symbol);if(b){const fee=b.plan.side*f.rate*f.mark*b.remaining;cash-=fee;b.net-=fee;fund+=fee;}}
  if(day!==dayKey){day=dayKey;dayStart=equity();locked=false;}
  peak=Math.max(peak,equity());drawdown=Math.max(drawdown,1-equity()/peak);
  if(equity()<=peak*(1-policy.peakLossPct/100))peakLocked=true;
  if(equity()<=dayStart*(1-policy.dailyLossPct/100))locked=true;
  if(locked||peakLocked)for(const b of [...active.values()])settle(b,b.remaining,data.get(b.plan.symbol)![i].open,'ACCOUNT_LOCK');
  const candidates=symbols.flatMap(s=>turboCandidates(s,frame,at,data.get(s)!.slice(i-80,i))).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
  opportunities+=candidates.length;
  if(!locked&&!peakLocked)for(const setup of candidates){
   if(active.has(setup.symbol))continue;
   const mark=data.get(setup.symbol)![i].open;
   const plan=planTurboBasket(setup,{accountId:'offline-pilot',provider:'BINANCE',environment:'TESTNET',mode:'PERSONAL',equity:equity(),dayStartEquity:dayStart,peakEquity:Math.max(peak,equity()),observedAt:at,ownedExposure:true,pendingOrders:0,baskets:[...active.values()].map(b=>{const m=data.get(b.plan.symbol)![i].open;return {symbol:b.plan.symbol,remainingRiskCash:b.remaining*(Math.max(0,b.plan.side*(m-b.stop*(1-b.plan.side*costs.slippage)))+costs.fee*b.stop),notional:b.remaining*m};})},{at,bid:mark*.9999,ask:mark*1.0001,step:setup.symbol==='DOGEUSDT'?1:setup.symbol==='SOLUSDT'?.01:.001,minQty:setup.symbol==='DOGEUSDT'?1:setup.symbol==='SOLUSDT'?.01:.001,maxQty:1e9,minNotional:5},at,policy,costs);
   if(!plan)continue;
   const fee=plan.entry*plan.qty*costs.fee;cash-=fee;fees+=fee;admissions++;entries[day]=(entries[day]??0)+1;count(plan.family);
   active.set(plan.symbol,{plan,remaining:plan.qty,partial:0,stop:plan.stop,peak:plan.entry,net:-fee});
  }
  for(const b of [...active.values()]){
   const {plan:p}=b,bar=data.get(p.symbol)![i],side=p.side,low=side===1?bar.low:bar.high,high=side===1?bar.high:bar.low;
   if(at>=p.deadline){settle(b,b.remaining,bar.open,'TIME_EXIT');continue;}
   if(side*(low-b.stop)<=0){settle(b,b.remaining,side===1?Math.min(bar.open,b.stop):Math.max(bar.open,b.stop),'STOP');continue;}
   if(side*(high-p.tp2)>=0){if(b.partial===0&&p.exit==='PARTIAL_RUNNER'){const qty=Math.min(b.remaining,p.firstQty);settle(b,qty,p.tp1,'TP1');b.partial=qty;}if(b.remaining>1e-8)settle(b,b.remaining,p.tp2,'FINAL_TARGET');continue;}
   if(b.partial===0&&side*(high-p.tp1)>=0){const qty=Math.min(b.remaining,p.firstQty);settle(b,qty,p.tp1,'TP1');b.partial=qty;}
   if(!active.has(p.symbol))continue;
   b.peak=side*Math.max(side*b.peak,side*high);
   const pos:TurboPosition={plan:p,filledQty:p.qty,remainingQty:b.remaining,actualEntry:p.entry,workingStop:b.stop,partialFilledQty:b.partial,peak:b.peak,pendingCommand:false,verifiedAt:bar.at};
   const decision=manageTurboBasket(pos,bar.close,bar.at);
   if(decision.action==='AMEND_STOP')b.stop=decision.stop!;
   else if(decision.action==='FLATTEN')settle(b,b.remaining,bar.close,decision.reason);
  }
  const marked=cash+marks(true);peak=Math.max(peak,marked);drawdown=Math.max(drawdown,1-marked/peak);monthly[new Date(at+3*3600000).toISOString().slice(0,7)]=marked;
  if(marked<=dayStart*(1-policy.dailyLossPct/100))locked=true;if(marked<=peak*(1-policy.peakLossPct/100))peakLocked=true;
 }
 for(const b of [...active.values()])settle(b,b.remaining,data.get(b.plan.symbol)!.at(-1)!.close,'END_OF_SAMPLE');
 const gains=trades.filter(t=>t.net>0).reduce((n,t)=>n+t.net,0),losses=-trades.filter(t=>t.net<0).reduce((n,t)=>n+t.net,0);
 let previous=5000;const monthReturns=Object.fromEntries(Object.entries(monthly).map(([m,v])=>{const r=(v/previous-1)*100;previous=v;return [m,r];}));
 return {exit,costs,opportunities,admissions,settled:trades.length,activeDays:Object.keys(entries).length,daysWithAtLeastTwo:Object.values(entries).filter(n=>n>=2).length,netReturnPct:(cash/5000-1)*100,winRatePct:trades.length?100*trades.filter(t=>t.net>0).length/trades.length:null,profitFactor:losses?gains/losses:null,maxSampledDrawdownPct:drawdown*100,peakLocked,fees,fundingPaid:fund,monthReturns,familyEntries:stats};
}
console.log(JSON.stringify({scope:native5?'DEVELOPMENT_ONLY_DOGE_NATIVE_5M':'DEVELOPMENT_ONLY_15M_OHLC',start:new Date(start).toISOString(),end:new Date(end).toISOString(),symbols,warmupBars:80,sources,assumptions:'Archived native USD-M candles; modeled 2bps total spread, illustrative quantity filters, fee and slippage per side, observed funding events, conservative stop-first OHLC, no executable quotes or fills. Marked drawdown only; not independent qualification.',results:[{fee:.0005,slippage:.001},{fee:.0005,slippage:.0001},{fee:.0002,slippage:.0001},{fee:0,slippage:0}].flatMap(costs=>[replay('QUICK',costs),replay('PARTIAL_RUNNER',costs)])},null,2));
