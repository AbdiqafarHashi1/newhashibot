import type {StrategyCandidate, StrategyTrack} from './strategy-gpt-candidates.ts';
import type {Bar} from './vip-engine/types.ts';

// Units of the signal's own timeframe. These are forward-test parameters,
// never inferred from a future high/low or increased to fit a reward rule.
const policy:Record<StrategyTrack,{floor:number;pad:number;window:number}>={
 SCALP:{floor:0.8,pad:0.12,window:12},
 INTRADAY:{floor:1.25,pad:0.22,window:16},
 SWING:{floor:1.75,pad:0.32,window:24},
};
const quantile=(values:number[],q:number)=>values.sort((a,b)=>a-b)[Math.ceil(values.length*q)-1];

/** Space the original invalidation before pricing. Preserve the measured
 * breakout projection or observed opposing level, even if it now fails. */
export function spaceCryptoSetup(c:StrategyCandidate,bars:readonly Bar[]):StrategyCandidate{
 if(c.source.source!=='BYBIT_LINEAR_KLINES'||(c.market!=='crypto'&&
    !['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'].includes(c.sourceSymbol)))return c;
 const {stop,evidence}=structuralStop(c,bars);
 return Object.freeze({...c,stop,evidence:Object.freeze({...c.evidence,...evidence}),
  invalidationReason:'Stop beyond the setup structure with a volatility buffer. A lost confirmation or expiry prevents a new entry.'});
}

/** Shared pre-quote geometry. The FX pullback detector uses exactly the
 * same volatility floor and wick buffer as the final published proposal. */
export function structuralStop(c:Pick<StrategyCandidate,'market'|'track'|'strategyId'|'atr'|'stop'|
 'referenceEntry'|'confirmedAt'|'side'|'confirmationBoundary'|'evidence'>,bars:readonly Bar[]){
 const {floor,pad,window}=policy[c.track],d=c.side==='buy'?1:-1;
 const rows=bars.slice(-window),entry=c.referenceEntry;
 if(rows.length!==window||rows.at(-1)?.at!==c.confirmedAt||rows.at(-1)?.close!==entry)
  throw Error('STRATEGY_SPACING_HISTORY_REQUIRED');
 const typical=Math.max(c.atr,quantile(rows.map(b=>b.high-b.low),0.5));
 const wick=quantile(rows.map(b=>d===1?Math.min(b.open,b.close)-b.low:b.high-Math.max(b.open,b.close)),0.75);
 const buffer=Math.max(typical*pad,wick*0.5);
 // The detector already placed 0.1 ATR behind the pullback or sweep.
 // A breakout also needs room on the far side of its broken range.
 const structure=c.stop+d*0.1*c.atr;
 const anchor=c.strategyId==='BREAKOUT_RETEST'?d*Math.min(d*structure,d*c.confirmationBoundary):structure;
 // This additional setup alone uses its completed, rolling 15m range.
 // Decide once from the bars before any bid, ask, cost or model verdict.
 const rolling=c.market==='crypto'&&c.track==='SCALP'&&c.evidence.trigger==='EARLY_SCALP_PULLBACK'
  ?Number(c.evidence.rolling15mRange):0;
 const distance=Math.max(d*(entry-c.stop),typical*floor,d*(entry-anchor)+buffer,rolling);
 const stop=Number((entry-d*distance).toPrecision(14));
 if(!(stop>0&&Number.isFinite(stop)))throw Error('STRATEGY_SPACING_INVALID');
 return {stop,evidence:{spacingModel:'range-wick/v1',originalStop:c.stop,
   structure:anchor,rangeUnit:typical,adverseWick:wick,minimumRangeUnits:floor,wickBuffer:buffer}};
}

// Freeze one exchange-valid price before costing, publication and monitoring.
// Round away from entry so rounding cannot turn a failed setup into a pass.
export function alignStrategyStop(c:StrategyCandidate,tick:number):StrategyCandidate{
 if(c.evidence.spacingModel!=='range-wick/v1'&&c.evidence.spacingModel!=='lab-structure/v1')return c;
 const raw=c.stop/tick,near=Math.round(raw);
 if(!(tick>0&&Number.isSafeInteger(near)))throw Error('STRATEGY_SPACING_TICK_REQUIRED');
 const units=Math.abs(raw-near)<1e-8?near:c.side==='buy'?Math.floor(raw):Math.ceil(raw);
 const stop=Number((units*tick).toPrecision(14));
 if(!(stop>0&&Number.isFinite(stop)))throw Error('STRATEGY_SPACING_INVALID');
 return Object.freeze({...c,stop,evidence:Object.freeze({...c.evidence,stopTick:tick})});
}
