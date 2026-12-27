import type {Bar} from './vip-engine/types.ts';
import type {StrategyCandidate, StrategyFrame} from './strategy-gpt-candidates.ts';

const hour = 3_600_000;
const steps = {'5m': hour / 12, '15m': hour / 4, '1h': hour} as const;
export const blockHours = {'5m': 1, '15m': 4, '1h': 4} as const;

/** UTC-aligned, right-closed candles. Never include a partial block, use a
 * previous block as current, or bridge a weekend or a missing observation. */
export function completedBlocks(bars: readonly Bar[], frame: StrategyFrame) {
  const width = blockHours[frame] * hour, step = steps[frame];
  const count = width / step;
  const result: {at:number; open:number; high:number; low:number; close:number}[] = [];
  if (!bars.length || !count) return result;
  let end = Math.floor(bars.at(-1)!.at / width) * width;
  let cursor = bars.length - 1;
  while (cursor >= 0 && !(bars[cursor].at <= end)) cursor--;
  while (cursor >= count - 1 && result.length < 6) {
    const rows = bars.slice(cursor - count + 1, cursor + 1);
    if (rows.some((b, i) => b.at !== end - (count - 1 - i) * step ||
        ![b.open,b.high,b.low,b.close].every(n => Number.isFinite(n) && n > 0) ||
        b.low > Math.min(b.open,b.close) || b.high < Math.max(b.open,b.close))) break;
    result.unshift({at:end, open:rows[0].open, high:Math.max(...rows.map(b=>b.high)),
      low:Math.min(...rows.map(b=>b.low)), close:rows.at(-1)!.close});
    end -= width;
    cursor -= count;
  }
  return result;
}

type FrameBar = {at:number; open:number; high:number; low:number; close:number};
type Tape = {
  blockHours: 1 | 4;
  blocks: FrameBar[];
  atrBps: number;
  reserveBps: number | null;
  efficiency12: number;
  valueGapAtr: number | null;
};

export const nativeFeesBps = 11, nativeSlippageBps = 5;
const rounded = (v:number) => Math.round(v*1000)/1000;
export function trackEvidence(bars: readonly Bar[], frame: StrategyFrame, atr:number, native:boolean):Tape {
  const last=bars.at(-1)!, path=bars.slice(-13);
  const distance=path.slice(1).reduce((n,b,i)=>n+Math.abs(b.close-path[i].close),0);
  // Approximation from bar typical prices. No imputation from price alone.
  const prior=bars.slice(-25,-1);
  const volume=prior.every(b=>b.volume>0) ? prior.reduce((n,b)=>n+b.volume,0) : 0;
  const value=volume ? prior.reduce((n,b)=>n+b.volume*(b.high+b.low+b.close)/3,0)/volume : null;
  return {
    blockHours:blockHours[frame],blocks:completedBlocks(bars,frame),
    atrBps:rounded(10000*atr/last.close),reserveBps:native?nativeFeesBps+nativeSlippageBps:null,
    efficiency12:distance?rounded((last.close-path[0].close)/distance):0,
    valueGapAtr:value===null?null:rounded((last.close-value)/atr),
  };
}

export function validTape(t:Tape, frame:StrategyFrame, at:number, native:boolean, atr:number, close:number) {
  if (!t || Object.keys(t).sort().join(' ')!=='atrBps blockHours blocks efficiency12 reserveBps valueGapAtr' ||
      !Object.hasOwn(blockHours,frame) || t.blockHours!==blockHours[frame] ||
      !Number.isFinite(t.atrBps) || t.atrBps!==rounded(10000*atr/close) ||
      t.reserveBps!==(native?nativeFeesBps+nativeSlippageBps:null) ||
      !(Number.isFinite(t.efficiency12)&&Math.abs(t.efficiency12)<=1) ||
      !(t.valueGapAtr===null||Number.isFinite(t.valueGapAtr)) ||
      !Array.isArray(t.blocks) || t.blocks.length>6)return false;
  const width=t.blockHours*hour, end=Math.floor(at/width)*width;
  return t.blocks.every((b,i)=>b && Object.keys(b).sort().join(' ')==='at close high low open' &&
    b.at===end-(t.blocks.length-1-i)*width && (b.at!==at||b.close===close) &&
    [b.open,b.high,b.low,b.close].every(p=>Number.isFinite(p)&&p>0) &&
    b.high>=Math.max(b.open,b.close) && b.low<=Math.min(b.open,b.close));
}

/** Ordering only. How much room remains for spread and funding at the
 * reference close? 1R net requires reward >= risk + 2*cost. A crypto
 * scalp additionally requires risk >= 2*cost. Never issue an approval here. */
export function costHeadroomBps(c: Pick<StrategyCandidate,'source'|'market'|'referenceEntry'|'stop'|'tp1'|'track'|'side'> & {sourceSymbol?:string}) {
  if(c.source.source!=='BYBIT_LINEAR_KLINES')return 0;
  const d=c.side==='buy'?1:-1;
  const risk=d*(c.referenceEntry-c.stop),reward=d*(c.tp1-c.referenceEntry);
  const minimum=c.market==='forex'&&c.sourceSymbol==='XAUUSDT'?1.25:1;
  const ceiling=(reward-minimum*risk)/(1+minimum);
  const capacity=c.market==='crypto'&&c.track==='SCALP'?Math.min(ceiling,risk/2):
    c.market==='crypto'&&c.track==='INTRADAY'?Math.min(ceiling,risk):ceiling;
  return capacity/c.referenceEntry*10000-nativeFeesBps-nativeSlippageBps;
}
