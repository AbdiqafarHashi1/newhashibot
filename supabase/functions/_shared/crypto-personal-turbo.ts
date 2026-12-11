/** Personal Crypto Turbo: closed-bar entries, fee-aware shared basket risk, and
 * broker-receipt-driven management. No network calls or order authority here.
 * Separate from VIP signals and Cell 47 prop profiles. */
import type {Bar} from './vip-engine/types.ts';
export const TURBO_SYMBOLS=['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','AVAXUSDT','LINKUSDT','SUIUSDT','ADAUSDT'] as const;
export type TurboSymbol=typeof TURBO_SYMBOLS[number];
export type TurboDirection=1|-1;
export type TurboFamily='TREND_RECLAIM'|'COMPRESSION_BREAK'|'RANGE_SWEEP';
export type TurboFrame=5|15;
export type TurboSetup={id:string;symbol:TurboSymbol;family:TurboFamily;frame:TurboFrame;at:number;side:TurboDirection;reference:number;stop:number;atr:number;score:number};
const finite=(n:number)=>Number.isFinite(n);
const positive=(n:number)=>finite(n)&&n>0;
const avg=(xs:readonly number[])=>xs.reduce((a,b)=>a+b,0)/xs.length;
const ema=(xs:readonly number[],n:number)=>xs.reduce((v,p,i)=>i?v+2*(p-v)/(n+1):p,0);
const hi=(xs:readonly Bar[])=>Math.max(...xs.map(x=>x.high));
const lo=(xs:readonly Bar[])=>Math.min(...xs.map(x=>x.low));
const validBar=(b:Bar)=>[b.at,b.open,b.high,b.low,b.close,b.volume].every(finite)&&b.low>0&&b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)&&b.volume>=0;
export function turboCandidates(symbol:TurboSymbol,frame:TurboFrame,at:number,rows:readonly Bar[]):TurboSetup[]{
 const width=frame*60_000;
 if(!TURBO_SYMBOLS.includes(symbol)||![5,15].includes(frame)||!Number.isSafeInteger(at)||at%width||rows.length<80)return [];
 const bars=rows.slice(-80);
 if(bars.at(-1)?.at!==at||bars.some((b,i)=>!validBar(b)||b.at%width||i>0&&b.at-bars[i-1].at!==width))return [];
 const b=bars.at(-1)!,prior=bars.slice(0,-1),p=prior.at(-1)!;
 const a=avg(prior.slice(-15).slice(1).map((x,i)=>Math.max(x.high-x.low,Math.abs(x.high-prior.slice(-15)[i].close),Math.abs(x.low-prior.slice(-15)[i].close))));
 if(!positive(a))return [];
 const closes=prior.map(x=>x.close),e20=ema(closes,20),e50=ema(closes,50);
 const e50Prev=ema(closes.slice(0,-5),50),vol=avg(prior.slice(-20).map(x=>x.volume));
 const recent=prior.slice(-12),upper=hi(recent),lower=lo(recent),range=b.high-b.low;
 if(!positive(range)||!positive(vol))return [];
 const found:TurboSetup[]=[];
 for(const side of [1,-1] as const){
  const aligned=side*(e20-e50)>0&&side*(e50-e50Prev)>0;
  const finish=side===1?(b.close-b.low)/range:(b.high-b.close)/range;
  const body=side*(b.close-b.open);
  const extreme=side===1?b.low:b.high,edge=side===1?upper:lower,opposite=side===1?lower:upper;
  const push=(family:TurboFamily,rawStop:number)=>{
   const stop=rawStop-side*.15*a,risk=side*(b.close-stop);
   // Do not chase tiny moves whose risk is dominated by execution friction.
   if(!positive(stop)||risk<.5*a||risk>2.5*a||risk/b.close<.0015)return;
   found.push({id:['turbo',frame,family,symbol,side,at].join(':'),symbol,family,frame,at,side,reference:b.close,stop,atr:a,
    score:Math.min(100,40*finish+25*Math.min(1,b.volume/(1.5*vol))+20*Math.min(1,Math.abs(body)/a)+15*(aligned?1:.5))});
  };
  if(aligned&&side*(p.close-e20)>0&&side*(extreme-e20)<=.15*a&&side*(b.close-e20)>0&&
     side*(b.close-(side===1?p.high:p.low))>0&&body>0&&finish>=.65)push('TREND_RECLAIM',side===1?Math.min(b.low,p.low):Math.max(b.high,p.high));
  if(aligned&&upper-lower<=3.0*a&&side*(b.close-edge)>.1*a&&side*(b.close-edge)<1.2*a&&
     body>.5*a&&finish>=.7&&b.volume>=1.25*vol)push('COMPRESSION_BREAK',side===1?b.low:b.high);
  if(Math.abs(e20-e50)<=.65*a&&side*(extreme-opposite)<-.1*a&&side*(b.close-opposite)>.15*a&&
     finish>=.7&&body>0)push('RANGE_SWEEP',extreme);
 }
 // Conflicting same-symbol signals abstain; same-direction candidates rank by the shared geometry.
 if(found.some(x=>x.side!==found[0]?.side))return [];
 return found.sort((x,y)=>y.score-x.score||x.id.localeCompare(y.id));
}
export type TurboCosts={fee:number;slippage:number};
export type TurboAccount={accountId:string;provider:'BINANCE'|'BYBIT';environment:'TESTNET'|'DEMO'|'LIVE';mode:'PERSONAL'|'PROP';
 equity:number;dayStartEquity:number;peakEquity:number;observedAt:number;ownedExposure:boolean;pendingOrders:number;
 baskets:readonly {symbol:string;remainingRiskCash:number;notional:number}[]};
export type TurboPolicy={riskPct:number;openRiskPct:number;dailyLossPct:number;peakLossPct:number;maxLeverage:number;legs:number;maxBaskets:number;exit:'QUICK'|'PARTIAL_RUNNER'};
export const TURBO_DEMO_POLICY:Readonly<TurboPolicy>={riskPct:.5,openRiskPct:1,dailyLossPct:2,peakLossPct:10,maxLeverage:3,legs:5,maxBaskets:2,exit:'PARTIAL_RUNNER'};
export type TurboQuote={at:number;bid:number;ask:number;step:number;minQty:number;maxQty:number;minNotional:number};
export type TurboPlan={id:string;accountId:string;symbol:TurboSymbol;side:TurboDirection;family:TurboFamily;frame:TurboFrame;at:number;entry:number;stop:number;tp1:number;tp2:number;qty:number;legs:readonly number[];firstQty:number;riskCash:number;deadline:number;costs:TurboCosts;exit:TurboPolicy['exit']};
const roundDown=(n:number,step:number)=>Number((Math.floor(n/step+1e-9)*step).toPrecision(14));
const costLoss=(entry:number,stop:number,side:TurboDirection,c:TurboCosts)=>{
 const exit=stop*(1-side*c.slippage);
 return side*(entry-exit)+c.fee*(entry+exit);
};
export function planTurboBasket(setup:TurboSetup,a:TurboAccount,q:TurboQuote,now:number,p:TurboPolicy=TURBO_DEMO_POLICY,costs:TurboCosts={fee:.0005,slippage:.001}):TurboPlan|null{
 // Sandbox only, account authority must independently approve every eventual order.
 if(a.mode!=='PERSONAL'||!((a.provider==='BINANCE'&&a.environment==='TESTNET')||(a.provider==='BYBIT'&&a.environment==='DEMO'))||!a.accountId||!a.ownedExposure||a.pendingOrders!==0)return null;
 if(![now,a.observedAt,q.at,setup.at].every(Number.isSafeInteger)||now-a.observedAt<0||now-a.observedAt>60_000||now-q.at<0||now-q.at>5000||now-setup.at<0||now-setup.at>90_000)return null;
 if(!TURBO_SYMBOLS.includes(setup.symbol)||![1,-1].includes(setup.side)||![5,15].includes(setup.frame)||!positive(setup.reference)||!positive(setup.stop)||!positive(setup.atr))return null;
 if(![a.equity,a.dayStartEquity,a.peakEquity,q.bid,q.ask,q.step,q.minQty,q.maxQty,q.minNotional].every(positive)||q.ask<q.bid||q.maxQty<q.minQty||a.peakEquity<a.equity)return null;
 if(![p.riskPct,p.openRiskPct,p.dailyLossPct,p.peakLossPct,p.maxLeverage].every(positive)||p.riskPct>2||p.openRiskPct>4||p.dailyLossPct>6||p.peakLossPct>20||p.maxLeverage>10||
    !Number.isInteger(p.legs)||p.legs<1||p.legs>5||!Number.isInteger(p.maxBaskets)||p.maxBaskets<1||p.maxBaskets>2||!['QUICK','PARTIAL_RUNNER'].includes(p.exit))return null;
 if(![costs.fee,costs.slippage].every(x=>finite(x)&&x>=0&&x<=.01)||a.baskets.length>=p.maxBaskets||a.baskets.some(x=>x.symbol===setup.symbol||!finite(x.remainingRiskCash)||x.remainingRiskCash<0||!finite(x.notional)||x.notional<0))return null;
 const side=setup.side,price=side===1?q.ask:q.bid,entry=price*(1+side*costs.slippage),risk=side*(entry-setup.stop);
 if(!positive(risk)||Math.abs(price-setup.reference)>.25*setup.atr||(q.ask-q.bid)>Math.min(.1*setup.atr,.0015*price))return null;
 const used=a.baskets.reduce((n,x)=>n+x.remainingRiskCash,0);
 const room=Math.min(a.equity*p.openRiskPct/100,a.equity-a.dayStartEquity*(1-p.dailyLossPct/100),a.equity-a.peakEquity*(1-p.peakLossPct/100))-used;
 const cash=Math.min(a.equity*p.riskPct/100,room*.9);
 const loss=costLoss(entry,setup.stop,side,costs);
 if(!positive(cash)||!positive(loss))return null;
 const exposure=a.baskets.reduce((n,x)=>n+x.notional,0);
 const max=Math.min(cash/loss,(a.equity*p.maxLeverage-exposure)/entry,q.maxQty);
 let legCount=p.legs,qty=0,legs:number[]=[];
 while(legCount>=1){
  // Legs are virtual allocations of one net venue position, not extra risk.
  const part=roundDown(max/legCount,q.step);
  if(part>=q.minQty&&part*entry>=q.minNotional){qty=Number((part*legCount).toPrecision(14));legs=Array(legCount).fill(part);break;}
  legCount--;
 }
 if(!positive(qty)||qty>max+q.step/1e6)return null;
 const firstQty=p.exit==='QUICK'?qty:roundDown(qty*.6,q.step);
 if(firstQty<q.minQty||firstQty*entry<q.minNotional||p.exit==='PARTIAL_RUNNER'&&(qty-firstQty<q.minQty||(qty-firstQty)*entry<q.minNotional))return null;
 const tp1=entry+side*Math.max(.8*risk,loss*1.35),tp2=p.exit==='QUICK'?tp1:entry+side*Math.max(1.8*risk,loss*2);
 if(!positive(tp1)||!positive(tp2))return null;
 return {id:a.accountId+':'+setup.id,accountId:a.accountId,symbol:setup.symbol,side,family:setup.family,frame:setup.frame,at:setup.at,entry,stop:setup.stop,tp1,tp2,qty,legs,firstQty,riskCash:qty*loss,deadline:setup.at+8*setup.frame*60_000,costs:{...costs},exit:p.exit};
}
export type TurboPosition={plan:TurboPlan;filledQty:number;remainingQty:number;actualEntry:number;workingStop:number|null;partialFilledQty:number;peak:number;pendingCommand:boolean;verifiedAt:number};
export type TurboCommand={action:'HOLD'|'RECONCILE'|'REDUCE'|'AMEND_STOP'|'FLATTEN';reason:string;quantity?:number;stop?:number;id?:string};
/** Only confirmed venue receipts establish quantities, TP1 completion or stop amendments.
 * A mark crossing a target is a request to reduce, never a fabricated fill. */
export function manageTurboBasket(p:TurboPosition,mark:number,now:number,accountLock=false):TurboCommand{
 const {plan}=p,side=plan.side;
 if(!Number.isSafeInteger(now)||![1,-1].includes(side)||!positive(plan.qty)||!positive(plan.stop)||!positive(plan.tp1)||!positive(plan.tp2)||!positive(plan.firstQty)||plan.firstQty>plan.qty||!positive(mark)||!positive(p.actualEntry)||!positive(p.filledQty)||!finite(p.remainingQty)||p.remainingQty<0||p.remainingQty>p.filledQty||p.filledQty>plan.qty+1e-9||
    !finite(p.partialFilledQty)||p.partialFilledQty<0||p.partialFilledQty>p.filledQty-p.remainingQty+1e-9||!Number.isSafeInteger(p.verifiedAt)||now-p.verifiedAt<0||now-p.verifiedAt>60_000||p.pendingCommand)return {action:'RECONCILE',reason:'FRESH_OWNED_FILL_AND_ORDER_RECEIPTS_REQUIRED'};
 if(p.remainingQty===0)return {action:'HOLD',reason:'CLOSED'};
 // Repeated reconciliation yields the same key, but a later tighter stop
 // or remaining partial amount is a genuinely different amendment.
 const command=(action:TurboCommand['action'],reason:string,extra:Partial<TurboCommand>={}):TurboCommand=>({action,reason,id:[plan.id,reason,p.remainingQty,extra.stop??'',extra.quantity??''].join(':'),...extra});
 if(accountLock||now>=plan.deadline)return command('FLATTEN',accountLock?'ACCOUNT_LOCK':'TIME_EXIT',{quantity:p.remainingQty});
 if(!positive(p.workingStop??0))return command('FLATTEN','NATIVE_PROTECTION_MISSING',{quantity:p.remainingQty});
 if(side*(mark-p.workingStop!)<=0)return command('FLATTEN','STOP_CROSSED',{quantity:p.remainingQty});
 if(side*(mark-plan.tp2)>=0)return command('FLATTEN','FINAL_TARGET',{quantity:p.remainingQty});
 const targetReduction=Math.min(p.filledQty,plan.firstQty);
 if(p.partialFilledQty+1e-9<targetReduction&&side*(mark-plan.tp1)>=0)return command('REDUCE','TP1',{quantity:Math.min(p.remainingQty,targetReduction-p.partialFilledQty)});
 if(p.partialFilledQty+1e-9>=targetReduction&&plan.exit==='PARTIAL_RUNNER'){
  const initialRisk=Math.abs(p.actualEntry-plan.stop),fee=plan.costs.fee,slip=plan.costs.slippage;
  const netBE=p.actualEntry*(1+side*fee)/(1-side*fee)/(1-side*slip);
  const trail=positive(p.peak)?p.peak-side*initialRisk:netBE;
  const desired=side*Math.max(side*netBE,side*trail);
  if(side*(desired-p.workingStop!)>0){
   if(side*(mark-desired)<=0)return command('FLATTEN','PROFIT_LOCK_CROSSED',{quantity:p.remainingQty});
   return command('AMEND_STOP','RUNNER_PROTECTION',{stop:desired,quantity:p.remainingQty});
  }
 }
 return {action:'HOLD',reason:'WAIT_FOR_NATIVE_EXIT'};
}
