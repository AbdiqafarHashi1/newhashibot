// Research only. Run from the repository root with Node.js:
// node scripts/research/mission1/forex_london_fix_screen.mjs > /tmp/forex-london-fix.json
// Hypothesis: https://www.bankofcanada.ca/2021/10/staff-working-paper-2021-48/
// Benchmark window: https://www.lseg.com/en/ftse-russell/benchmarks/wmr-fx-benchmarks
// Decision: reject this implementation; 37 matched dates/pair. At zero delay,
// GBPUSD +2.04 base / -0.26 stress bps, USDJPY -0.74 / -3.04 mean net bps.
// At 15m GBPUSD +0.27 / -2.03, USDJPY -1.12 / -3.42. No new production rule.
// Archive candle opens at the evaluated FIX timestamps had zero recorded
// spread. Use the added adverse-cost assumptions; do not infer executable
// zero spread or known queue/fill timing. Correlated same-day observations,
// no compounding, stops, funding, Prop rules, or independent holdout claim.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const protocol = {
  "version": 1,
  "symbols": [
    "GBPUSD",
    "USDJPY"
  ],
  "date_first": "2026-02-09",
  "date_last": "2026-03-31",
  "timezone": "Europe/London",
  "prior": [
    "15:00",
    "15:50"
  ],
  "entry": "16:05",
  "exit": "17:05",
  "control": {
    "prior": [
      "13:00",
      "13:50"
    ],
    "entry": "14:05",
    "exit": "15:05"
  },
  "inverse": true,
  "signal_delays_minutes": [
    0,
    5,
    15
  ],
  "pair_join": "exact same-date complete timestamp rows for both fix and placebo; require contiguous observed five-minute bars throughout the drift",
  "cost_sides_bps": {
    "base": {
      "commission": 0.35,
      "slippage": 0.5
    },
    "stress": {
      "commission": 0.5,
      "slippage": 1.5
    }
  },
  "gate": "At least 20 fully matched dates per pair; positive stressed mean in both calendar month segments and above matched clock placebo. No scaling, compounding, tuning or promotion; session-open recorded candle boundary not proof of exact timestamp fills."
};
const inputSha256 = {
  "GBPUSD-5m-2026-02": "1c52f330c424168836b07d0079a47a45c90bde3573aeed99d31f22a2fae21241",
  "GBPUSD-5m-2026-03": "676319e199102b1148109dac3d3787b60bce2340c49c3741f69d310f34ccec43",
  "USDJPY-5m-2026-02": "649e95215f254e40d20f3607a972dbfabfa30f709ff6b79f5c83d609c347c678",
  "USDJPY-5m-2026-03": "987d78f375bfe09d888f01e8804b03ae7590370fdae351890dc7c835b9bfdaec"
};
const screen = (sets,p)=>{
const fmt=new Intl.DateTimeFormat("sv-SE",{timeZone:p.timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const mins=s=>60*Number(s.slice(0,2))+Number(s.slice(3));
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const mid=(x,c)=> (x[c]+x["ask_"+c])/2;
const out={results:[],receipts:[]};
for(const symbol of p.symbols){
 const by=new Map();let invalid=0;
 for(const x of sets[symbol]){if(x.symbol!==symbol||x.source!=="EXNESS_BROKER_BID_ASK")throw Error("source identity");const tm=fmt.format(new Date(x.open_time));const day=tm.slice(0,10);if(day<p.date_first||day>p.date_last)continue;
 if(!["open","close"].every(k=>Number.isFinite(x[k])&&Number.isFinite(x["ask_"+k])&&x[k]>0&&x["ask_"+k]>=x[k])){invalid++;continue;}
 const a=by.get(day)||new Map();by.set(day,a);const m=mins(tm.slice(11,16));if(a.has(m))throw Error("duplicate");a.set(m,x);}
 const scopes=[{name:"fix",prior:p.prior,entry:p.entry,exit:p.exit},{name:"placebo",...p.control}];
 let skipped=0;const records=[];
 for(const [d,a] of by){const dow=new Date(d+"T00:00:00Z").getUTCDay();if(dow===0||dow===6)continue;
 const complete=scopes.every(w=>{for(let t=mins(w.prior[0]);t<=mins(w.prior[1]);t+=5)if(!a.has(t))return false;return a.has(mins(w.exit))&&p.signal_delays_minutes.every(l=>a.has(mins(w.entry)+l));});
 if(!complete){skipped++;continue;}
 const dirs=scopes.map(w=>-Math.sign(mid(a.get(mins(w.prior[1])),"close")-mid(a.get(mins(w.prior[0])),"open")));
 if(dirs.some(v=>!v)){skipped++;continue}
 for(const [i,w] of scopes.entries())for(const delay of p.signal_delays_minutes)for(const sign of [1,-1]){
 const direction=dirs[i]*sign,x=a.get(mins(w.entry)+delay),y=a.get(mins(w.exit)),entry=direction>0?x.ask_open:x.open,exit=direction>0?y.open:y.ask_open;
 const quote=direction*(exit-entry)/mid(x,"open")*1e4;
 const base=quote-2*(p.cost_sides_bps.base.commission+p.cost_sides_bps.base.slippage),stress=quote-2*(p.cost_sides_bps.stress.commission+p.cost_sides_bps.stress.slippage);
 records.push({symbol,date:d,setup:w.name,delay,direction,sign,entryAt:x.open_time,exitAt:y.open_time,quote,base,stress});}
 }
 out.receipts.push(...records);
 const summaries=[];for(const w of scopes)for(const delay of p.signal_delays_minutes)for(const sign of [1,-1]){
 const xs=records.filter(x=>x.setup===w.name&&x.delay===delay&&x.sign===sign);const byMonth={};for(const m of ["2026-02","2026-03"]){let a=xs.filter(x=>x.date.startsWith(m));byMonth[m]={n:a.length,stress:mean(a.map(x=>x.stress))};}
 const sums=xs.reduce((z,x)=>[z[0]+Math.max(x.base,0),z[1]-Math.min(x.base,0)],[0,0]);
 summaries.push({setup:w.name,delay,sign,n:xs.length,quote:mean(xs.map(x=>x.quote)),base:mean(xs.map(x=>x.base)),stress:mean(xs.map(x=>x.stress)),basePF:sums[1]?sums[0]/sums[1]:null,baseWin:xs.length?xs.filter(x=>x.base>0).length/xs.length:null,byMonth});}
 const a=summaries.find(x=>x.setup==="fix"&&x.delay===0&&x.sign===1),b=summaries.find(x=>x.setup==="placebo"&&x.delay===0&&x.sign===1);
 out.results.push({symbol,invalidBars:invalid,skipped,gatePassed:a.n>=20&&a.stress>b.stress&&Object.values(a.byMonth).every(x=>x.n>0&&x.stress>0),summaries});
}
return out;
};
const sets = Object.fromEntries(protocol.symbols.map(symbol => [symbol,
  ["02", "03"].flatMap(month => {
    const name = symbol + "-5m-2026-" + month;
    const compressed = readFileSync("docs/research/mission1-forex-20261203/data/" + name + ".json.gz");
    assert.equal(createHash("sha256").update(compressed).digest("hex"), inputSha256[name]);
    return JSON.parse(gunzipSync(compressed));
  })]));
const output = screen(sets, protocol);
assert.equal(output.receipts.length, 888);
for (const result of output.results) {
  assert.equal(result.gatePassed, false);
  assert(result.summaries.every(row => row.n === 37));
}
const primary = output.results.map(r => r.summaries.find(s => s.setup === "fix" && s.delay === 0 && s.sign === 1));
assert.deepEqual(primary.map(x => x.stress.toFixed(6)), ["-0.260713", "-3.041747"]);
console.log(JSON.stringify({protocol,inputSha256,...output},null,2));
