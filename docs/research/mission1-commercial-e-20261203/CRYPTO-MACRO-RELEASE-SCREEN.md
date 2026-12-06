# Crypto scheduled-release persistence: retained-price screen

**Decision: do not advance the tested rule.** This is low-cost historical triage, not exchange execution or a full account simulation. Seven distinct events had eligible earlier matched controls across a 92-day source scope. BTC and ETH are paired on the same dates, not 14 independent events. Two dates had no eligible earlier comparator. Scheduled macro releases cannot by themselves supply daily subscriber cadence.

Protocol fixed before observing outcomes. Data inputs are the hash-pinned BTCUSDT and ETHUSDT native 15-minute Binance USD-M archive under mission1-qualification-b-20261202/data for May–July 2025. Entry open and exit open are trade-price reference observations, not bid/ask, ordered fills or an exchange demo. The 0-minute delay is relative to the signal at t+15, not the release. A 5-minute delay is not measurable in these inputs. Base/stress subtract 16/30 bps round trip. No holdout was accessed.

Primary hypotheses: [New York Fed](https://www.newyorkfed.org/research/staff_reports/sr1052.html), [later NBER-hosted work](https://users.nber.org/~confer/conf_papers/2387/f238700/f238700.pdf). Release timestamps: [May BLS](https://www.bls.gov/schedule/2025/05_sched.htm), [June BLS](https://www.bls.gov/schedule/2025/06_sched.htm), [July BLS](https://www.bls.gov/schedule/2025/07_sched.htm), [May Fed](https://www.federalreserve.gov/newsevents/pressreleases/monetary20250507a.htm), [June Fed](https://www.federalreserve.gov/newsevents/pressreleases/monetary20250618a.htm), [July Fed](https://www.federalreserve.gov/newsevents/pressreleases/monetary20250730a.htm).

| Instrument | Extra subscriber delay | Net base bps | Net stress bps |
|---|---:|---:|---:|
| BTCUSDT | 0m | −13.79 | −27.79 |
| BTCUSDT | 15m | −0.16 | −14.16 |
| ETHUSDT | 0m | −15.05 | −29.05 |
| ETHUSDT | 15m | +18.46 | +4.46 |

The isolated positive ETH 15-minute cell is exploratory, based on seven events, and is not a reason to pick this delay retrospectively. Do not retune or acquire further data for this exact rule on these results.

Protocol:
```json
{
  "dates": [
    [
      "05-02",
      "12:30",
      "jobs"
    ],
    [
      "05-07",
      "18:00",
      "FOMC"
    ],
    [
      "05-13",
      "12:30",
      "CPI"
    ],
    [
      "06-06",
      "12:30",
      "jobs"
    ],
    [
      "06-11",
      "12:30",
      "CPI"
    ],
    [
      "06-18",
      "18:00",
      "FOMC"
    ],
    [
      "07-03",
      "12:30",
      "jobs"
    ],
    [
      "07-15",
      "12:30",
      "CPI"
    ],
    [
      "07-30",
      "18:00",
      "FOMC"
    ]
  ],
  "cost": [
    16,
    30
  ],
  "minimum_calendar_events": 12,
  "comparison": "Nearest earlier same weekday in 1–4 weeks by BTC pre-release 4h 15m return RMS, excluding all listed focal dates, same UTC clock during EDT. Match once for both assets. This is not a full macro-free placebo calendar. Exclude event if no prior window exists. Use signed first completed 15m return, compare next-bucket open and one additional bar of delay, both exit t+60 open. Date not asset is independent unit. Gate positive mean stressed on both assets; no quotes or actual fills inferred."
}
```

Reproducible transformation: parse the two archived gzip JSON arrays into an object keyed by contract, pass it and the protocol into the evaluation function, and compare to the receipts below.
```js
const evaluate = (sets,p)=>{
const q=900000, d0=86400000,ts=(day,t)=>Date.parse("2025-"+day+"T"+t+":00Z"), date=t=>new Date(t).toISOString().slice(5,10);
const B=Object.fromEntries(Object.entries(sets).map(([s,a])=>[s,new Map(a.map(r=>[r[0],r]))]));
const eventDays=new Set(p.dates.map(r=>r[0]));const midOpen=(m,t)=>Number(m.get(t)?.[1]);
const vol=t=>{let sum=0;for(let i=16;i>=1;i--){const r=B.BTCUSDT.get(t-i*q);if(!r)return NaN;sum+=Math.log(+r[4]/+r[1])**2;}return Math.sqrt(sum/16)};
const ret=(map,t,delay,dirOverride)=>{const bar=map.get(t);if(!bar||bar[6]!==t+q-1)return null;const direction=dirOverride??Math.sign(+bar[4]-+bar[1]);const start=midOpen(map,t+delay*q),end=midOpen(map,t+4*q);if(!direction||!(start>0&&end>0))return null;return direction*(end/start-1)*10000};
const receipts=[], excluded=[];
for(const [d,h,type] of p.dates){const t=ts(d,h), v=vol(t);const cs=[1,2,3,4].map(w=>t-w*7*d0).filter(c=>!eventDays.has(date(c))&& Number.isFinite(vol(c))).sort((a,b)=>Math.abs(vol(a)-v)-Math.abs(vol(b)-v)||b-a);
if(!cs.length||!Number.isFinite(v)){excluded.push(d);continue;}const c=cs[0];
const rows=[];for(const [symbol,map] of Object.entries(B))for(const delay of [1,2]){const event=ret(map,t,delay),control=ret(map,c,delay);if(event===null||control===null)continue;
 rows.push({symbol,delay,date:d,type,controlDate:date(c),event,control,reverse:-event});}
if(rows.length!==4){excluded.push(d);continue;}receipts.push(...rows);}
const count=receipts.length/4;
const summarize=(s,d)=>{const rows=receipts.filter(x=>x.symbol===s&&x.delay===d);const mean=k=>rows.reduce((a,r)=>a+r[k],0)/rows.length;return {symbol:s,extraDelayMin:(d-1)*15,n:rows.length,gross:mean("event"),base:mean("event")-p.cost[0],stress:mean("event")-p.cost[1],placeboStress:mean("control")-p.cost[1],inverseStress:mean("reverse")-p.cost[1]};};
const summary=Object.keys(B).flatMap(s=>[summarize(s,1),summarize(s,2)]);return {count,excluded,summary,receipts,gatePassed:count>=p.minimum_calendar_events&&summary.filter(x=>x.extraDelayMin===0).every(x=>x.stress>0&&x.stress>x.placeboStress)};
};
```

```json
{
  "count": 7,
  "excluded": [
    "05-02",
    "05-07"
  ],
  "summary": [
    {
      "symbol": "BTCUSDT",
      "extraDelayMin": 0,
      "n": 7,
      "gross": 2.205609730292967,
      "base": -13.794390269707034,
      "stress": -27.794390269707034,
      "placeboStress": -44.24460207306957,
      "inverseStress": -32.20560973029297
    },
    {
      "symbol": "BTCUSDT",
      "extraDelayMin": 15,
      "n": 7,
      "gross": 15.844009724194084,
      "base": -0.15599027580591596,
      "stress": -14.155990275805916,
      "placeboStress": -33.928507501176824,
      "inverseStress": -45.84400972419408
    },
    {
      "symbol": "ETHUSDT",
      "extraDelayMin": 0,
      "n": 7,
      "gross": 0.9534803567950202,
      "base": -15.046519643204979,
      "stress": -29.04651964320498,
      "placeboStress": -55.98359842013573,
      "inverseStress": -30.95348035679502
    },
    {
      "symbol": "ETHUSDT",
      "extraDelayMin": 15,
      "n": 7,
      "gross": 34.45729078767152,
      "base": 18.457290787671518,
      "stress": 4.457290787671518,
      "placeboStress": -38.15634743276236,
      "inverseStress": -64.45729078767152
    }
  ],
  "receipts": [
    {
      "symbol": "BTCUSDT",
      "delay": 1,
      "date": "05-13",
      "type": "CPI",
      "controlDate": "05-06",
      "event": 5.072754486399322,
      "control": -26.384943446391418,
      "reverse": -5.072754486399322
    },
    {
      "symbol": "BTCUSDT",
      "delay": 2,
      "date": "05-13",
      "type": "CPI",
      "controlDate": "05-06",
      "event": 10.343836057917777,
      "control": -20.330549819432832,
      "reverse": -10.343836057917777
    },
    {
      "symbol": "ETHUSDT",
      "delay": 1,
      "date": "05-13",
      "type": "CPI",
      "controlDate": "05-06",
      "event": 34.009579496405706,
      "control": -85.77498999667532,
      "reverse": -34.009579496405706
    },
    {
      "symbol": "ETHUSDT",
      "delay": 2,
      "date": "05-13",
      "type": "CPI",
      "controlDate": "05-06",
      "event": 77.58695841687756,
      "control": -85.32798295694644,
      "reverse": -77.58695841687756
    },
    {
      "symbol": "BTCUSDT",
      "delay": 1,
      "date": "06-06",
      "type": "jobs",
      "controlDate": "05-16",
      "event": -20.694565578136537,
      "control": 9.695368433657592,
      "reverse": 20.694565578136537
    },
    {
      "symbol": "BTCUSDT",
      "delay": 2,
      "date": "06-06",
      "type": "jobs",
      "controlDate": "05-16",
      "event": -15.669839849414835,
      "control": 0,
      "reverse": 15.669839849414835
    },
    {
      "symbol": "ETHUSDT",
      "delay": 1,
      "date": "06-06",
      "type": "jobs",
      "controlDate": "05-16",
      "event": -36.16022132967744,
      "control": -5.077508943338582,
      "reverse": 36.16022132967744
    },
    {
      "symbol": "ETHUSDT",
      "delay": 2,
      "date": "06-06",
      "type": "jobs",
      "controlDate": "05-16",
      "event": -28.574892894672743,
      "control": 3.73448935670595,
      "reverse": 28.574892894672743
    },
    {
      "symbol": "BTCUSDT",
      "delay": 1,
      "date": "06-11",
      "type": "CPI",
      "controlDate": "05-28",
      "event": -1.730906056440773,
      "control": -27.318618413868514,
      "reverse": 1.730906056440773
    },
    {
      "symbol": "BTCUSDT",
      "delay": 2,
      "date": "06-11",
      "type": "CPI",
      "controlDate": "05-28",
      "event": 7.896884560496531,
      "control": -14.462525153216,
      "reverse": -7.896884560496531
    },
    {
      "symbol": "ETHUSDT",
      "delay": 1,
      "date": "06-11",
      "type": "CPI",
      "controlDate": "05-28",
      "event": 9.739728851636542,
      "control": 0,
      "reverse": -9.739728851636542
    },
    {
      "symbol": "ETHUSDT",
      "delay": 2,
      "date": "06-11",
      "type": "CPI",
      "controlDate": "05-28",
      "event": 41.50738860044356,
      "control": 25.05316296182558,
      "reverse": -41.50738860044356
    },
    {
      "symbol": "BTCUSDT",
      "delay": 1,
      "date": "06-18",
      "type": "FOMC",
      "controlDate": "05-28",
      "event": 68.99454947853711,
      "control": -32.12369944020077,
      "reverse": -68.99454947853711
    },
    {
      "symbol": "BTCUSDT",
      "delay": 2,
      "date": "06-18",
      "type": "FOMC",
      "controlDate": "05-28",
      "event": 58.832563809669836,
      "control": -3.17330921246195,
      "reverse": -58.832563809669836
    },
    {
      "symbol": "ETHUSDT",
      "delay": 1,
      "date": "06-18",
      "type": "FOMC",
      "controlDate": "05-28",
      "event": 67.68203094265179,
      "control": -69.55538809344408,
      "reverse": -67.68203094265179
    },
    {
      "symbol": "ETHUSDT",
      "delay": 2,
      "date": "06-18",
      "type": "FOMC",
      "controlDate": "05-28",
      "event": 78.27663089681303,
      "control": -33.16555169401436,
      "reverse": -78.27663089681303
    },
    {
      "symbol": "BTCUSDT",
      "delay": 1,
      "date": "07-03",
      "type": "jobs",
      "controlDate": "06-26",
      "event": -32.46750265589071,
      "control": -17.249417249417533,
      "reverse": 32.46750265589071
    },
    {
      "symbol": "BTCUSDT",
      "delay": 2,
      "date": "07-03",
      "type": "jobs",
      "controlDate": "06-26",
      "event": -13.059017595307143,
      "control": 0.4763688365105878,
      "reverse": 13.059017595307143
    },
    {
      "symbol": "ETHUSDT",
      "delay": 1,
      "date": "07-03",
      "type": "jobs",
      "controlDate": "06-26",
      "event": -46.46868987773889,
      "control": -36.52438227219279,
      "reverse": 46.46868987773889
    },
    {
      "symbol": "ETHUSDT",
      "delay": 2,
      "date": "07-03",
      "type": "jobs",
      "controlDate": "06-26",
      "event": -8.539907645341849,
      "control": -0.16401643444852176,
      "reverse": 8.539907645341849
    },
    {
      "symbol": "BTCUSDT",
      "delay": 1,
      "date": "07-15",
      "type": "CPI",
      "controlDate": "06-17",
      "event": -100.53361005181615,
      "control": -12.326152064796592,
      "reverse": 100.53361005181615
    },
    {
      "symbol": "BTCUSDT",
      "delay": 2,
      "date": "07-15",
      "type": "CPI",
      "controlDate": "06-17",
      "event": -41.521251269274195,
      "control": 10.894609586118431,
      "reverse": 41.521251269274195
    },
    {
      "symbol": "ETHUSDT",
      "delay": 1,
      "date": "07-15",
      "type": "CPI",
      "controlDate": "06-17",
      "event": -184.08598970167222,
      "control": 0.7825338445877073,
      "reverse": 184.08598970167222
    },
    {
      "symbol": "ETHUSDT",
      "delay": 2,
      "date": "07-15",
      "type": "CPI",
      "controlDate": "06-17",
      "event": -102.05374408215118,
      "control": 36.12376315376142,
      "reverse": 102.05374408215118
    },
    {
      "symbol": "BTCUSDT",
      "delay": 1,
      "date": "07-30",
      "type": "FOMC",
      "controlDate": "07-09",
      "event": 96.79854848939851,
      "control": 5.99524766953019,
      "reverse": -96.79854848939851
    },
    {
      "symbol": "BTCUSDT",
      "delay": 2,
      "date": "07-30",
      "type": "FOMC",
      "controlDate": "07-09",
      "event": 104.08489235527063,
      "control": -0.9041467457560071,
      "reverse": -104.08489235527063
    },
    {
      "symbol": "ETHUSDT",
      "delay": 1,
      "date": "07-30",
      "type": "FOMC",
      "controlDate": "07-09",
      "event": 161.95792411595966,
      "control": 14.264546520112997,
      "reverse": -161.95792411595966
    },
    {
      "symbol": "ETHUSDT",
      "delay": 2,
      "date": "07-30",
      "type": "FOMC",
      "controlDate": "07-09",
      "event": 182.99860222173226,
      "control": -3.3482964162201423,
      "reverse": -182.99860222173226
    }
  ],
  "gatePassed": false
}
```
