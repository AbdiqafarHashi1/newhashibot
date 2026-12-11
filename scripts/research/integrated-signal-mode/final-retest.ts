/** Two frozen rounds. The validation command consumes the prior selection file. */
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { advance, initialState } from '../../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { trendRetestRule, type RetestArm } from '../../../supabase/functions/_shared/vip-engine/trend-retest.ts';
import { WIDTH, type Market } from '../../../supabase/functions/_shared/vip-engine/types.ts';
import { assets, out, roll, settle, sha, sources, type Asset, type Plan } from './replay-inputs.ts';

type Stage = 'screen' | 'calibrate' | 'validate';
const stages: Stage[] = ['screen', 'calibrate', 'validate'];
const mode = process.argv[2] as Stage;
if (!stages.includes(mode)) throw Error('Choose screen, calibrate or validate');
const load = (name: string) => JSON.parse(readFileSync(out + name, 'utf8'));
const save = (name: string, data: unknown) => writeFileSync(out + name, JSON.stringify(data, null, 2) + '\n');
const spans = { crypto: ['2025-05-01', '2025-06-01', '2025-07-01', '2025-08-01'],
  forex: ['2026-02-01', '2026-02-19', '2026-03-01', '2026-04-01'] };
const sourceHashes = { ...sources, ...Object.fromEntries(load('perp-arrival-sources.json').map((v:any) => [v.name, v.rows_sha256])) };
const version = sha(readFileSync('supabase/functions/_shared/vip-engine/trend-retest.ts'));
const btc = assets.find(a => a.symbol === 'BTCUSDT')!;
const frames = new Map(assets.map(a => [a.symbol, {
  '15m': [...a.quarters.values()], '1h': [...roll(a.small, WIDTH['1h']).values()], '4h': [...roll(a.small, WIDTH['4h']).values()],
}]));
function dates(first: number, end: number, crypto: boolean) {
  const list: string[] = [];
  for (let d = first; d < end; d += WIDTH['1d']) if (crypto || ![0,6].includes(new Date(d).getUTCDay()))
    list.push(new Date(d).toISOString().slice(0,10));
  return list;
}

function run(scope: Asset | Asset[], swing: boolean, arm: RetestArm, stage: Stage) {
  const traded = Array.isArray(scope) ? scope : [scope];
  const crypto = traded[0].symbol.endsWith('USDT'), channel = crypto ? 'vip_crypto' : 'vip_forex_gold';
  const range = spans[crypto ? 'crypto' : 'forex'], i = stages.indexOf(stage);
  const first = Date.parse(range[i]), end = Date.parse(range[i+1]), days = dates(first, end, crypto);
  const rule = trendRetestRule(channel,swing,arm), inputs = crypto ? [...new Set([...traded,btc])] : traded;
  const symbols = new Set(traded.map(a=>a.symbol));
  const clock = [...new Set(traded.flatMap(a=>[...a.quarters.keys()]))].sort((a,b)=>a-b);
  const feeds = inputs.map(a => ({asset:a, data:frames.get(a.symbol)!, cursor:{'15m':0,'1h':0,'4h':0}}));
  let state = initialState(), watches = 0;
  const plans: Plan[] = [];
  for (const at of clock) {
    if (at < first || at >= end) continue;
    const markets: Market[] = feeds.map(f => {
      const bars: Market['bars'] = {};
      for (const tf of ['15m','1h','4h'] as const) {
        const data = f.data[tf];
        while (f.cursor[tf] < data.length && data[f.cursor[tf]].at <= at) f.cursor[tf]++;
        bars[tf] = data.slice(Math.max(0, f.cursor[tf]-65), f.cursor[tf]);
      }
      return {symbol:f.asset.symbol,bars};
    });
    const next = advance(state,{at,markets,selectedStrategies:[rule],strategyEligible:(_,s)=>symbols.has(s),
      signalModeEntries:true,publication:true,forexRelease:()=>true,calendar:{observedAt:at,events:[]},
      signalMode:{mode:'SHADOW',researchFamilies:[],allows:()=>false}});
    state=next.state;
    for (const e of next.events) {
      if (e.signal_status==='CONDITIONAL') watches++;
      if (e.signal_status!=='CONFIRMED') continue;
      const w=e.entry_window!;
      plans.push({id:e.parent_conditional_id,symbol:e.symbol,strategy:e.strategy_id,side:e.direction==='LONG'?1:-1,
        at,entry:e.entry_price,stop:e.sl,target:e.tp1,zone:w.zone_high-e.entry_price,end:w.exit_ms});
    }
  }
  const fills=plans.map(p=>({p,arms:Object.fromEntries([0,5,15].flatMap(lag=>[false,true].map(stress=>{
    const f=settle(p,traded.find(a=>a.symbol===p.symbol)!,lag,stress);
    return [lag+'m/'+(stress?'adverse':'ordinary'), f.end!==undefined && f.end>=end ? {state:'stage_cutoff'} : f];
  })))}));
  const arms=Object.fromEntries(['0m/ordinary','5m/ordinary','15m/ordinary','0m/adverse','5m/adverse','15m/adverse'].map(key=>{
    const ordered = fills.map(f=>f.arms[key]).sort((a,b)=>(a.end??Infinity)-(b.end??Infinity));
    let gain=0,loss=0,net=0,wins=0,n=0,peak=0,dd=0;
    const states:Record<string,number>={};
    for(const f of ordered){
      states[f.state]=(states[f.state]??0)+1;
      if(f.r===undefined) continue;
      n++;wins+=Number(f.r>0);gain+=Math.max(0,f.r);loss-=Math.min(0,f.r);
      net+=f.r;peak=Math.max(net,peak);dd=Math.max(dd,peak-net);
    }
    return [key,{closes:n,wins,win_rate:n?wins/n:null,pf:loss?gain/loss:null,net_r:net,expectancy_r:n?net/n:null,dd_r:dd,
      confirmations_per_day:plans.length/days.length,closes_per_day:n/days.length,states}];
  }));
  return {report:{watches,plans:plans.length,days:days.length,arms},fills};
}
const arms:RetestArm[]=['baseline','break','shorter'];
const key=(symbol:string,swing:boolean)=>symbol+'/'+(swing?'swing':'scalp');
const results:Record<string,any>={}, choices:Record<string,RetestArm>={}, ledger:any[]=[];
const prior=mode==='screen'?null:load('final-retest-screen.json');
const locked=mode==='validate'?load('final-retest-calibrate.json'):null;
if ((prior && prior.version!==version) || (locked && locked.version!==version)) throw Error('Changed selection engine');
for (const asset of assets) for (const swing of asset.symbol.endsWith('USDT')?[false]:[false,true]) {
  const name=key(asset.symbol,swing);
  if (prior && !prior.choices[name] || locked && !locked.choices[name]) continue;
  if (mode==='screen') {
    const r=run(asset,swing,'baseline',mode).report;
    results[name]={baseline:r};
    const a=r.arms['0m/ordinary'];
    if(a.net_r>0 || a.closes>=8 && (a.pf??0)>=.85) choices[name]='baseline';
  } else if (mode==='calibrate') {
    const candidates=arms.map(arm=>{
      const early=arm==='baseline'?prior.results[name].baseline:run(asset,swing,arm,'screen').report;
      const cal=run(asset,swing,arm,'calibrate').report;
      const a=early.arms['0m/ordinary'], b=cal.arms['0m/ordinary'];
      return {arm,early,cal,score:b.net_r>0 && a.net_r+b.net_r>0?(a.net_r+b.net_r)/(a.closes+b.closes):null};
    });
    results[name]=Object.fromEntries(candidates.map(c=>[c.arm,{early:c.early,cal:c.cal,score:c.score}]));
    const best=candidates.filter(c=>c.score!==null).sort((a,b)=>b.score!-a.score!)[0];
    if(best)choices[name]=best.arm;
  } else {
    const arm=locked.choices[name],r=run(asset,swing,arm,mode),a=r.report.arms['0m/ordinary'];
    results[name]={[arm]:r.report};ledger.push(...r.fills);
    if (a.net_r>0 && a.closes>=(swing?5:12)) choices[name]=arm;
  }
}
if(mode==='screen') {
  // Report the preregistered pooled baseline with real cross-symbol admission. Individual nomination is already fixed.
  for (const crypto of [false,true]) for (const swing of crypto?[false]:[false,true]) {
    const pool=assets.filter(a=>a.symbol.endsWith('USDT')===crypto);
    results[key(crypto?'crypto_pool':'fx_pool',swing)]={baseline:run(pool,swing,'baseline',mode).report};
  }
}
save('final-retest-'+mode+'.json',{version,sources:sourceHashes,stage:mode,results,choices});
if(mode==='validate')writeFileSync(out+'final-retest-validation-fills.json.gz',gzipSync(JSON.stringify(ledger)));
console.log(mode,choices,Object.fromEntries(Object.entries(results).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([id,r]:[string,any])=>{
  const a=(r.cal??r).arms['0m/ordinary'];return [id,[a.closes,a.wins,a.pf,a.net_r]];
}))])));
