/** Frozen selection of complementary strategies from September/October,
 * November transfer. Existing research receipts only; no broker or release authority.
 * Portfolio event clock settles positions before new entries, never uses future P&L
 * to size a position. Intratrade MAE is charged conservatively as simultaneous.
 */
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
type Trade={id:string;symbol:string;start:number;end:number;netR:number;maeR:number;costR:number};
type Row={id:string;month:string;costScale:number;ledger:Trade[];trades:number;netR:number;profitFactor:number|null;symbol?:string};
const [dir,out]=process.argv.slice(2);if(!dir||!out)throw Error('USAGE');
function files(dir:string):string[]{return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(dir,e.name)):e.name.endsWith('.json')?[join(dir,e.name)]:[])}
const data=files(dir).map(f=>JSON.parse(readFileSync(f,'utf8'))).filter(x=>typeof x.symbol==='string'&&Array.isArray(x.results));
const gold='forex.custom-replacement-gold-rsi-h1-v1';
const rows:Row[]=data.flatMap(x=>x.results.map((r:Row)=>({...r,symbol:x.symbol})));
const base=rows.filter(r=>r.id===gold),alternatives=rows.filter(r=>r.id.startsWith('research.phase3-'));
if(base.length!==12||alternatives.length!==384||new Set(alternatives.map(r=>r.symbol)).size!==4)throw Error('EXPECTED_IMMUTABLE_REFERENCE_RECEIPTS');
for(const r of [...base,...alternatives])if(r.ledger.length!==r.trades||r.ledger.some(t=>t.id!==r.id||t.symbol!==r.symbol||!Number.isFinite(t.netR)||!Number.isFinite(t.maeR)||t.maeR<0||t.end<=t.start))throw Error('BAD_LEDGER');
const train=['2026-09','2026-10'],transfer='2026-11';
function freeOfBase(t:Trade,occupied:Trade[]){return !occupied.some(b=>b.symbol===t.symbol&&b.start<=t.start&&b.end>t.start);}
function stats(ts:Trade[]){const net=ts.reduce((n,t)=>n+t.netR,0),g=ts.reduce((n,t)=>n+Math.max(0,t.netR),0),l=ts.reduce((n,t)=>n+Math.max(0,-t.netR),0);return{n:ts.length,net,pf:l?g/l:null};}
const ranked=[];
for(const key of [...new Set(alternatives.map(r=>r.symbol+':'+r.id))]){
 const [symbol,id]=key.split(':'),rr=alternatives.filter(r=>r.symbol===symbol&&r.id===id);
 const evidence=train.flatMap(month=>[1,2].map(cost=>{const r=rr.find(r=>r.month===month&&r.costScale===cost)!;const occupied=base.filter(b=>b.month===month&&b.costScale===cost).flatMap(b=>b.ledger);return {month,cost,...stats(r.ledger.filter(t=>freeOfBase(t,occupied)))};}));
 const stress=evidence.filter(e=>e.cost===2),sum=stress.reduce((n,e)=>n+e.net,0),worst=Math.min(...stress.map(e=>e.net));
 // Require actual stressed sample and positive development expectancy, allow one modest negative month.
 if(stress.some(e=>e.n<8)||sum<=0||worst< -2||evidence.filter(e=>e.cost===1).reduce((n,e)=>n+e.net,0)<=0)continue;
 ranked.push({symbol,id,evidence,score:sum+worst});
}
ranked.sort((a,b)=>b.score-a.score||a.symbol.localeCompare(b.symbol)||a.id.localeCompare(b.id));
const selected=ranked.filter((r,i)=>ranked.findIndex(x=>x.symbol===r.symbol)===i).slice(0,3);
console.log('FROZEN_COMPLEMENTS',JSON.stringify(selected));
const keyset=new Set(selected.map(x=>x.symbol+':'+x.id));
type Profile={name:string;risk:number;daily:number;total:number;cap:number;target?:number;zone:string};
const profiles:Profile[]=[
 {name:'PERSONAL_STANDARD',risk:.5,daily:2,total:10,cap:1.5,zone:'UTC'},
 {name:'PERSONAL_AGGRESSIVE',risk:1,daily:4,total:20,cap:2,zone:'UTC'},
 {name:'PERSONAL_GROWTH_1_5',risk:1.5,daily:4,total:20,cap:3,zone:'UTC'},
 {name:'PERSONAL_GROWTH_2',risk:2,daily:4,total:20,cap:3,zone:'UTC'},
 {name:'EVALUATION',risk:.75,daily:2,total:8,cap:1.5,zone:'Europe/Prague'},
 {name:'FUNDED',risk:.5,daily:2,total:8,cap:1,target:5,zone:'Europe/Prague'},
 {name:'INSTANT_REFERENCE',risk:.35,daily:1,total:5,cap:.7,target:3,zone:'Europe/Prague'}
];
function simulate(profile:Profile,ledger:Trade[],slots:number){
 const initial=10000;let balance=initial,peak=initial,drawdown=0,day='',dayOpen=initial,blocked=0,closed=0,wins=0,gains=0,losses=0,lock=false,stopped=false,breach=false,stressFloorCross=false;
 const clock=new Intl.DateTimeFormat('en-CA',{timeZone:profile.zone,year:'numeric',month:'2-digit',day:'2-digit'}),key=(t:number)=>clock.format(t);
 type Pos={t:Trade;risk:number};const open:Pos[]=[];
 function mark(){const adverse=balance-open.reduce((n,p)=>n+p.risk*p.t.maeR,0);drawdown=Math.max(drawdown,100*(peak-adverse)/peak);if(adverse<=Math.max(peak*(1-profile.total/100),dayOpen-initial*profile.daily/100))stressFloorCross=true;}
 function settle(until:number){open.sort((a,b)=>a.t.end-b.t.end);while(open.length&&open[0].t.end<=until){const p=open.shift()!,pnl=p.risk*p.t.netR;balance+=pnl;peak=Math.max(peak,balance);closed++;if(balance<=peak*(1-profile.total/100))breach=true;if(balance<=dayOpen-initial*profile.daily/100)lock=true;if(pnl>0){wins++;gains+=pnl;}else losses-=pnl;mark();if(profile.target!==undefined&&balance>=initial*(1+profile.target/100))stopped=true;}}
 for(const t of [...ledger].sort((a,b)=>a.start-b.start||Number(b.id===gold)-Number(a.id===gold)||a.symbol.localeCompare(b.symbol)||a.id.localeCompare(b.id))){
  settle(t.start);const d=key(t.start);
  if(d!==day){day=d;dayOpen=balance;lock=false;}
  if(breach||stopped)break;
  // Fixed six-hour admission horizon is known at entry; no use of eventual exit day to select.
  if(key(t.start+6*3600000-1)!==d||open.length>=slots||open.some(p=>p.t.symbol===t.symbol)){blocked++;continue;}
  const committed=open.reduce((n,p)=>n+p.risk,0),available=balance-Math.max(peak*(1-profile.total/100),dayOpen-initial*profile.daily/100)-initial*.005-committed;
  const risk=Math.min(balance*profile.risk/100,balance*profile.cap/100-committed,available);
  if(lock||risk<5){blocked++;continue;}
  open.push({t,risk});mark();
  if(balance<=dayOpen-initial*profile.daily/100)lock=true;
 }
 settle(Infinity);return {trades:closed,netReturnPct:100*(balance/initial-1),maxDrawdownPct:drawdown,winRate:closed?100*wins/closed:null,pf:losses?gains/losses:null,blocked,modeledBreach:breach,stressFloorCross,objectiveReached:stopped};
}
const results=[];
for(const month of [...train,transfer])for(const costScale of [1,2])for(const roster of ['GOLD_ONLY','GOLD_PLUS_COMPLEMENTS'])for(const slots of [1,2])for(const profile of profiles){
 const eligible=[...base,...(roster==='GOLD_PLUS_COMPLEMENTS'?alternatives.filter(r=>keyset.has(r.symbol+':'+r.id)):[])].filter(r=>r.month===month&&r.costScale===costScale).flatMap(r=>r.ledger);
 const x={month,costScale,roster,slots,profile:profile.name,...simulate(profile,eligible,slots)};results.push(x);console.log(JSON.stringify(x));
}
writeFileSync(out,JSON.stringify({selected,results,limitations:['September/October frozen selection; November transfer only, previously accessible data','Research ledger excludes some unresolved gap/period edge cases','No actual margin, lots, news, swaps, provider permissions or firm-specific instant trailing history','Simultaneous MAE is a conservative diagnostic only; it never gates an entry using future information','Instant is a risk reference only; no provider compliance or payout claims','Research only, not a runtime strategy release']},null,2));
