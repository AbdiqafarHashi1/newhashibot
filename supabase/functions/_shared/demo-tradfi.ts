// The scanner's four exact linear instruments. An instrument match does not
// confer account or venue permission. No CFD, proxy or FX-to-spot conversion.
import {BYBIT_TRADFI,BYBIT_SOURCE,BYBIT_IDENTITY,BYBIT_BASIS} from './bybit-opportunity-market.ts';
type Ref={market:string;symbol:string;sourceSymbol:string;origin:string;
 source:{provider:string;source:string;instrumentType:string;identity:string;priceBasis:string}};
export function isSignalTradFi(p:Ref){
 return p.market==='forex'&&p.origin==='STRATEGY_GPT'&&BYBIT_TRADFI.includes(p.symbol)&&p.symbol===p.sourceSymbol&&
   p.source?.provider==='BYBIT'&&p.source.source===BYBIT_SOURCE&&p.source.instrumentType==='USDT_PERPETUAL'&&
   p.source.identity===BYBIT_IDENTITY&&p.source.priceBasis===BYBIT_BASIS;
}
