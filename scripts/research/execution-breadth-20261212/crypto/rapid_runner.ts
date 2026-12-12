/** Exact native Turbo entry/planner/manager control on retained 5m and15m bars.
 * Historical fills below are simulations, never provider receipts or authority.
 */
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {gunzipSync,gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {turboCandidates,planTurboBasket,manageTurboBasket,TURBO_DEMO_POLICY,type TurboPlan,type TurboPosition,type TurboSymbol,type TurboSetup,type TurboCosts} from '../../../../supabase/functions/_shared/crypto-personal-turbo.ts';
import type {Bar} from '../../../../supabase/functions/_shared/vip-engine/types.ts';
const frame=Number(process.argv[2]??5) as 5|15;if(![5,15].includes(frame))throw Error('FRAME');
const cache='.tmp/execution-breadth-20261212/crypto',out='docs/research/execution-breadth-20261212/crypto';
const raw=readFileSync(cache+`/turbo-${frame}m-input.json.gz`),input=JSON.parse(gunzipSync(raw).toString());
const width=frame*60000,symbols=input.symbols as TurboSymbol[];
const data=new Map<TurboSymbol,Bar[]>();
for(const s of symbols)data.set(s,input.rows[s].map((r:number[])=>({at:r[0]+width,open:r[1],high:r[2],low:r[3],close:r[4],volume:r[5]})));
delete input.rows;
const count=data.get(symbols[0])!.length;
const transferRaw=readFileSync(cache+`/rapid-${frame}m-offers.json.gz`);
const transfer=JSON.parse(gunzipSync(transferRaw).toString()) as Record<string,number[][]>;
const catalogueRaw=readFileSync(out+`/rapid-${frame}m-catalogue.json`);
const catalogue=JSON.parse(catalogueRaw.toString());
let offers=new Map<number,TurboSetup[]>();
function choose(approach:string){
 offers=new Map<number,TurboSetup[]>();
 for(const [index,s,direction,reference,stop,atr,score] of transfer[approach]){
  const at=input.start+index*width;
  const setup={id:['rapid',frame,approach,s,at].join(':'),symbol:symbols[s],family:approach,frame,at,side:direction,reference,stop,atr,score} as unknown as TurboSetup;
  const group=offers.get(index)??[];group.push(setup);offers.set(index,group);
 }
}
type Basket={plan:TurboPlan;remaining:number;partial:number;stop:number;peak:number;net:number;opened:number;fees:number;funding:number};
function replay(period:'development'|'validation',family:string,cost:'ordinary'|'adverse'){
 const start=period==='development'?input.start:input.split,end=period==='development'?input.split:input.end;
 const costs:TurboCosts={fee:.0006,slippage:cost==='ordinary'?.0005:.001};
 const policy=TURBO_DEMO_POLICY,active=new Map<TurboSymbol,Basket>(),trades:any[]=[],equityPath:any[]=[];
 let cash=25000,peak=25000,dayStart=25000,day=-1,dailyLocked=false,peakLocked=false,drawdown=0,fees=0,funding=0,admissions=0,opportunities=0,terminal=0;
 const settle=(b:Basket,qty:number,price:number,at:number,reason:string)=>{
  if(!(qty>0&&qty<=b.remaining+1e-8&&price>0))throw Error('SIM_FILL');
  const fill=price*(1-b.plan.side*costs.slippage),fee=fill*qty*costs.fee,net=b.plan.side*(fill-b.plan.entry)*qty-fee;
  cash+=net;b.net+=net;b.fees+=fee;fees+=fee;b.remaining=Math.max(0,b.remaining-qty);
  if(b.remaining<1e-8){active.delete(b.plan.symbol);trades.push({symbol:b.plan.symbol,family:b.plan.family,opened:b.opened,closed:at,net:b.net,fees:b.fees,funding:b.funding,reason});}
 };
 for(let i=Math.max(80,(start-input.start)/width);i<(end-input.start)/width;i++){
  const at=input.start+i*width;
  if(peakLocked&&active.size===0){
   for(let dayEnd=Math.floor(at/86400000+1)*86400000;dayEnd<=end;dayEnd+=86400000)equityPath.push([dayEnd,cash]);
   break;
  }
  const equity=(close=false)=>cash+[...active.values()].reduce((n,b)=>n+b.plan.side*((close?data.get(b.plan.symbol)![i].close:data.get(b.plan.symbol)![i].open)-b.plan.entry)*b.remaining,0);
  for(const [s,rate,mark] of input.funding[String(at)]??[]){const b=active.get(s);if(b){const amount=-b.plan.side*rate*mark*b.remaining;cash+=amount;b.net+=amount;b.funding+=amount;funding+=amount;}}
  if(Math.floor(at/86400000)!==day){day=Math.floor(at/86400000);dayStart=equity();dailyLocked=false;}
  peak=Math.max(peak,equity());drawdown=Math.max(drawdown,1-equity()/peak);
  if(equity()<=peak*(1-policy.peakLossPct/100))peakLocked=true;
  if(equity()<=dayStart*(1-policy.dailyLossPct/100))dailyLocked=true;
  if(dailyLocked||peakLocked)for(const b of [...active.values()])settle(b,b.remaining,data.get(b.plan.symbol)![i].open,at,'ACCOUNT_LOCK');
  if(!peakLocked&&!dailyLocked)for(const setup of offers.get(i)??[]){
   if(family!=='ALL'&&setup.family!==family)continue;opportunities++;
   if(active.has(setup.symbol))continue;
   const mark=data.get(setup.symbol)![i].open,qtyStep=['DOGEUSDT','ADAUSDT','XRPUSDT'].includes(setup.symbol)?1:.001;
   const plan=planTurboBasket(setup,{accountId:'native-hourly-breadth-control',provider:'BINANCE',environment:'TESTNET',mode:'PERSONAL',equity:equity(),dayStartEquity:dayStart,peakEquity:Math.max(peak,equity()),observedAt:at,ownedExposure:true,pendingOrders:0,baskets:[...active.values()].map(b=>({symbol:b.plan.symbol,remainingRiskCash:b.remaining*(Math.max(0,b.plan.side*(data.get(b.plan.symbol)![i].open-b.stop*(1-b.plan.side*costs.slippage)))+costs.fee*b.stop),notional:b.remaining*data.get(b.plan.symbol)![i].open}))},{at,bid:mark*.9999,ask:mark*1.0001,step:qtyStep,minQty:qtyStep,maxQty:1e9,minNotional:5},at,policy,costs);
   if(!plan)continue;
   const fee=plan.entry*plan.qty*costs.fee;cash-=fee;fees+=fee;admissions++;
   active.set(plan.symbol,{plan,remaining:plan.qty,partial:0,stop:plan.stop,peak:plan.entry,net:-fee,opened:at,fees:fee,funding:0});
  }
  // Conservative simultaneous trade-price adverse bound, clipped by the
  // executable original stop. This is finer OHLC, not native mark tick data.
  let adverse=cash;
  for(const b of active.values()){
   const bar=data.get(b.plan.symbol)![i],side=b.plan.side;
   const extreme=side===1?bar.low:bar.high;
   const bounded=side*Math.max(side*extreme,side*b.stop*(1-side*costs.slippage));
   adverse+=side*(bounded-b.plan.entry)*b.remaining;
  }
  drawdown=Math.max(drawdown,1-adverse/peak);
  if(adverse<=peak*(1-policy.peakLossPct/100))peakLocked=true;
  if(adverse<=dayStart*(1-policy.dailyLossPct/100))dailyLocked=true;
  for(const b of [...active.values()]){
   const p=b.plan,bar=data.get(p.symbol)![i],side=p.side,low=side===1?bar.low:bar.high,high=side===1?bar.high:bar.low;
   if(at>=p.deadline){settle(b,b.remaining,bar.open,at,'TIME_EXIT');continue;}
   if(side*(low-b.stop)<=0){settle(b,b.remaining,side===1?Math.min(bar.open,b.stop):Math.max(bar.open,b.stop),bar.at,'STOP_FIRST');continue;}
   if(side*(high-p.tp2)>=0){if(b.partial===0){const qty=Math.min(b.remaining,p.firstQty);settle(b,qty,p.tp1,bar.at,'TP1');b.partial=qty;}if(b.remaining>1e-8)settle(b,b.remaining,p.tp2,bar.at,'FINAL_TARGET');continue;}
   if(b.partial===0&&side*(high-p.tp1)>=0){const qty=Math.min(b.remaining,p.firstQty);settle(b,qty,p.tp1,bar.at,'TP1');b.partial=qty;}
   if(!active.has(p.symbol))continue;
   b.peak=side*Math.max(side*b.peak,side*high);
   const pos:TurboPosition={plan:p,filledQty:p.qty,remainingQty:b.remaining,actualEntry:p.entry,workingStop:b.stop,partialFilledQty:b.partial,peak:b.peak,pendingCommand:false,verifiedAt:bar.at};
   const decision=manageTurboBasket(pos,bar.close,bar.at,peakLocked||dailyLocked);
   if(decision.action==='AMEND_STOP')b.stop=decision.stop!;
   else if(decision.action==='FLATTEN')settle(b,b.remaining,bar.close,bar.at,decision.reason);
  }
  const marked=equity(true);peak=Math.max(peak,marked);drawdown=Math.max(drawdown,1-marked/peak);
  if(marked<=dayStart*(1-policy.dailyLossPct/100))dailyLocked=true;if(marked<=peak*(1-policy.peakLossPct/100))peakLocked=true;
  if((at+width)%86400000===0)equityPath.push([at+width,marked]);
 }
 const lastIndex=(end-input.start)/width-1;
 for(const b of [...active.values()]){terminal++;settle(b,b.remaining,data.get(b.plan.symbol)![lastIndex].close,end,'END_MARK_TO_MARKET');}
 const gains=trades.filter(t=>t.net>0).reduce((n,t)=>n+t.net,0),loss=-trades.filter(t=>t.net<0).reduce((n,t)=>n+t.net,0),days=(end-start)/86400000;
 if(equityPath.length)equityPath[equityPath.length-1][1]=cash;
 const monthValues=new Map<string,number>();
 for(const [at,value] of equityPath)monthValues.set(new Date(at-1).toISOString().slice(0,7),value);
 let previous=25000;const months=[...monthValues].map(([month,value])=>{const return_pct=100*(value/previous-1);previous=value;return {month,return_pct};});
 const eq=equityPath.map(x=>x[1]),windows:number[]=[];
 for(let j=0;j+89<eq.length;j++)windows.push(100*(eq[j+89]/(j?eq[j-1]:25000)-1));
 windows.sort((a,b)=>a-b);
 return {period,frame,approach:family,family,cost,policy,months,monthly_arithmetic_mean_pct:months.reduce((n,x)=>n+x.return_pct,0)/Math.max(1,months.length),positive_months:months.filter(x=>x.return_pct>0).length,worst_month_pct:months.length?Math.min(...months.map(x=>x.return_pct)):null,rolling_90day_windows:windows.length,rolling_90day_doubled_count:windows.filter(x=>x>=100).length,rolling_90day_median_pct:windows.length?windows[Math.floor(windows.length/2)]:null,opportunities,entries:admissions,closed:trades.length,natural_closes:trades.length-terminal,terminal_liquidations:terminal,return_pct:(cash/25000-1)*100,geometric_30d_pct:100*(Math.pow(cash/25000,30/days)-1),drawdown_pct:100*drawdown,trades_per_calendar_day:trades.length/days,win_rate_pct:100*trades.filter(t=>t.net>0).length/Math.max(1,trades.length),net_profit_factor:loss?gains/loss:null,fees,funding,peak_locked:peakLocked,unresolved_positions:active.size,trades,daily_equity:equityPath};
}
const sourcePath='supabase/functions/_shared/crypto-personal-turbo.ts';
const metadata={schema:'crypto-rapid100-native-accounts/v1',frame,entry_identity:'NEW_TRANSFER_RESEARCH_NOT_EXISTING_SOURCE_TURBO_ENTRIES',source_planner_manager_sha256:createHash('sha256').update(readFileSync(sourcePath)).digest('hex'),catalogue_sha256:createHash('sha256').update(catalogueRaw).digest('hex'),native_input_sha256:createHash('sha256').update(raw).digest('hex'),transfer_offers_sha256:createHash('sha256').update(transferRaw).digest('hex'),mark_equity:'Native tradeOHLC proxy; funding settlement marks actual; no native5m/15m markOHLC observed',assumptions:'Frozen RAPID-TRANSFER-PROTOCOL.md. Actual source planner/manager; new transferred triggers,8bar rapid lifecycle,0.5%basket/1%open/2%daily/10%peak/3x/2baskets;6bpsfee+5/10bpsslippageeachside+2bpstotalspread; illustrativecontractfilters; realfunding; stopfirst; nextbaramendments.'};
const ids=Object.keys(transfer).sort();if(ids.length!==100)throw Error('EXPECTED_100_APPROACHES');
const rows:ReturnType<typeof replay>[]=[];
let nominated:string[]=[];
for(const period of ['development','validation'] as const){
 for(const [index,ident] of ids.entries()){
  choose(ident);
  for(const cost of ['ordinary','adverse'] as const)rows.push(replay(period,ident,cost));
  if((index+1)%10===0)console.log('RAPID_ACCOUNTS',frame,period,index+1,'/100');
 }
 const periodRows=rows.filter(x=>x.period===period);
 writeFileSync(out+`/rapid-${frame}m-${period}-accounts.json.gz`,gzipSync(JSON.stringify({...metadata,rows:periodRows})));
 if(period==='development'){
  const eligible=periodRows.filter(x=>x.cost==='adverse'&&x.natural_closes>=30);
  eligible.sort((a,b)=>Number(!b.peak_locked&&b.return_pct>0)-Number(!a.peak_locked&&a.return_pct>0)||b.geometric_30d_pct-a.geometric_30d_pct||a.drawdown_pct-b.drawdown_pct||a.approach.localeCompare(b.approach));
  const positive=eligible.filter(x=>!x.peak_locked&&x.return_pct>0);
  const selected=(positive.length?positive:eligible).slice(0,3);
  nominated=selected.map(x=>x.approach);
  const data={schema:'crypto-rapid100-frozen-nominations/v1',frame,catalogue_sha256:metadata.catalogue_sha256,selection:'2025adverse-only;>=30naturalcloses;survival/positive return thenmonthlytargetdistance,drawdown',status:positive.length?'POSITIVE_DEVELOPMENT_NOMINEES':'NO_PROFITABLE_NOMINEE_LEAST_LOSS_DIAGNOSTICS_ONLY',nominated,details:selected.map(({trades,daily_equity,...x})=>x)};
  const path=out+`/rapid-${frame}m-nominations-before-validation.json`;
  const exact=JSON.stringify(data,null,2)+'\n';
  if(existsSync(path)&&readFileSync(path,'utf8')!==exact)throw Error('FROZEN_RAPID_NOMINATION_DIFFERS');
  writeFileSync(path,exact);
  console.log('RAPID_NOMINATIONS_FROZEN',frame,createHash('sha256').update(exact).digest('hex'),data.status,nominated);
 }
}
const summaries=rows.map(({trades,daily_equity,...r})=>({...r,full_goal_reached:!r.peak_locked&&r.geometric_30d_pct>=30&&(r.rolling_90day_median_pct??0)>=100}));
writeFileSync(out+`/rapid-${frame}m-all-trials.json`,JSON.stringify({...metadata,nominated,complete_approaches:100,account_paths:rows.length,rows:summaries},null,2)+'\n');
console.log('RAPID_ALL_COMPLETE',frame,rows.length);
