// Broker analysis roster. Execution-account instrument permissions are configured separately.
export const FOREX_UNIVERSE = [
  'XAUUSD', 'XAGUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'GBPJPY', 'AUDUSD', 'USDCAD',
  'EURJPY', 'USDCHF', 'NZDUSD', 'EURGBP', 'AUDJPY', 'GBPCHF',
] as const;
export const VIP_FEED_SYMBOLS = new Set<string>([...FOREX_UNIVERSE, 'DXY']);
