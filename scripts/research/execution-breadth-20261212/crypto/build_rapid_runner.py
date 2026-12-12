"""Deterministically reuse the source-control fill kernel for rapid transfers.

Economic account code stays byte-identical to native_turbo.ts except the
predeclared entry-stream adapter and reporting/flat-after-lock optimization.
The generated runner is retained as a reviewable source artifact.
"""
from pathlib import Path
root=Path(__file__).parent
source=(root/'native_turbo.ts').read_text()
source=source.replace("import {readFileSync,writeFileSync} from 'node:fs';","import {readFileSync,writeFileSync,existsSync} from 'node:fs';")
a=source.index('const offers=new Map<number,TurboSetup[]>();');b=source.index('type Basket=',a)
source=source[:a]+'''const transferRaw=readFileSync(cache+`/rapid-${frame}m-offers.json.gz`);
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
''' +source[b:]
needle='''  const at=input.start+i*width;
  const equity='''
replacement='''  const at=input.start+i*width;
  if(peakLocked&&active.size===0){
   for(let dayEnd=Math.floor(at/86400000+1)*86400000;dayEnd<=end;dayEnd+=86400000)equityPath.push([dayEnd,cash]);
   break;
  }
  const equity='''
assert needle in source;source=source.replace(needle,replacement)
needle=''' return {period,frame,family,cost,policy,'''
replacement=''' if(equityPath.length)equityPath[equityPath.length-1][1]=cash;
 const monthValues=new Map<string,number>();
 for(const [at,value] of equityPath)monthValues.set(new Date(at-1).toISOString().slice(0,7),value);
 let previous=25000;const months=[...monthValues].map(([month,value])=>{const return_pct=100*(value/previous-1);previous=value;return {month,return_pct};});
 const eq=equityPath.map(x=>x[1]),windows:number[]=[];
 for(let j=0;j+89<eq.length;j++)windows.push(100*(eq[j+89]/(j?eq[j-1]:25000)-1));
 windows.sort((a,b)=>a-b);
 return {period,frame,approach:family,family,cost,policy,months,monthly_arithmetic_mean_pct:months.reduce((n,x)=>n+x.return_pct,0)/Math.max(1,months.length),positive_months:months.filter(x=>x.return_pct>0).length,worst_month_pct:months.length?Math.min(...months.map(x=>x.return_pct)):null,rolling_90day_windows:windows.length,rolling_90day_doubled_count:windows.filter(x=>x>=100).length,rolling_90day_median_pct:windows.length?windows[Math.floor(windows.length/2)]:null,'''
assert needle in source;source=source.replace(needle,replacement)
a=source.index('const rows=[];')
source=source[:a]+'''const sourcePath='supabase/functions/_shared/crypto-personal-turbo.ts';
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
  const exact=JSON.stringify(data,null,2)+'\\n';
  if(existsSync(path)&&readFileSync(path,'utf8')!==exact)throw Error('FROZEN_RAPID_NOMINATION_DIFFERS');
  writeFileSync(path,exact);
  console.log('RAPID_NOMINATIONS_FROZEN',frame,createHash('sha256').update(exact).digest('hex'),data.status,nominated);
 }
}
const summaries=rows.map(({trades,daily_equity,...r})=>({...r,full_goal_reached:!r.peak_locked&&r.geometric_30d_pct>=30&&(r.rolling_90day_median_pct??0)>=100}));
writeFileSync(out+`/rapid-${frame}m-all-trials.json`,JSON.stringify({...metadata,nominated,complete_approaches:100,account_paths:rows.length,rows:summaries},null,2)+'\\n');
console.log('RAPID_ALL_COMPLETE',frame,rows.length);
'''
target=root/'rapid_runner.ts';target.write_text(source)
print(target)
