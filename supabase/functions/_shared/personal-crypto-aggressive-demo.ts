export const CRYPTO_AGGRESSIVE_PULLBACK = 'crypto.launch-trend-pullback-48-1.5-5';
export const CRYPTO_AGGRESSIVE_CONTINUATION = 'crypto.m1-swing-continuation-4h-v1';

export function personalCryptoAggressiveDemoLimits(provider:string, environment:string, mode?:string) {
  const venue=provider.toUpperCase();
  if (mode!=='PERSONAL' || !((venue==='BINANCE' && environment==='testnet') ||
      (venue==='BYBIT' && environment==='demo'))) return null;
  return {
    personalRiskProfile:'GROWTH_2PCT' as const,
    concurrentCryptoGuard:true,
    maxLeverage:10,
    maxConcurrentPositions:1,
    maxDailyDrawdownPct:6,
    maxTotalDrawdownPct:20,
    maxCorrelatedRiskPct:4.5,
    allowedSymbols:['BTCUSDT','ETHUSDT','SOLUSDT'],
  };
}

export function personalCryptoAggressiveDemoLineups(provider:string,environment:string,mode:string,released:readonly string[]) {
  if (!personalCryptoAggressiveDemoLimits(provider,environment,mode) ||
      !released.includes(CRYPTO_AGGRESSIVE_PULLBACK)) return [];
  const primary={id:'crypto-aggressive-pullback-demo',label:'Crypto Aggressive Demo · 4h pullback',
                 ids:[CRYPTO_AGGRESSIVE_PULLBACK]};
  if (!released.includes(CRYPTO_AGGRESSIVE_CONTINUATION)) return [primary];
  return [{id:'crypto-aggressive-swing-demo',label:'Crypto Aggressive Demo · 4h swing pair',
           ids:[CRYPTO_AGGRESSIVE_PULLBACK,CRYPTO_AGGRESSIVE_CONTINUATION]},primary];
}
