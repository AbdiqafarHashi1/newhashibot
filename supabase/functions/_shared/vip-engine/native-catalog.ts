import { externalSpotRules, type ExternalSpotId } from './published-spot-rules.ts';

export const NATIVE_VERSION = '1.0.0';
export const nativeSpotSymbols = ['BTCUSDT','ETHUSDT','SOLUSDT','PEPEUSDT','XRPUSDT','DOGEUSDT','SUIUSDT','ADAUSDT','AAVEUSDT','TAOUSDT','BNBUSDT','LINKUSDT','AVAXUSDT','LTCUSDT','BCHUSDT'] as const;
export type NativeSpec = {label:string; venue:'SPOT'|'FX_BID'; frame:'5m'|'15m'|'1h'|'4h'; symbols:readonly string[];
  track:'SCALP'|'INTRADAY'|'SWING'; hold:string; source?:ExternalSpotId; warmup:number};
const tracks:Record<ExternalSpotId,NativeSpec['track']> = {UniversalMACD:'SWING',PowerTower:'INTRADAY',ADXMomentum:'INTRADAY',Supertrend:'SWING',MultiMa:'SWING',ReinforcedAverageStrategy:'SWING'};
export const nativeSignalCatalog:Readonly<Record<string,NativeSpec>> = Object.freeze({
  ...Object.fromEntries(Object.entries(externalSpotRules).map(([id,p])=>['EXT-SPOT-'+id,{
    label:id,venue:'SPOT' as const,frame:p.frame,symbols:nativeSpotSymbols,track:tracks[id as ExternalSpotId],
    hold:'Native ROI / indicator exit; duration varies',source:id as ExternalSpotId,warmup:p.minBars}])),
  'FX-EXT-GOLD-MOMENTUM':{label:'Archived Gold M5 momentum',venue:'FX_BID',frame:'5m',symbols:['XAUUSD'],track:'INTRADAY',hold:'Until 2R target or protective stop',warmup:55},
  'FX-EXT-GOLD-VWAP':{label:'Archived Gold VWAP MACD',venue:'FX_BID',frame:'15m',symbols:['XAUUSD'],track:'SCALP',hold:'Up to 60 minutes',warmup:200},
  'FX-EXT-GOLD-SBR':{label:'Archived Gold structural retest',venue:'FX_BID',frame:'15m',symbols:['XAUUSD'],track:'INTRADAY',hold:'Until 2.5R target or protective stop',warmup:55},
  'FX-EXT-STOCH':{label:'Gold stochastic pullback',venue:'FX_BID',frame:'15m',symbols:['XAUUSD'],track:'INTRADAY',hold:'Until the structural stop or 2R target',warmup:75},
  'FX-EXT-LONDON':{label:'USDJPY Asian-range breakout',venue:'FX_BID',frame:'15m',symbols:['USDJPY'],track:'INTRADAY',hold:'Up to 6 hours, or stop',warmup:55},
  'FX-EXT-LONDON-M5':{label:'USDJPY London breakout M5',venue:'FX_BID',frame:'5m',symbols:['USDJPY'],track:'INTRADAY',hold:'Up to 6 hours, or stop',warmup:100},
  'FX-EXT-SR-RETEST':{label:'M15 support/resistance retest',venue:'FX_BID',frame:'15m',symbols:['GBPUSD','EURUSD','USDJPY','AUDUSD'],track:'INTRADAY',hold:'Until the 1R target or structural stop',warmup:100},
});
export function nativeSpec(id:string):NativeSpec|undefined {
  return Object.hasOwn(nativeSignalCatalog,id)?nativeSignalCatalog[id]:undefined;
}
export function nativeKey(id:string,symbol:string){return id+':'+symbol;}
