import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { replayPropCohort } from '../../../supabase/functions/_shared/historical-prop-campaign.ts';
import { PROP_STRATEGY_BUNDLES } from '../../../supabase/functions/_shared/prop-strategy-bundles.ts';
import type { StrategyCandle } from '../../../supabase/functions/_shared/professional-strategies.ts';

const [folder, output] = process.argv.slice(2);
if (!folder || !output) throw Error('BASEDIR_AND_OUTPUT_REQUIRED');
const hash = (body:Buffer)=>createHash('sha256').update(body).digest('hex');
const raw = readFileSync(join(folder,'scan.json'));
const report = JSON.parse(raw.toString());
const ids = PROP_STRATEGY_BUNDLES.ALL_TESTED.ids;
if (report.status !== 'COMPLETED' || report.venue !== 'BROKER_BID_ASK' ||
    report.experiment.strategyScope !== ids.join(',') ||
    report.funnel.period.start !== '2026-06-01T00:00:00.000Z' ||
    report.funnel.period.end !== '2026-11-01T00:00:00.000Z' ||
    report.manifests.length !== 18) throw Error('LEGACY_REPLAY_SCOPE_REQUIRED');

const bars = new Map<number,StrategyCandle[]>();
for (const m of report.manifests) {
  const bytes = readFileSync(join(folder,m.symbol+'-5m-'+m.month+'.json'));
  if (hash(bytes) !== m.rowsSha256) throw Error('LEGACY_QUOTE_BYTES_CHANGED');
  for (const row of JSON.parse(bytes.toString()) as StrategyCandle[]) {
    const at = Date.parse(row.open_time);
    const existing = bars.get(at) ?? [];
    if (!Number.isFinite(at) || row.symbol !== m.symbol || row.source !== 'EXNESS_BROKER_BID_ASK' ||
        row.timeframe !== '5m' || existing.some(b => b.symbol === row.symbol)) throw Error('LEGACY_QUOTE_INVALID');
    existing.push(row);
    bars.set(at,existing);
  }
}

const END = Date.UTC(2026,10,1);
const common = {bundleId:'LEGACY_7',strategyIds:ids,maximumPositions:2 as const,capital:25000,
  costScale:1.5,phaseDelayHours:24,signals:report.signalSnapshots,specs:report.executionAssumptions,bars,inspectPayout:true};
const results = [];
const bankingGuards = {staticBasis:false,openRiskPct:1.5,dailyCapPct:4,totalCapPct:8} as const;
const configs = ([
  {name:'BASE',riskPct:.5,fundedRiskPct:.25},
  {name:'SIZING',riskPct:.8,fundedRiskPct:.5},
  {name:'BANKING_CONTROL',riskPct:.5,fundedRiskPct:.25,historicalStudy:bankingGuards},
  {name:'BANKING',riskPct:.5,fundedRiskPct:.25,
    historicalStudy:{...bankingGuards,phaseBanking:true}},
] as const);

function add(scope:string, name:string, r:ReturnType<typeof replayPropCohort>) {
  let day = r.payoutAnalysis?.firstRequestCandidate?.at;
  let gross = r.payoutAnalysis?.firstRequestCandidate?.grossProfit;
  if (name.endsWith('_GOAL')) {
    day=undefined;
    gross=undefined;
    const targetAt=r.fundedObjective?.reachedAt, firstTrade=r.payoutAnalysis?.firstFundedEntryAt;
    if (targetAt!=null && firstTrade!=null && r.fundedObjective?.positionsFlat) {
      const eligible=new Date(Math.max(targetAt,firstTrade+14*86400000));
      while (eligible.getUTCDay()===0||eligible.getUTCDay()===6) eligible.setUTCDate(eligible.getUTCDate()+1);
      if (eligible.getTime()<r.end) {
        day=eligible.getTime();
        gross=r.currentAccount.endingBalance-r.capital;
      }
    }
  }
  const eta = day===undefined ? null : new Date(day);
  if (eta) for (let remaining=4;remaining>0;) {
    eta.setUTCDate(eta.getUTCDate()+1);
    if (eta.getUTCDay()>=1 && eta.getUTCDay()<=5) remaining--;
  }
  const monthlyObservations = Object.fromEntries(Object.entries(r.fundedDaily).map(([d,summary])=>[d.slice(0,7),{day:d,...summary}]));
  const {fundedDaily:_daily,...rest} = r;
  results.push({scope,name,...rest,monthlyObservations,cashEstimateAt:eta?.toISOString()??null,
    rewardRequestAt:day??null,rewardGross:gross??null,rewardAtDefaultShare:gross===undefined?null:gross*.8,
    daysToRequest:day===undefined?null:(day-r.start)/86400000,
    daysToEstimate:eta&&eta.getTime()<r.end?(eta.getTime()-r.start)/86400000:null});
}

for (let month=5;month<=9;month++) {
  const start = Date.UTC(2026,month,1), monthEnd = Date.UTC(2026,month+1,1);
  for (const {name,...config} of configs) {
    add('CHALLENGE',name,replayPropCohort({...common,...config,start,end:END,initialPhase:'CHALLENGE'}));
    if (name.startsWith('BANKING')) continue;
    for (const goal of [undefined,5] as const) {
      add('FUNDED_MONTH',name+(goal?'_GOAL':''),replayPropCohort({...common,...config,start,end:monthEnd,
        initialPhase:'FUNDED',fundedProfitTargetPct:goal}));
    }
    if (month===5) add('FUNDED_CONTINUOUS',name,replayPropCohort({...common,...config,start,end:END,initialPhase:'FUNDED'}));
  }
}
writeFileSync(output,gzipSync(JSON.stringify({schema:'legacy-prop-transfer/v1',scannerSha256:hash(raw),
  engineSourceSha256:report.engineSourceSha256,sources:report.manifests,signals:report.signalSnapshots.length,
  funnel:report.funnel.rows,results},null,2)+'\n'));
