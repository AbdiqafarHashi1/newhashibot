// Closed, named catalog. Research nominations and arbitrary strings cannot opt in.
import type {LabMethod} from './strategy-lab.ts';
import type {ShadowMethod} from './strategy-shadow.ts';
export type OwnerMethod=LabMethod|ShadowMethod;
type MethodFacts=readonly ['SCALP'|'INTRADAY'|'SWING','forex'|'gold'|'crypto'|'any',boolean];
// Track, instrument restriction and whether a reversal confirmation is required.
export const OWNER_METHODS={
 LIQUIDITY_SWEEP_REVERSAL:['SCALP','any',true],
 VWAP_RECLAIM:['SCALP','any',false],
 MOMENTUM_EXPANSION:['SCALP','any',false],
 FAILED_BREAKDOWN_RECOVERY:['SCALP','any',true],
 BOOK_SUPPORTED_REVERSAL:['SCALP','any',true],
 BREAKOUT_SUSTAINED_RETEST:['INTRADAY','any',false],
 OPENING_RANGE_BREAKOUT:['INTRADAY','any',false],
 TREND_PULLBACK_CONTINUATION:['INTRADAY','any',false],
 LIQUIDITY_SWEEP_CONTINUATION:['INTRADAY','any',false],
 SESSION_MOMENTUM:['INTRADAY','any',false],
 DAILY_TREND_CONTINUATION:['SWING','any',false],
 FOUR_HOUR_STRUCTURAL_REVERSAL:['SWING','any',true],
 MULTI_DAY_RANGE_BREAKOUT:['SWING','any',false],
 VOLATILITY_COMPRESSION_BREAKOUT:['SWING','any',false],
 HIGHER_TIMEFRAME_SUPPORT_REJECTION:['SWING','any',true],
 INSIDE_RANGE_BREAK:['SCALP','any',false],
 FX_OPEN_RECLAIM:['SCALP','forex',true],
 GOLD_SESSION_REJECTION:['SCALP','gold',true],
 SWEEP_CONFIRM_20:['INTRADAY','any',true],
 TREND_RESET:['INTRADAY','any',false],
 FX_SESSION_RETEST:['INTRADAY','forex',false],
 GOLD_SESSION_RETEST:['INTRADAY','gold',false],
 SWING_4H_RETEST:['SWING','any',false],
 FX_DAY_BREAK:['SWING','forex',false],
 GOLD_4H_RECLAIM:['SWING','gold',true],
 CRYPTO_TREND_PAUSE:['SWING','crypto',false],
} as const satisfies Record<OwnerMethod,MethodFacts>;
export const methodIds=Object.keys(OWNER_METHODS) as OwnerMethod[];
export function ownerMethod(x:unknown):x is OwnerMethod{
 return typeof x==='string'&&Object.hasOwn(OWNER_METHODS,x);
}
export function appliesTo(id:OwnerMethod,track:string,symbol:string,market:string){
 const [t,a]=OWNER_METHODS[id];
 const asset=symbol==='XAUUSDT'?'gold':['EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'].includes(symbol)?'forex':'crypto';
 return track===t&&(a==='any'||a===asset)&&market===(asset==='crypto'?'crypto':'forex');
}
export const ownerReversal=(x:unknown)=>ownerMethod(x)&&OWNER_METHODS[x][2];
export const methodLabel=(method:OwnerMethod)=>method.toLowerCase().split('_').map(s=>
 ['fx','vwap','4h'].includes(s)?s.toUpperCase():s.charAt(0).toUpperCase()+s.slice(1)).join(' ');
