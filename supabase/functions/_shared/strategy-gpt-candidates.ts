import {nativeFxPullback} from './forex-entries.ts';
import {cryptoVipEntry} from './crypto-vip-entries.ts';
import {ownerMethod,methodIds,appliesTo,type OwnerMethod} from './owner-vip-methods.ts';
import { completedBlocks, nativeFeesBps, nativeSlippageBps } from './strategy-blocks.ts';
import type { ScannerObservation } from './scanner-observation.ts';
import type { Bar } from './vip-engine/types.ts';
import { consecutiveMarketBars } from './conditional-market.ts';
import { aiOpportunityHash } from './ai-opportunity-contract.ts';

/** Deterministic observations, not model output, orders, or a performance grade. */
export const STRATEGY_CANDIDATE_VERSION = '1.0.0' as const;
export const STRATEGY_FAMILIES = ['TREND_PULLBACK', 'BREAKOUT_RETEST', 'FAILED_BREAKOUT'] as const;
export type StrategyFamily = typeof STRATEGY_FAMILIES[number] | OwnerMethod;
export const OWNER_REVIEW_IDS=[...STRATEGY_FAMILIES,...methodIds] as const;
export type StrategyTrack = 'SCALP' | 'INTRADAY' | 'SWING';
export type StrategyFrame = '5m' | '15m' | '1h';
export type StrategySide = 'buy' | 'sell';
const widths: Readonly<Record<StrategyFrame, number>> = { '5m': 300_000, '15m': 900_000, '1h': 3_600_000 };
const frames: Readonly<Record<StrategyTrack, StrategyFrame>> = { SCALP: '5m', INTRADAY: '15m', SWING: '1h' };

export interface StrategyCandidate {
  readonly id: string;
  readonly strategyId: StrategyFamily;
  readonly version: typeof STRATEGY_CANDIDATE_VERSION;
  readonly observationId: string;
  readonly market: 'crypto' | 'forex';
  readonly symbol: string;
  readonly sourceSymbol: string;
  readonly timeframe: StrategyFrame;
  readonly track: StrategyTrack;
  readonly side: StrategySide;
  readonly source: Readonly<Pick<ScannerObservation, 'source' | 'provider' | 'identity' | 'priceBasis'>>;
  readonly confirmedAt: number;
  readonly referenceEntry: number;
  readonly confirmationBoundary: number;
  readonly stop: number;
  readonly tp1: number;
  readonly tp2: number;
  readonly management: Readonly<{ kind: 'FULL_TARGET'; tp1Fraction: 1; breakEvenAfterTp1: false }>;
  readonly atr: number;
  readonly maxHoldBars: number;
  readonly entryExpiresAt: number;
  readonly setupFamily: string;
  readonly thesis: string;
  readonly invalidationReason: string;
  readonly evidence: Readonly<Record<string, number | string | boolean>>;
}

export interface StrategyDiagnostic {
  observationId: string;
  strategyId: StrategyFamily | 'ALL';
  status: 'CANDIDATE' | 'NO_SETUP' | 'HELD';
  reason: string;
  candidateId?: string;
}

export interface StrategyDiscoveryOptions {
  rankedVip?: boolean;
  now: number;
  tracks: readonly StrategyTrack[];
  /** A declared holding ceiling; never a forecast or a reason to extend a target. */
  swingHoldBars?: 48 | 72;
}

export interface StrategyQuote {
  sourceSymbol: string;
  provider: string;
  identity: string;
  priceBasis: string;
  observedAt: number;
  bid: number;
  ask: number;
  tickSize: number;
}

export interface StrategyAdmissionPolicy {
  /** Explicit per-source round-trip reserves. Unknown costs must not become zero. */
  roundTripFeeBps: number;
  slippageBps: number;
  fundingBps: number;
  /** Additional exit spread reserve. A BID-source long already pays the entry
   * spread through ASK entry and BID stop/target; do not charge it twice. */
  spreadReserveFraction: number;
  costEvidenceId: string;
  minimumNetRewardR: number;
  maximumSpreadBps: number;
  maximumAdverseAtr: number;
  quoteMaxAgeMs: number;
}

export interface StrategyAdmission {
  eligible: boolean;
  reasons: string[];
  entryPrice: number | null;
  entryLow: number | null;
  entryHigh: number | null;
  grossRewardR: number | null;
  netRewardR: number | null;
  spreadBps: number | null;
  modeledCostPerUnit: number | null;
  costEvidenceId: string | null;
  evidence: Readonly<{
    schema: 'strategy-candidate-admission/v1';
    candidateId: string;
    observationId: string;
    evaluatedAt: number;
    source: StrategyCandidate['source'];
    quote: Readonly<StrategyQuote>;
    policy: Readonly<StrategyAdmissionPolicy>;
    levelsChangedForEligibility: false;
  }> | null;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const positive = (n: unknown): n is number => finite(n) && n > 0;
const high = (bars: readonly Bar[]) => Math.max(...bars.map(b => b.high));
const low = (bars: readonly Bar[]) => Math.min(...bars.map(b => b.low));
const mean = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const sign = (side: StrategySide) => side === 'buy' ? 1 : -1;
function tickUnits(price: number, tick: number): number {
  const units = price / tick, nearest = Math.round(units);
  return Math.abs(units - nearest) <= Math.max(1, Math.abs(units)) * Number.EPSILON * 8 ? nearest : units;
}

function ema(values: readonly number[], length: number): number[] {
  let value = values[0];
  return values.map((close, i) => {
    if (i) value += (close - value) * 2 / (length + 1);
    return value;
  });
}

function observedAtr(bars: readonly Bar[]): number {
  const window = bars.slice(-15);
  return mean(window.slice(1).map((b, i) => Math.max(b.high - b.low,
    Math.abs(b.high - window[i].close), Math.abs(b.low - window[i].close))));
}

function observationProblem(o: ScannerObservation, now: number): string | null {
  if (!o || !finite(now) || !Object.hasOwn(widths, o.frame) || !o.id ||
      !['vip_crypto', 'vip_forex_gold'].includes(o.channel) || !o.symbol || !o.sourceSymbol ||
      !['BYBIT_LINEAR_KLINES', 'BINANCE_SPOT_KLINES', 'BINANCE_USDM_KLINES', 'SIGNAL_FOREX_READER'].includes(o.source) ||
      !o.provider || !o.identity || !o.priceBasis) return 'STRATEGY_OBSERVATION_SCOPE_INVALID';
  const width = widths[o.frame as StrategyFrame];
  if (!Array.isArray(o.bars) || o.bars.length < 32 || o.bars.length > 500 || !finite(o.closedAt) ||
      o.closedAt !== Math.floor(now / width) * width || o.bars.at(-1)?.at !== o.closedAt)
    return 'STRATEGY_FRESH_CLOSED_HISTORY_REQUIRED';
  if (o.bars.some((b, i) => ![b.at, b.open, b.high, b.low, b.close, b.volume].every(finite) ||
      b.at > now || b.at % width !== 0 || b.low <= 0 || b.volume < 0 ||
      b.high < Math.max(b.open, b.close) || b.low > Math.min(b.open, b.close) ||
      i > 0 && !consecutiveMarketBars(o.symbol, o.bars[i - 1].at - width, b.at - width, width, o.source)))
    return 'STRATEGY_CLOSED_HISTORY_INVALID';
  return positive(observedAtr(o.bars)) ? null : 'STRATEGY_OBSERVED_RANGE_REQUIRED';
}

export type Proposal = {
  family: StrategyFamily;
  side: StrategySide;
  boundary: number;
  stop: number;
  target: number;
  thesis: string;
  evidence: Record<string, number | string | boolean>;
};

/** A completed pullback followed by a directional body reclaim, with the original
 * pullback low/high as protection and the observed prior extreme as the target. */
function trendPullback(bars: readonly Bar[], atr: number): Proposal | null {
  const close = bars.map(b => b.close), fast = ema(close, 9), slow = ema(close, 21);
  const i = bars.length - 1, last = bars[i], prior = bars[i - 1];
  const pullback = bars.slice(-4, -1), trend = bars.slice(-24, -4);
  for (const side of ['buy', 'sell'] as const) {
    const direction = sign(side);
    if (direction * (fast[i - 2] - slow[i - 2]) <= 0 || direction * (slow[i - 2] - slow[i - 5]) <= 0) continue;
    const touched = pullback.some((b, j) => {
      const at = i - 3 + j;
      return side === 'buy'
        ? b.low <= fast[at] && b.close >= slow[at] - 0.25 * atr
        : b.high >= fast[at] && b.close <= slow[at] + 0.25 * atr;
    });
    const counterMove = pullback.some((b, j) => direction * (b.close - bars[i - 4 + j].close) < 0);
    const boundary = side === 'buy' ? Math.max(prior.open, prior.close, fast[i]) : Math.min(prior.open, prior.close, fast[i]);
    if (!touched || !counterMove || direction * (last.close - last.open) <= 0 || direction * (last.close - boundary) <= 0) continue;
    const protection = side === 'buy' ? low([...pullback, last]) : high([...pullback, last]);
    return { family: 'TREND_PULLBACK', side, boundary, stop: protection - direction * 0.1 * atr,
      target: side === 'buy' ? high(trend) : low(trend),
      thesis: 'A completed pullback touched the fast average and the latest closed candle reclaimed its directional body boundary.',
      evidence: { fastMean: fast[i], slowMean: slow[i], pullbackLow: low(pullback), pullbackHigh: high(pullback),
        targetSource: 'OBSERVED_PRIOR_EXTREME', trendWindowStart: trend[0].at, trendWindowEnd: trend.at(-1)!.at } };
  }
  return null;
}

/** First return to the slow mean after an impulse. Require an actual
 * rejection and a close through the preceding bar. Only use an observed
 * impulse extreme. Do not add a second candidate for the same family. */
function firstMeanReclaim(bars:readonly Bar[],atr:number):Proposal|null{
 const slow=ema(bars.map(b=>b.close),21),i=bars.length-1;
 const last=bars[i],prior=bars[i-1],impulse=bars.slice(-17,-2);
 for(const side of ['buy','sell'] as const){
  const d=sign(side),level=side==='buy'?prior.high:prior.low;
  if(d*(slow[i-2]-slow[i-10])<0.5*atr||d*(last.close-last.open)<=0||
     d*(last.close-level)<=0||d*(last.close-slow[i])<=0||
     d*(last.close-(last.high+last.low)/2)<=0||d*(prior.close-bars[i-2].close)>=0)continue;
  if(bars.slice(-6,-2).some((b,k)=>d*((d===1?b.low:b.high)-slow[i-5+k])<=0))continue;
  const extreme=d===1?Math.min(last.low,prior.low):Math.max(last.high,prior.high);
  const target=d===1?high(impulse):low(impulse);
  if(d*(extreme-slow[i-1])>0||d*(extreme-slow[i-1])< -atr||
     d*(target-last.close)<1.5*atr)continue;
  return {family:'TREND_PULLBACK',side,boundary:level,stop:extreme-d*0.1*atr,target,
   thesis:'Price returned to the sloping 21-bar mean after four clear bars and closed through the preceding extreme.',
   evidence:{trigger:'FIRST_MEAN_RECLAIM',slowMean:slow[i-1],targetSource:'OBSERVED_PRIOR_EXTREME',
    trendWindowStart:impulse[0].at,trendWindowEnd:impulse.at(-1)!.at}};
 }
 return null;
}

// Independent first retest. Both the broken level and the nearest unspent
// opposing swing must already exist before the impulse. No level is moved
// after a quote, and a farther pivot cannot replace a nearer one on cost.
export function nativePivotRetest(bars:readonly Bar[],atr:number,symbol:string,track:StrategyTrack):Proposal|null{
 if(!['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'].includes(symbol)||
    bars.length<32||!positive(atr))return null;
 const gold=symbol==='XAUUSDT',last=bars.at(-1)!,impulse=bars.at(-2)!;
 const d=Math.sign(last.close-last.open),span=last.high-last.low;
 if(!d||span<=0||span>2*atr||d*(impulse.close-impulse.open)<.5*atr)return null;
 const extreme=(b:Bar)=>d>0?b.high:b.low;
 const base=bars.slice(-26,-2),edge=d>0?high(base):low(base);
 const wick=d>0?last.low:last.high;
 if(d*(impulse.open-edge)>0||d*(impulse.close-edge)<.25*atr||
    d*(last.close-edge)<=0||d*(wick-edge)>.15*atr||d*(wick-edge)<-.35*atr||
    d*(last.close-wick)<(gold?.75:.65)*span||
    gold&&d*(last.open-wick)<.20*span)return null;
 const prior=bars.slice(-74,-26);
 let pivot:Bar|undefined;
 for(let i=2;i<prior.length-2;i++){
  const x=extreme(prior[i]);
  if(d*(x-edge)<=0||prior.slice(i-2,i+3).some((b,j)=>j!==2&&d*(extreme(b)-x)>=0)||
     prior.slice(i+3).some(b=>d*(extreme(b)-x)>=0))continue;
  if(!pivot||d*(x-extreme(pivot))<0)pivot=prior[i];
 }
 if(!pivot)return null;
 const target=extreme(pivot),reward=d*(target-last.close);
 if(d*(extreme(impulse)-target)>=0||d*(extreme(last)-target)>=0)return null;
 const stop=(d>0?Math.min(edge,wick):Math.max(edge,wick))-d*.1*atr;
 const minR=gold?1.25:1,unit=last.close*(nativeFeesBps+nativeSlippageBps)/10000;
 const risk=Math.max(d*(last.close-stop),atr*({SCALP:.8,INTRADAY:1.25,SWING:1.75}[track]));
 // Only prefer this alternative if it has plausible room at the reference
 // close. The live spread, funding, actual stop and horizon still bind.
 if(reward-unit<minR*(risk+unit)||reward>atr*({SCALP:.85*Math.sqrt(12),INTRADAY:Math.sqrt(24),SWING:Math.sqrt(48)}[track]))return null;
 return {family:'BREAKOUT_RETEST',side:d>0?'buy':'sell',boundary:edge,stop,target,
  thesis:'A 24-bar range broke and the next candle defended the level. The nearest untouched prior swing is the objective.',
  evidence:{trigger:'NATIVE_PIVOT_RETEST',breakoutAt:impulse.at,pivotAt:pivot.at,targetSource:'OBSERVED_PRIOR_EXTREME',
    rangeWindowStart:base[0].at,rangeWindowEnd:base.at(-1)!.at,rangeHigh:high(base),rangeLow:low(base)}};
}

/** The range and breakout are frozen before the retest bar. Its measured range
 * extension is an explicit formula, not a claimed observed resistance level. */
function breakoutRetest(bars: readonly Bar[], atr: number,extended=false): Proposal | null {
  const last = bars.at(-1)!;
  for (let i = bars.length - 2; i >= bars.length - (extended?12:5); i--) {
    const base = bars.slice(i - 12, i), broken = bars[i], ceiling = high(base), floor = low(base);
    const side = broken.close > ceiling ? 'buy' : broken.close < floor ? 'sell' : null;
    if (!side || !(ceiling > floor)) continue;
    const direction = sign(side), boundary = side === 'buy' ? ceiling : floor;
    const touched = side === 'buy' ? last.low <= boundary + 0.25 * atr : last.high >= boundary - 0.25 * atr;
    if (!touched || direction * (last.close - boundary) <= 0 || direction * (last.close - last.open) <= 0) continue;
    // A failed intervening close cancels this breakout; it cannot be resurrected
    // as the same continuing retest after returning through the old range.
    if (bars.slice(i + 1, -1).some(b => direction * (b.close - boundary) <= 0)) continue;
    // For a delayed intraday retest require a first pullback, not a worn
    // level, and a close through the preceding candle's directional extreme.
    if(i<bars.length-5&&(bars.slice(i+1,-1).some(b=>side==='buy'?b.low<=boundary+0.25*atr:b.high>=boundary-0.25*atr)
      ||direction*(last.close-(side==='buy'?bars.at(-2)!.high:bars.at(-2)!.low))<=0))continue;
    const protection = side === 'buy' ? low(bars.slice(i + 1)) : high(bars.slice(i + 1));
    return { family: 'BREAKOUT_RETEST', side, boundary, stop: protection - direction * 0.1 * atr,
      target: boundary + direction * (ceiling - floor),
      thesis: 'The earlier completed candle broke a fixed range and the latest closed candle retested and held that range boundary.',
      evidence: { breakoutAt: broken.at, rangeHigh: ceiling, rangeLow: floor, rangeWindowStart: base[0].at,
        rangeWindowEnd: base.at(-1)!.at, targetSource: 'ONE_OBSERVED_RANGE_EXTENSION' } };
  }
  return null;
}

/** A prior sweep may finish outside its original range. Wait one full
 * trigger bar for a reclaim through the swept candle's body. The target
 * remains the opposite side of the pre-sweep range. */
function delayedReclaim(bars:readonly Bar[],atr:number,strict=false):Proposal|null{
 const base=bars.slice(-22,-2),sweep=bars.at(-2)!,last=bars.at(-1)!;
 const floor=low(base),ceiling=high(base);
 if(!(ceiling>floor))return null;
 const side=strict
  ? sweep.low<floor&&last.low>sweep.low&&last.close>sweep.high?'buy':
    sweep.high>ceiling&&last.high<sweep.high&&last.close<sweep.low?'sell':null
  : sweep.low<floor&&sweep.close<=floor?'buy':sweep.high>ceiling&&sweep.close>=ceiling?'sell':null;
 if(!side)return null;
 const dir=sign(side),boundary=side==='buy'?Math.max(strict?sweep.high:sweep.open,floor):Math.min(strict?sweep.low:sweep.open,ceiling);
 if(dir*(last.close-boundary)<=0||dir*(last.close-last.open)<=0||
    dir*(last.close-(last.high+last.low)/2)<=0)return null;
 const extreme=side==='buy'?Math.min(sweep.low,last.low):Math.max(sweep.high,last.high);
 return {family:'FAILED_BREAKOUT',side,boundary,stop:extreme-dir*0.1*atr,target:side==='buy'?ceiling:floor,
  thesis:'The prior candle broke the range. The next close reclaimed the boundary and the prior body.',
  evidence:{sweepAt:sweep.at,rangeHigh:ceiling,rangeLow:floor,sweepPrice:extreme,rangeWindowStart:base[0].at,
   rangeWindowEnd:base.at(-1)!.at,targetSource:'OBSERVED_OPPOSITE_RANGE_EXTREME'}};
}

/** A completed rejection through a prior extreme. Volume and four-timeframe
 * alignment are not compulsory gates for this distinct reversal mechanism. */
function failedBreakout(bars: readonly Bar[], atr: number): Proposal | null {
  const last = bars.at(-1)!, base = bars.slice(-21, -1), ceiling = high(base), floor = low(base);
  const side = last.low < floor && last.close > floor && last.close > last.open ? 'buy'
    : last.high > ceiling && last.close < ceiling && last.close < last.open ? 'sell' : null;
  if (!side) return null;
  const direction = sign(side), boundary = side === 'buy' ? floor : ceiling;
  return { family: 'FAILED_BREAKOUT', side, boundary,
    stop: (side === 'buy' ? last.low : last.high) - direction * 0.1 * atr,
    target: side === 'buy' ? ceiling : floor,
    thesis: 'The latest completed candle swept a prior range extreme and closed back inside with a directional rejection body.',
    evidence: { rangeHigh: ceiling, rangeLow: floor, sweepPrice: side === 'buy' ? last.low : last.high,
      rangeWindowStart: base[0].at, rangeWindowEnd: base.at(-1)!.at, targetSource: 'OBSERVED_OPPOSITE_RANGE_EXTREME' } };
}

// A moving average is frozen before the signal candle. A pullback must
// actually trade through it and recover in the direction of the 20-bar leg.
function valueRetest(bars:readonly Bar[],atr:number):Proposal|null {
 const last=bars.at(-1)!,before=bars.slice(-21,-1),prior=before.at(-1)!;
 const d=Math.sign(last.close-last.open);
 if(!d||last.high<=last.low)return null;
 const fast=mean(before.slice(-8).map(b=>b.close)),slow=mean(before.map(b=>b.close));
 const wick=d>0?last.low:last.high, finish=d*(last.close-wick)/(last.high-last.low);
 if(finish<.66||d*(prior.close-before[0].open)<atr||d*(fast-slow)<=0||
    d*(wick-fast)>0||d*(last.close-fast)<=0||d*(prior.close-fast)<=0)return null;
 const anchor=d>0?Math.min(wick,prior.low):Math.max(wick,prior.high);
 return {family:'TREND_PULLBACK',side:d>0?'buy':'sell',boundary:fast,stop:anchor-d*.1*atr,
  target:d>0?high(before):low(before),
  thesis:'Price tested the prior eight-bar mean and closed back on the trend side in the outer third of the candle.',
  evidence:{trigger:'VALUE_RETEST',fastMean:fast,slowMean:slow,trendWindowStart:before[0].at,trendWindowEnd:prior.at,targetSource:'OBSERVED_PRIOR_EXTREME'}};
}

// A first touch of an established channel after a confirmed directional close.
function channelRetest(bars:readonly Bar[],atr:number):Proposal|null{
 const b=bars.at(-1)!, d=Math.sign(b.close-b.open);
 if(!d||b.high<=b.low||d*(b.close-(d>0?b.low:b.high))/(b.high-b.low)<.66)return null;
 for(let i=bars.length-2;i>=Math.max(24,bars.length-9);i--){
  const base=bars.slice(i-24,i),broken=bars[i],ceiling=high(base),floor=low(base),edge=d>0?ceiling:floor;
  if(d*(broken.close-edge)<=0||d*(broken.close-broken.open)<=0||d*(b.close-edge)<=0||
     d*((d>0?b.low:b.high)-edge)>.15*atr||bars.slice(i+1,-1).some(r=>d*((d>0?r.low:r.high)-edge)<=.15*atr))continue;
  return {family:'BREAKOUT_RETEST',side:d>0?'buy':'sell',boundary:edge,stop:(d>0?b.low:b.high)-d*.1*atr,target:edge+d*(ceiling-floor),
   thesis:'A directional break of a 24-bar channel held its first pullback. The projection is one width of the original channel.',
   evidence:{trigger:'CHANNEL_RETEST',breakoutAt:broken.at,rangeHigh:ceiling,rangeLow:floor,rangeWindowStart:base[0].at,rangeWindowEnd:base.at(-1)!.at,targetSource:'ONE_OBSERVED_RANGE_EXTENSION'}};
 }
 return null;
}

// A 5m resumption within an hourly advance/decline, before a full reclaim
// of the previous body. Use ten non-overlapping 15-minute ranges ending
// at this close. These are rolling windows, not unfinished exchange candles.
function earlyScalpPullback(bars:readonly Bar[],atr:number):Proposal|null{
 if(bars.length<31)return null;
 const last=bars.at(-1)!,prior=bars.at(-2)!,d=Math.sign(last.close-last.open);
 if(!d||last.high<=last.low||d*(last.close-(d>0?last.low:last.high))<.6*(last.high-last.low))return null;
 const history=bars.slice(-25,-1),fast=mean(history.slice(-9).map(b=>b.close)),slow=mean(history.slice(-21).map(b=>b.close));
 if(d*(fast-slow)<=0||d*(last.close-slow)<=0||d*(last.close-bars.at(-13)!.close)<=0||
    d*(last.close-prior.close)<=0||d*(prior.close-bars.at(-3)!.close)>=0||
    d*(last.close-bars.at(-4)!.close)>=0)return null;
 const window=bars.slice(-30);
 const typical=mean(Array.from({length:10},(_,i)=>{
  const block=window.slice(3*i,3*i+3);
  const before=bars[bars.length-31+3*i].close;
  return Math.max(high(block),before)-Math.min(low(block),before);
 }));
 const leg=bars.slice(-3),anchor=d>0?low(leg):high(leg),target=d>0?high(history):low(history);
 // Check for room at the close before spending a quote. The normal
 // admission still charges the actual spread and funding and checks depth.
 const reserve=last.close*(nativeFeesBps+nativeSlippageBps)/10000;
 const lossDistance=Math.max(typical,d*(last.close-anchor)+.1*atr,.8*atr);
 if(!(typical>0&&lossDistance>=2*reserve&&d*(target-last.close)>=lossDistance+2*reserve))return null;
 return {family:'TREND_PULLBACK',side:d>0?'buy':'sell',boundary:prior.close,stop:anchor-d*.1*atr,target,
  thesis:'The five-minute close resumed the hourly trend inside a pullback. The stop covers the three-bar structure and typical 15-minute movement. Target is the prior two-hour extreme.',
  evidence:{trigger:'EARLY_SCALP_PULLBACK',fastMean:fast,slowMean:slow,rolling15mRange:typical,
   trendWindowStart:history[0].at,trendWindowEnd:prior.at,targetSource:'OBSERVED_PRIOR_EXTREME'}};
}

// Four-hour structure must be complete BEFORE the trigger hour. The test
// hour cannot create the impulse high/low or count toward either block.
function fourHourPullback(bars:readonly Bar[],atr:number):Proposal|null{
 const b=bars.at(-1)!,prior=bars.at(-2)!,d=Math.sign(b.close-b.open);
 const blocks=completedBlocks(bars.slice(0,-1),'1h');
 if(blocks.length<2||!d||b.high<=b.low)return null;
 const impulse=blocks.at(-1)!,before=blocks.at(-2)!;
 const target=d>0?impulse.high:impulse.low;
 const touches=bars.filter(x=>x.at>impulse.at);
 const wick=d>0?b.low:b.high;
 // Reject a broken support/resistance or an objective already revisited.
 if(d*(impulse.high-before.high)<=0||d*(impulse.low-before.low)<=0||
    d*(impulse.close-before.close)<=0||touches.some(x=>d>0
       ?x.low<impulse.low||x.high>=target:x.high>impulse.high||x.low<=target))return null;
 if(d*(prior.close-bars.at(-3)!.close)>=0||d*(b.close-prior.close)<=0||
    d*(wick-(impulse.high+impulse.low)/2)>0||d*(b.close-wick)<.6*(b.high-b.low))return null;
 const anchor=d>0?impulse.low:impulse.high;
 return {family:'TREND_PULLBACK',side:d>0?'buy':'sell',boundary:prior.close,
  stop:anchor-d*.1*atr,target,
  thesis:'The prior two completed four-hour ranges moved together. An hourly pullback held the latest range and resumed toward its observed extreme.',
  evidence:{trigger:'FOUR_HOUR_PULLBACK',impulseHigh:impulse.high,impulseLow:impulse.low,
   trendWindowStart:before.at-3*widths['1h'],trendWindowEnd:impulse.at,targetSource:'OBSERVED_PRIOR_EXTREME'}};
}

// Run before quoting. Preserve a primary with any possibility of qualifying,
// including when an improved quote near the confirmation boundary could
// rescue it. A separate detector must have its own trigger and intact levels.
function swingPullback(primary:Proposal|null,bars:readonly Bar[],atr:number):Proposal|null{
 const close=bars.at(-1)!.close;
 if(primary){
  const d=sign(primary.side);
  // The best possible entry is bounded by the confirmation level. Even
  // ignoring costs, the actual stop can only be farther from the entry.
  const bestReward=d*(primary.target-primary.boundary);
  const leastRisk=d*(primary.boundary-primary.stop);
  if(d*(primary.target-close)>0&&bestReward>leastRisk)return primary;
 }
 const candidate=fourHourPullback(bars,atr);
 if(!candidate||(primary&&candidate.side!==primary.side))return primary;
 const d=sign(candidate.side);
 const reserve=close*(nativeFeesBps+nativeSlippageBps)/10000;
 // Swing spacing adds at least 0.32 ATR behind the anchor. The initial
 // stop already includes 0.1 ATR. Full spacing, tick and cost checks follow.
 const minRisk=Math.max(1.75*atr,d*(close-candidate.stop)+(.32-.1)*atr);
 return d*(candidate.target-close)>=minRisk+2*reserve?candidate:primary;
}

/** Pure closed-bar discovery. It neither buys a model request nor publishes a
 * WATCH. A caller must bind an honest strategy/context receipt before admission. */
export function discoverStrategyCandidates(observation: ScannerObservation, options: StrategyDiscoveryOptions): {
  candidates: StrategyCandidate[]; diagnostics: StrategyDiagnostic[];
} {
  const diagnostic = (reason: string): { candidates: StrategyCandidate[]; diagnostics: StrategyDiagnostic[] } => ({
    candidates: [], diagnostics: [{ observationId: observation?.id ?? '', strategyId: 'ALL', status: 'HELD', reason }],
  });
  if (!options || !Array.isArray(options.tracks) || !options.tracks.length ||
      new Set(options.tracks).size !== options.tracks.length || options.tracks.some(t => !Object.hasOwn(frames, t)) ||
      options.swingHoldBars !== undefined && ![48, 72].includes(options.swingHoldBars)) return diagnostic('STRATEGY_TRACK_POLICY_INVALID');
  const problem = observationProblem(observation, options.now);
  if (problem) return diagnostic(problem);
  const selectedTracks = options.tracks as readonly StrategyTrack[];
  const track = selectedTracks.find(t => frames[t] === observation.frame);
  if (!track) return diagnostic('STRATEGY_TRACK_NOT_SELECTED');
  if (options.now >= observation.closedAt + Math.min(widths[observation.frame as StrategyFrame], 300_000))
    return diagnostic('STRATEGY_ENTRY_EXPIRED');
  const atr = observedAtr(observation.bars), candidates: StrategyCandidate[] = [], diagnostics: StrategyDiagnostic[] = [];
  const extended=track!=='SCALP';
  const detectors: Readonly<Record<typeof STRATEGY_FAMILIES[number], (bars: readonly Bar[], atr: number) => Proposal | null>> = {
    TREND_PULLBACK: (bars,range)=>
      (options.rankedVip&&observation.channel==='vip_forex_gold'&&observation.source==='BYBIT_LINEAR_KLINES'&&
       observation.provider==='BYBIT'&&observation.symbol===observation.sourceSymbol
       ?nativeFxPullback(bars,range,observation.sourceSymbol,track):null)??trendPullback(bars,range)??firstMeanReclaim(bars,range)??
      ((track==='INTRADAY'&&observation.channel==='vip_crypto'||options.rankedVip)?valueRetest(bars,range):null)??
      (track==='SCALP'&&observation.channel==='vip_crypto'?earlyScalpPullback(bars,range):null),
    BREAKOUT_RETEST: (bars,range)=>
      (options.rankedVip&&observation.channel==='vip_forex_gold'&&observation.source==='BYBIT_LINEAR_KLINES'&&
       observation.provider==='BYBIT'&&observation.symbol===observation.sourceSymbol
       ?nativePivotRetest(bars,range,observation.sourceSymbol,track):null)??breakoutRetest(bars,range,extended)??
      (track==='SWING'&&observation.channel==='vip_crypto'||options.rankedVip&&extended&&observation.channel==='vip_forex_gold'
       ?channelRetest(bars,range):null),
    FAILED_BREAKOUT: (bars,range)=>options.rankedVip?delayedReclaim(bars,range,true):failedBreakout(bars,range)??delayedReclaim(bars,range),
  };
  for (const family of STRATEGY_FAMILIES) {
    const primary = detectors[family](observation.bars, atr);
    const standard = family==='TREND_PULLBACK'&&track==='SWING'&&observation.channel==='vip_crypto'&&
      observation.source==='BYBIT_LINEAR_KLINES'&&observation.provider==='BYBIT'
      ?swingPullback(primary,observation.bars,atr):primary;
    const referenceEntry = observation.bars.at(-1)!.close;
    const build = (proposal: Proposal): StrategyCandidate => {
      const timeframe = observation.frame as StrategyFrame;
      const id = ['strategy-gpt', STRATEGY_CANDIDATE_VERSION, family, observation.id, proposal.side, track].join(':');
      return Object.freeze({
        id, strategyId: family, version: STRATEGY_CANDIDATE_VERSION, observationId: observation.id,
        market: observation.channel === 'vip_crypto' ? 'crypto' : 'forex', symbol: observation.symbol, sourceSymbol: observation.sourceSymbol,
        timeframe, track, side: proposal.side,
        source: Object.freeze({ source: observation.source, provider: observation.provider, identity: observation.identity, priceBasis: observation.priceBasis }),
        confirmedAt: observation.closedAt, referenceEntry, confirmationBoundary: proposal.boundary, stop: proposal.stop,
        tp1: proposal.target, tp2: proposal.target,
        management: Object.freeze({ kind: 'FULL_TARGET', tp1Fraction: 1, breakEvenAfterTp1: false }),
        atr, maxHoldBars: track === 'SCALP' ? 12 : track === 'INTRADAY' ? 16 : options.swingHoldBars ?? 48,
        // Repeated reads of this candle never restart its entry window.
        entryExpiresAt: observation.closedAt + Math.min(widths[timeframe], 300_000),
        setupFamily: family, thesis: proposal.thesis,
        invalidationReason: 'The original structural stop, loss of the confirmation boundary, or expiry invalidates a new entry.',
        evidence: Object.freeze({ ...proposal.evidence, sourceClose: observation.closedAt, atr, levelsChangedForEligibility: false }),
      });
    };
    const proposal = options.rankedVip && observation.channel==='vip_crypto' &&
      observation.source==='BYBIT_LINEAR_KLINES' && observation.provider==='BYBIT'
      ? cryptoVipEntry(family,track,standard,observation.bars,atr,build) : standard;
    if (!proposal) {
      diagnostics.push({ observationId: observation.id, strategyId: family, status: 'NO_SETUP', reason: 'STRATEGY_CLOSED_PATTERN_ABSENT' });
      continue;
    }
    const direction = sign(proposal.side);
    if (![proposal.boundary, proposal.stop, proposal.target].every(positive) ||
        direction * (referenceEntry - proposal.stop) <= 0 || direction * (proposal.target - referenceEntry) <= 0) {
      diagnostics.push({ observationId: observation.id, strategyId: family, status: 'HELD', reason: 'STRATEGY_ORIGINAL_LEVELS_NO_ROOM' });
      continue;
    }
    const candidate=build(proposal);
    candidates.push(candidate);
    diagnostics.push({ observationId: observation.id, strategyId: family, status: 'CANDIDATE', reason: 'STRATEGY_CLOSED_PATTERN_CONFIRMED', candidateId: candidate.id });
  }
  return { candidates, diagnostics };
}

/** Fingerprint the whole immutable proposal, not merely a symbol/candle key. */
export async function strategyCandidateHash(candidate: StrategyCandidate): Promise<string> {
  return aiOpportunityHash(candidate);
}

function emptyAdmission(reason: string): StrategyAdmission {
  return { eligible: false, reasons: [reason], entryPrice: null, entryLow: null, entryHigh: null,
    grossRewardR: null, netRewardR: null, spreadBps: null, modeledCostPerUnit: null, costEvidenceId: null, evidence: null };
}

export function validateStrategyCandidate(candidate: unknown): asserts candidate is StrategyCandidate {
  const c = candidate as StrategyCandidate;
  if (!c || typeof c !== 'object' || !OWNER_REVIEW_IDS.includes(c.strategyId) ||
      (ownerMethod(c.strategyId)&&(!appliesTo(c.strategyId,c.track,c.sourceSymbol,c.market)||
       c.source?.source!=='BYBIT_LINEAR_KLINES'||c.source?.provider!=='BYBIT'||
       c.evidence?.ownerTrial!=='vip-demo/v1'||c.evidence.trigger!==c.strategyId||c.evidence.spacingModel!=='lab-structure/v1')) || c.version !== STRATEGY_CANDIDATE_VERSION ||
      typeof c.observationId !== 'string' || !c.observationId || !['crypto', 'forex'].includes(c.market) ||
      typeof c.symbol !== 'string' || !c.symbol || typeof c.sourceSymbol !== 'string' || !c.sourceSymbol ||
      !Object.hasOwn(frames, c.track) || frames[c.track] !== c.timeframe || !['buy', 'sell'].includes(c.side) ||
      c.id !== ['strategy-gpt', c.version, c.strategyId, c.observationId, c.side, c.track].join(':') ||
      !c.source || !['BYBIT_LINEAR_KLINES', 'BINANCE_SPOT_KLINES', 'BINANCE_USDM_KLINES', 'SIGNAL_FOREX_READER'].includes(c.source.source) ||
      !c.source.provider || !c.source.identity || !c.source.priceBasis ||
      ![c.referenceEntry, c.confirmationBoundary, c.stop, c.tp1, c.tp2, c.atr].every(positive) ||
      sign(c.side) * (c.referenceEntry - c.confirmationBoundary) <= 0 || sign(c.side) * (c.referenceEntry - c.stop) <= 0 ||
      sign(c.side) * (c.tp1 - c.referenceEntry) <= 0 || c.tp1 !== c.tp2 ||
      c.management?.kind !== 'FULL_TARGET' || c.management.tp1Fraction !== 1 || c.management.breakEvenAfterTp1 !== false ||
      !Number.isSafeInteger(c.confirmedAt) || c.confirmedAt % widths[c.timeframe] !== 0 ||
      !Number.isSafeInteger(c.entryExpiresAt) || c.entryExpiresAt <= c.confirmedAt || c.entryExpiresAt > c.confirmedAt + 300_000 ||
      (c.track === 'SCALP' ? ![12,24].includes(c.maxHoldBars) : c.track === 'INTRADAY' ? ![16,24].includes(c.maxHoldBars) : ![48, 72].includes(c.maxHoldBars)) ||
      c.setupFamily !== c.strategyId || typeof c.thesis !== 'string' || !c.thesis || typeof c.invalidationReason !== 'string' || !c.invalidationReason ||
      !c.evidence || c.evidence.sourceClose !== c.confirmedAt || c.evidence.levelsChangedForEligibility !== false)
    throw Error('STRATEGY_CANDIDATE_INVALID');
}

/** A fresh quote cannot repair an invalid proposal or change its stop/target.
 * The permitted adverse entry is derived from remaining payoff after the actual
 * supplied spread and explicit reserves, then bounded by observed volatility. */
export function admitStrategyCandidate(candidate: StrategyCandidate, quote: StrategyQuote,
  policy: StrategyAdmissionPolicy, now: number): StrategyAdmission {
  try { validateStrategyCandidate(candidate); } catch { return emptyAdmission('STRATEGY_CANDIDATE_INVALID'); }
  if (!policy || ![policy.roundTripFeeBps, policy.slippageBps, policy.fundingBps].every(n => finite(n) && n >= 0 && n <= 1000) ||
      !finite(policy.spreadReserveFraction) || policy.spreadReserveFraction < 0 || policy.spreadReserveFraction > 1 ||
      !positive(policy.minimumNetRewardR) || policy.minimumNetRewardR > 10 || !positive(policy.maximumSpreadBps) ||
      !positive(policy.maximumAdverseAtr) || policy.maximumAdverseAtr > 4 || !Number.isSafeInteger(policy.quoteMaxAgeMs) ||
      policy.quoteMaxAgeMs < 1 || policy.quoteMaxAgeMs > 60_000 || !policy.costEvidenceId?.trim())
    return emptyAdmission('STRATEGY_COST_POLICY_REQUIRED');
  if (!finite(now) || !finite(candidate.confirmedAt) || !finite(candidate.entryExpiresAt) ||
      candidate.confirmedAt > now || candidate.entryExpiresAt <= now)
    return emptyAdmission('STRATEGY_ENTRY_EXPIRED');
  if (!quote || quote.sourceSymbol !== candidate.sourceSymbol || quote.provider !== candidate.source.provider ||
      quote.identity !== candidate.source.identity || quote.priceBasis !== candidate.source.priceBasis)
    return emptyAdmission('STRATEGY_QUOTE_SOURCE_MISMATCH');
  if (![quote.bid, quote.ask, quote.tickSize].every(positive) || quote.ask < quote.bid || !Number.isSafeInteger(quote.observedAt) ||
      quote.observedAt < candidate.confirmedAt || quote.observedAt > now || now - quote.observedAt > policy.quoteMaxAgeMs)
    return emptyAdmission('STRATEGY_FRESH_QUOTE_REQUIRED');
  const direction = sign(candidate.side), entry = direction === 1 ? quote.ask : quote.bid;
  const observedSpread = quote.ask - quote.bid, spreadBps = observedSpread / quote.bid * 10_000;
  const spread = observedSpread * policy.spreadReserveFraction;
  const reserveFraction = (policy.roundTripFeeBps + policy.slippageBps + policy.fundingBps) / 10_000;
  const cost = spread + entry * reserveFraction, risk = direction * (entry - candidate.stop), reward = direction * (candidate.tp1 - entry);
  const net = (reward - cost) / (risk + cost), reasons: string[] = [];
  if (spreadBps > policy.maximumSpreadBps) reasons.push('STRATEGY_SPREAD_LIMIT');
  if (direction * (entry - candidate.confirmationBoundary) <= 0) reasons.push('STRATEGY_CONFIRMATION_LOST');
  if (risk <= 0 || reward <= 0) reasons.push('STRATEGY_ENTRY_BRACKET_INVALID');
  if (direction * (entry - candidate.referenceEntry) > policy.maximumAdverseAtr * candidate.atr) reasons.push('STRATEGY_ADVERSE_ENTRY_LIMIT');
  if (risk > 0 && reward > 0 && net + 1e-10 < policy.minimumNetRewardR) reasons.push('STRATEGY_NET_REWARD_LIMIT');
  // Solve reward - costs >= minimumR * (risk + costs) without assuming
  // costs stay fixed as the entry price changes. Levels remain untouched.
  const required = policy.minimumNetRewardR;
  const denominator = (1 + required) * (direction + reserveFraction);
  const limit = (direction * (candidate.tp1 + required * candidate.stop) - (1 + required) * spread) / denominator;
  const adverseLimit = candidate.referenceEntry + direction * policy.maximumAdverseAtr * candidate.atr;
  const above = (price: number) => (Math.floor(tickUnits(price, quote.tickSize)) + 1) * quote.tickSize;
  const below = (price: number) => (Math.ceil(tickUnits(price, quote.tickSize)) - 1) * quote.tickSize;
  const ceil = (price: number) => Math.ceil(tickUnits(price, quote.tickSize)) * quote.tickSize;
  const floor = (price: number) => Math.floor(tickUnits(price, quote.tickSize)) * quote.tickSize;
  const entryLow = direction === 1 ? above(Math.max(candidate.stop, candidate.confirmationBoundary))
    : ceil(Math.max(above(candidate.tp1), limit, adverseLimit));
  const entryHigh = direction === 1 ? floor(Math.min(below(candidate.tp1), limit, adverseLimit))
    : below(Math.min(candidate.stop, candidate.confirmationBoundary));
  if (!Number.isFinite(limit) || !(entryLow <= entryHigh)) reasons.push('STRATEGY_NO_ECONOMIC_ENTRY_RANGE');
  else if (entry < entryLow - quote.tickSize * 1e-8 || entry > entryHigh + quote.tickSize * 1e-8)
    reasons.push('STRATEGY_OUTSIDE_ENTRY_RANGE');
  return { eligible: reasons.length === 0, reasons, entryPrice: entry, entryLow, entryHigh,
    grossRewardR: risk > 0 ? reward / risk : null, netRewardR: risk + cost > 0 ? net : null,
    spreadBps, modeledCostPerUnit: cost, costEvidenceId: policy.costEvidenceId,
    evidence: Object.freeze({ schema: 'strategy-candidate-admission/v1', candidateId: candidate.id,
      observationId: candidate.observationId, evaluatedAt: now, source: Object.freeze({ ...candidate.source }),
      quote: Object.freeze({ ...quote }), policy: Object.freeze({ ...policy }), levelsChangedForEligibility: false }) };
}
