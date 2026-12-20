import {intradayPressure,validPressure} from './intraday-pressure.ts';
import {trackEvidence,validTape,blockHours} from './strategy-blocks.ts';
import type {StrategyFrame} from './strategy-gpt-candidates.ts';
import type {ScannerObservation} from './scanner-observation.ts';

// Each row follows canonical observation order. Measure the prior channel
// without the trigger bar. Changes and wicks use this asset and frame's ATR.
export const holdBars={SCALP:12,INTRADAY:16,SWING:48} as const;
export type Structure = ReturnType<typeof measureStructure>;
export function measureStructure(o:ScannerObservation){
 const bars=o.bars, last=bars.at(-1)!, atr=o.facts.atr14, base=bars.slice(-21,-1);
 const hi=Math.max(...base.map(b=>b.high)),lo=Math.min(...base.map(b=>b.low));
 const ratio=(n:number)=>Math.round(n/atr*1000)/1000;
 const span=last.high-last.low,pressure=intradayPressure(o);
 return {
  ...(pressure?{pressure:{...pressure,above:+pressure.above.toFixed(4),below:+pressure.below.toFixed(4)}}:{}),
  ...(Object.hasOwn(blockHours,o.frame)?{tape:trackEvidence(bars,o.frame as StrategyFrame,atr,o.source==='BYBIT_LINEAR_KLINES')}:{}),
  change4:ratio(last.close-bars.at(-5)!.close),change24:ratio(last.close-bars.at(-25)!.close),
  roomUp:ratio(hi-last.close),roomDown:ratio(last.close-lo),
  upperWick:ratio(last.high-Math.max(last.open,last.close)),
  lowerWick:ratio(Math.min(last.open,last.close)-last.low),
  closeFraction:span>0?Math.round((last.close-last.low)/span*1000)/1000:0.5,
  sweptLow:last.low<lo&&last.close>lo,sweptHigh:last.high>hi&&last.close<hi
 };
}
export function validStructure(s:Structure,o?:Pick<ScannerObservation,"frame"|"closedAt"|"source"|"facts">){
 return s&&typeof s==="object"&&Object.keys(s).sort().join(' ')===('change24 change4 closeFraction lowerWick '+('pressure' in s?'pressure ':'')+'roomDown roomUp sweptHigh sweptLow '+('tape' in s?'tape ':'')+'upperWick')
  && (!('pressure' in s)||(o?.frame==='15m'&&!!s.pressure&&validPressure(s.pressure)))
  && (!('tape' in s)||(!!o?.facts && !!s.tape && validTape(s.tape,o.frame as StrategyFrame,o.closedAt,o.source==='BYBIT_LINEAR_KLINES',o.facts.atr14,o.facts.lastClose)))
  && typeof s.sweptLow==='boolean'&&typeof s.sweptHigh==='boolean'
  && [s.change4,s.change24,s.roomUp,s.roomDown,s.upperWick,s.lowerWick,s.closeFraction].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)
  && s.lowerWick>=0&&s.upperWick>=0&&s.closeFraction>=0&&s.closeFraction<=1;
}
