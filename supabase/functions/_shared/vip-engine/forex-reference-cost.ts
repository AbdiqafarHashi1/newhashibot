import { forexCarryUnits } from '../vip-forex-subscriber.ts';
import type { Bar } from './types.ts';

// Rounded up from the Feb–Mar development M15 London-window 95th percentiles in
// commercial-C-20261209/qualification.json. A modeled chart reserve, denominated in bps.
const spreadBps: Record<string, number> = {
  EURUSD: 0, GBPUSD: 0, AUDUSD: 0, USDCAD: 0, USDJPY: 0,
  EURJPY: .221, GBPJPY: .236, XAUUSD: .314, XAGUSD: 3.655,
  USDCHF: .261, NZDUSD: .689, EURGBP: .348, AUDJPY: .185, GBPCHF: .769,
};
export const forexChartCostVersion = 'fx-chart-cost-v1';

export function forexChartCost(symbol: string, entry: number, exit: number, opened: number, closed: number,
  conversion: readonly Bar[] | ((symbol: string) => readonly Bar[])) {
  if (!(symbol in spreadBps) || !(entry > 0 && exit > 0 && closed >= opened)) return;
  const rate = (price: number, at: number) => {
    if (symbol.endsWith('USD')) return 1;
    if (symbol.startsWith('USD')) return price;
    const currency = symbol.slice(3);
    const pair = currency === 'GBP' ? 'GBPUSD' : 'USD' + currency;
    // The older array-only caller supplies USDJPY. Never reuse that rate for GBP or CHF.
    const bars = typeof conversion === 'function' ? conversion(pair) : pair === 'USDJPY' ? conversion : [];
    const bar = bars.findLast(b => b.at === at);
    return bar && Number.isFinite(bar.close) && bar.close > 0 ? (currency === 'GBP' ? 1 / bar.close : bar.close) : undefined;
  };
  const startRate = rate(entry, opened), endRate = rate(exit, closed);
  if (startRate === undefined || endRate === undefined) return;
  const contract = symbol === 'XAUUSD' ? 100 : symbol === 'XAGUSD' ? 5000 : 100000;
  const fees = 3.5 * (startRate + endRate) / contract;
  const slip = symbol === 'XAUUSD' ? .04 : .5 * (entry + exit) / 10000;
  const carry = entry * forexCarryUnits(opened, closed) * .0001;
  return Math.max(entry, exit) * spreadBps[symbol] / 10000 + slip + fees + carry;
}
