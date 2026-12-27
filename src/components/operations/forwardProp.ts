import {operatingChoice} from '../../../supabase/functions/_shared/operating-choice';
type Event={at:string;seen:string;kind:string;price:number|null};
export type ForwardRow={id:string;sent:string;symbol:string;method:string;track:string;side:string;
 entry:number;stop:number;target:number;fraction:number;observed:string;missing:string|null;closed:string|null;events:Event[]};
const clock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'});
const day=(at:number)=>clock.format(new Date(at));
const seed=25000;
const methods=['BREAKOUT_RETEST','TREND_PULLBACK','FX_SESSION_RETEST','GOLD_SESSION_RETEST','GOLD_4H_RECLAIM'];
const contracts=['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'];
const positive=(x:number|null):x is number=>x!==null&&Number.isFinite(x)&&x>0;
const round=(x:number)=>Math.round(x*100)/100;
const charge=(r:ForwardRow)=>r.entry*.0016;
const distance=(r:ForwardRow)=>Math.abs(r.entry-r.stop)+charge(r);
function quality(r:ForwardRow){
 if(!methods.includes(r.method)||!contracts.includes(r.symbol)||!['INTRADAY','SWING'].includes(r.track)||
   !['buy','sell'].includes(r.side)||![r.entry,r.stop,r.target,r.fraction].every(positive)||r.fraction>1)return -Infinity;
 const sign=r.side==='buy'?1:-1;
 if(sign*(r.entry-r.stop)<=0||sign*(r.target-r.entry)<=0)return -Infinity;
 const reward=(Math.abs(r.entry-r.target)-charge(r))/distance(r);
 return reward<1.25?-Infinity:operatingChoice('PROP',r.track,reward,charge(r)/distance(r),0);
}
// Fold only forward, published receipts since installation. A late outcome
// cannot reserve capital, unlock a trade or change yesterday's admission.
export function forwardProp(rows:ForwardRow[],start:string,now:string){
 const since=Date.parse(start),asOf=Date.parse(now);
 if(!Array.isArray(rows)||rows.length>2000||!Number.isFinite(since)||!Number.isFinite(asOf)||since>asOf)throw Error('Feed incomplete');
 type Point={at:number;row:ForwardRow;event?:Event};
 const timeline:Point[]=[],ids=new Set<string>();
 for(const r of rows){
  const sent=Date.parse(r.sent),seen=Date.parse(r.observed);
  if(!Number.isFinite(sent)||!r.id||ids.has(r.id)||!Array.isArray(r.events)||sent>asOf)throw Error('Receipt unavailable');
  ids.add(r.id);
  if(sent<since||!Number.isFinite(seen)||seen<since||seen>sent||sent-seen>90000)continue;
  timeline.push({at:sent,row:r});
  for(const e of r.events){
   const at=Date.parse(e.seen),occurred=Date.parse(e.at);
   if(!Number.isFinite(at)||!Number.isFinite(occurred)||occurred>at||at>asOf||occurred<sent)throw Error('Event order unverified');
   timeline.push({at,row:r,event:e});
  }
 }
 timeline.sort((a,b)=>a.at-b.at||Number(!!a.event)-Number(!!b.event)||(!a.event&&!b.event?quality(b.row)-quality(a.row):0));
 let phase=1,balance=seed,dailyStart=seed,date='',wins=0,closed=0,quick=0,profit=0,losses=0;
 let status='Waiting for eligible FX or gold',phase1:number|null=null,waitUntil='',worst=0;
 let position:{row:ForwardRow;size:number;remaining:number;net:number}|null=null;
 const days=new Set<string>();
 for(const {row:r,at,event:e} of timeline){
  const today=day(at);
  if(waitUntil){
   if(today<=waitUntil)continue;
   phase1=balance;phase=2;balance=seed;waitUntil='';days.clear();date='';quick=profit=closed=wins=worst=0;
   status='Phase 2 estimate';
  }
  if(today!==date){date=today;dailyStart=balance;losses=0}
  if(!e){
   if(position||losses>=2||!Number.isFinite(quality(r)))continue;
   const risk=Math.min(seed,balance)*.0025;
   if(balance-risk<=Math.max(seed*.9,dailyStart-seed*.05))continue;
   position={row:r,size:risk/distance(r),remaining:1,net:0};days.add(today);status='Open at signal reference';
   continue;
  }
  if(position?.row.id!==r.id)continue;
  if(e.kind==='DATA_GAP'||!positive(e.price)){status='Paused · missing evidence';break}
  if(!['TP1','TP2','SL','TIMEOUT','BREAK_EVEN'].includes(e.kind))throw Error('Exit unavailable');
  if(e.kind==='TP1'&&position.remaining!==1)throw Error('Duplicate partial');
  const part=e.kind==='TP1'?r.fraction:position.remaining;
  const delta=round(position.size*part*((r.side==='buy'?1:-1)*(e.price-r.entry)-charge(r)));
  position.net=round(position.net+delta);balance=round(balance+delta);position.remaining-=part;
  worst=Math.max(worst,dailyStart-balance);
  if(delta>0){profit+=delta;if(Date.parse(e.at)-Date.parse(r.sent)<=30000)quick+=delta}
  if(balance<=seed*.9||balance<=dailyStart-seed*.05){status='Stopped · loss boundary';break}
  if(profit>0&&quick/profit>=.3){status='Paused · Quick Strike review';break}
  if(position.remaining>1e-8){status='Runner open';continue}
  closed++;if(position.net>0)wins++;else if(position.net<0)losses++;
  position=null;status=losses>=2?'Two losses · paused for server day':'Waiting for next eligible entry';
  if(balance>=seed*(phase===1?1.08:1.05)&&days.size>=5){
   if(phase===2){status='Both targets modeled · verification required';break}
   waitUntil=today;status='Phase 1 target modeled · awaiting next day';
  }
 }
 if(position&&(position.row.missing||position.row.closed)&&!status.startsWith('Paused')&&!status.startsWith('Stopped'))status='Unresolved exit · review required';
 if(status.startsWith('Two losses')&&date!==day(asOf))status='Waiting for next eligible entry';
 return {phase,balance,phase1,days:days.size,closed,wins,open:position?.row.symbol??null,status,
   quick:profit?round(100*quick/profit):0,target:phase===1?27000:26250,worst:round(worst),
   dailyFloor:round((date===day(asOf)?dailyStart:balance)-1250),totalFloor:22500};
}
