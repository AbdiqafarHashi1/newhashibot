import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { replayPropCohort } from '../../../supabase/functions/_shared/historical-prop-campaign.ts';
import { PROP_CURATED_STRATEGIES } from '../../../supabase/functions/_shared/strategy-placement-policy.ts';
import { PROP_STRATEGY_BUNDLES } from '../../../supabase/functions/_shared/prop-strategy-bundles.ts';
import type { StrategyCandle } from '../../../supabase/functions/_shared/professional-strategies.ts';

const ARMS = {
  CURRENT_FOREX: PROP_CURATED_STRATEGIES,
  HISTORICAL_FX_GOLD: PROP_STRATEGY_BUNDLES.ALL_TESTED.ids,
} as const;
const PERIOD_START = '2026-04-08T00:00:00Z';
const MAY_START = '2026-05-01T00:00:00Z';
const END = '2026-06-01T00:00:00Z';
const SYMBOLS = 'GBPUSD,USDJPY,XAUUSD';
const MONTHS = '2026-04,2026-05';
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function configureScanner(folder: string, arm: keyof typeof ARMS) {
  const output = resolve(folder, arm + '-scanner.json');
  const argumentsByKey = {
    venue: 'exness', symbols: SYMBOLS, months: MONTHS, frames: '5,15,60,240',
    start: PERIOD_START, end: END, data: folder, out: output, strategyIds: ARMS[arm].join(','),
    balances: '25000', risks: '.5', leverage: '30', commission: '3.5', slippage: '.5',
    dailyCarry: '.0001', checkpointEvery: '1440',
  };
  const execution = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/research/run-frequency-audit.ts',
    ...Object.entries(argumentsByKey).map(([key, value]) => key + '=' + value)], {stdio: 'inherit'});
  if (execution.status !== 0) throw Error('FOREX_PROP_CANONICAL_SCANNER_FAILED:' + arm);
  return output;
}

function loadQuotes(folder: string) {
  const bars = new Map<number, StrategyCandle[]>();
  const sources = [];
  for (const symbol of SYMBOLS.split(',')) for (const month of MONTHS.split(',')) {
    const base = resolve(folder, symbol + '-5m-' + month);
    const raw = readFileSync(base + '.json');
    const source = JSON.parse(readFileSync(base + '.manifest.json', 'utf8'));
    const candles = JSON.parse(raw.toString()) as StrategyCandle[];
    if (source.rowsSha256 !== hash(raw) || source.symbol !== symbol || source.month !== month ||
        source.source !== 'EXNESS_BROKER_BID_ASK' || candles.length !== source.rows) {
      throw Error('FOREX_PROP_SOURCE_MISMATCH:' + base);
    }
    sources.push(source);
    for (const bar of candles) {
      const open = Date.parse(bar.open_time), quote = bars.get(open) ?? [];
      if (bar.symbol !== symbol || bar.source !== source.source || bar.timeframe !== '5m' ||
          !Number.isFinite(open) || quote.some(row => row.symbol === symbol)) {
        throw Error('INVALID_FOREX_PROP_QUOTE:' + base);
      }
      quote.push(bar);
      bars.set(open, quote);
    }
  }
  return {bars, sources};
}

function main() {
  const [folder, output, option] = process.argv.slice(2);
  if (!folder || !output || (option !== undefined && option !== '--reuse-scanner')) throw Error('DATA_AND_OUTPUT_REQUIRED');
  const {bars, sources} = loadQuotes(folder);
  const results = [];
  const scanners = [];
  for (const [arm, ids] of Object.entries(ARMS) as [keyof typeof ARMS, readonly string[]][]) {
    const path = option ? resolve(folder, arm + '-scanner.json') : configureScanner(folder, arm);
    const raw = readFileSync(path);
    const report = JSON.parse(raw.toString());
    if (report.status !== 'COMPLETED' || report.venue !== 'BROKER_BID_ASK' ||
        report.experiment.strategyScope !== ids.join(',') ||
        report.funnel.period.start !== PERIOD_START.replace('Z', '.000Z') ||
        report.funnel.period.end !== END.replace('Z', '.000Z') ||
        sources.some(s => !report.manifests.some((m: {rowsSha256: string}) => m.rowsSha256 === s.rowsSha256))) {
      throw Error('FOREX_PROP_SCAN_PROVENANCE_REQUIRED:' + arm);
    }
    const counts: Record<string, number> = Object.fromEntries(ids.map(id => [id, 0]));
    for (const {setup} of report.signalSnapshots) {
      if (!ids.includes(setup.strategy)) throw Error('FOREX_PROP_SIGNAL_OUTSIDE_ARM');
      counts[setup.strategy]++;
    }
    scanners.push({arm, outputSha256: hash(raw), engineSourceSha256: report.engineSourceSha256, counts,
      costAssumptions: report.executionAssumptions, funnel:report.funnel.rows});
    for (const costScale of [1, 1.5]) {
      for (const [initialPhase, cohortStart] of [
        ['CHALLENGE', PERIOD_START], ['CHALLENGE', MAY_START], ['FUNDED', MAY_START],
      ] as const) {
        results.push(replayPropCohort({
          bundleId: arm, strategyIds: ids, maximumPositions: 2, initialPhase, capital: 25_000,
          riskPct: .5, fundedRiskPct: .25, start: Date.parse(cohortStart), end: Date.parse(END),
          costScale, phaseDelayHours: 24, ...(initialPhase === 'FUNDED' ? {fundedProfitTargetPct: 5} : {}),
          signals: report.signalSnapshots, specs: report.executionAssumptions, bars,
        }));
      }
    }
  }
  writeFileSync(output, JSON.stringify({schema: 'forex-prop-spring-transfer/v1', sources, scanners, results}, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
