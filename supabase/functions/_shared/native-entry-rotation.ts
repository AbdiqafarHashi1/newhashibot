import {rotationEntry} from './conditional-market.ts';
import {FOREX_WEEKEND_REASON,isForexWeekendClosed} from './forex-market-session.ts';

/** A legacy production plan still carries canonical market/asset identity. */
export function nativeEntryMarket(sourceMarket:'crypto'|'forex'|undefined,signalMarket:unknown,assetClass:unknown):'crypto'|'forex'|undefined{
 return sourceMarket??(signalMarket==='forex'||signalMarket==='metal'||assetClass==='FOREX'||assetClass==='GOLD'?'forex':undefined);
}

/** Final entry reauthorization uses the same FX week as discovery and admission.
 * Existing crypto/legacy rotation and position-management paths are unchanged. */
export function nativeEntryRotation(symbol:string,at:string|number,enabledMt5Crypto=false,sourceMarket?:'crypto'|'forex'):ReturnType<typeof rotationEntry>{
 if(sourceMarket!=='forex')return rotationEntry(symbol,at,enabledMt5Crypto,false,sourceMarket);
 const closed=isForexWeekendClosed('forex',typeof at==='number'?at:Date.parse(at));
 return {allowed:!closed,weekend:closed,riskMultiplier:1,reason:closed?FOREX_WEEKEND_REASON:null};
}
