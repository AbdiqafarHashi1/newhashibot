import { calculateActiveIndicators } from '../active-validation-runtime.ts';
import { evaluateMissionCrypto } from '../mission1-crypto-candidates.ts';
import { evaluateAltRelativeStrength, ALT_CANDIDATE_ID } from '../crypto-relative-strength.ts';
import { atr, high, low, mean, sign } from './indicators.ts';
import { WIDTH, type Bar, type Direction, type Market, type Strategy, type Timeframe } from './types.ts';

export type FixedOffer = { family: string; symbol: string; direction: Direction; at: number; entry: number;
  stop: number; target: number; frame: Timeframe; holdMinutes: number; reason: string };
const minute = 60_000;

export function compression(rows: readonly Bar[], at: number, side: number) {
  const data = rows.slice(-21), width = WIDTH['15m'];
  if (data.length !== 21 || data.some((b,i) => b.at !== at - (20-i)*width || !(b.volume > 0))) return;
  const before = data.slice(0,-1), box = before.slice(-4), b = data[20], a = atr(before);
  const top = high(box), bottom = low(box);
  if (!(a > 0 && top-bottom <= 1.5*a && (side === 1 ? b.close > top : b.close < bottom))) return;
  const stop = side === 1 ? bottom : top, risk = side*(b.close-stop);
  if (risk >= .75*a && risk <= 2.5*a) return stop;
}

export function cryptoFixedOffers(m: Market, at: number, enabled: (strategy: string, symbol: string) => boolean): FixedOffer[] {
  const offers: FixedOffer[] = [];
  const add = (family: string, direction: Direction, entry: number, stop: number, target: number, frame: Timeframe, holdMinutes: number, reason: string) => {
    if (Math.min(entry,stop,target)>0 && sign(direction)*(entry-stop)>0 && sign(direction)*(target-entry)>0)
      offers.push({ family, direction, symbol:m.symbol, at, entry, stop, target, frame, holdMinutes, reason });
  };
  for (const [family, frame, hold, source] of [
    ['swing_continuation','4h',144*60,m.h4Candles],
    [ALT_CANDIDATE_ID,'1h',24*60,m.altCandles],
  ] as const) {
    if (!source || !enabled(family,m.symbol) || at % WIDTH[frame]) continue;
    const ctx = { market:'crypto' as const, symbol:m.symbol, timeframe:family===ALT_CANDIDATE_ID?'15m':'4h',
      evaluated_at:new Date(at).toISOString(), indicators:calculateActiveIndicators(source), candles:source, reference_candles:m.btcAltCandles };
    const r = family===ALT_CANDIDATE_ID ? evaluateAltRelativeStrength(ctx) :
      evaluateMissionCrypto(ctx,'crypto.m1-swing-continuation-4h-v1');
    if (r.status==='candidate') add(family,r.direction==='buy'?'LONG':'SHORT',r.entry_low,r.stop_loss,r.tp2,frame,hold,r.reason);
  }
  if (enabled('CR-COMPRESSION',m.symbol)) for (const direction of ['LONG','SHORT'] as const) {
    const bars = m.bars['15m'] ?? [], side = sign(direction), stop = compression(bars,at,side);
    if (stop !== undefined) {
      const entry = bars.at(-1)!.close;
      add('CR-COMPRESSION',direction,entry,stop,entry+1.5*(entry-stop),'15m',45,'M15 closed beyond its compressed four-bar range.');
    }
  }
  return offers;
}

const fixed = (holdMinutes: number, targetR: number) => ({ holdMinutes, targetR, zoneR:.35, stop:'source' as const });
const direct: Pick<Strategy,'channel'|'triggerBars'|'confirm'> = {
  channel:'vip_forex_gold', triggerBars:1, confirm:(_c,s,age) => age===0 ? s.invalidation : undefined,
};
export const fxPractical: Strategy[] = [
  { ...direct, id:'FX-COMPRESSION', tf:'15m', regime:'COMPRESSION_BREAKOUT', signalMode:fixed(45,1.5),
    setup(c) {
      // Context is already oriented, so the same formula covers shorts.
      const stop = compression(c.rows,c.at,1);
      if (stop !== undefined) return {entry:c.b.close,level:c.b.close,invalidation:stop,rule:'M15 closed beyond the compressed four-bar range.'};
    } },
  { ...direct, id:'FX-H4-CHANNEL', tf:'4h', regime:'CHANNEL_BREAKOUT', signalMode:fixed(48*60,2),
    setup(c) {
      if (c.b.close > high(c.p.slice(-20))) return {entry:c.b.close,level:c.b.close,invalidation:c.b.close-2*c.atr,
        rule:'H4 closed outside the preceding 20-bar channel.'};
    } },
  { channel:'vip_forex_gold', id:'FX-H1-PULLBACK', tf:'1h', regime:'HOURLY_TREND_PULLBACK', fxPairsOnly:true,
    triggerBars:1, signalMode:fixed(240,.75),
    setup(c) {
      const f=pullbackFeatures(c.rows,WIDTH['1h']), prior=pullbackFeatures(c.p,WIDTH['1h']);
      if (!f || !londonLiquid(c.at) || !goldWatch(f,'pullback') ||
          prior && londonLiquid(c.at-WIDTH['1h']) && goldWatch(prior,'pullback')) return;
      return {entry:c.b.close,level:c.b.low,invalidation:c.b.low-.35*f.atr,
        rule:'Next H1 candle holds the pullback and closes above its fast average in the outer 40% in the trade direction.'};
    },
    confirm(c,s,age) {
      const f=pullbackFeatures(c.rows,WIDTH['1h']);
      if (!f || age!==1 || c.b.low<=s.invalidation || c.b.close<=c.b.open ||
          c.b.close<=f.fast || c.b.close<=c.b.low+.6*(c.b.high-c.b.low)) return;
      return Math.min(c.b.close-.8*f.atr,Math.min(s.level,c.b.low)-.15*f.atr);
    },
  },
  ...(['pullback','band'] as const).map((kind): Strategy => ({
    channel:'vip_forex_gold', symbol:'XAUUSD', tf:'5m', regime:kind==='band'?'BAND_REENTRY':'TREND_PULLBACK', triggerBars:1,
    id:kind==='band'?'FX-GOLD-M5-BAND':'FX-GOLD-M5-PULLBACK', signalMode:fixed(120,kind==='band'?1.5:.75),
    setup(c) {
      const f = pullbackFeatures(c.rows,WIDTH['5m']);
      if (!f || !londonLiquid(c.at) || !goldWatch(f,kind)) return;
      const prior=pullbackFeatures(c.p,WIDTH['5m']);
      if (prior && goldWatch(prior,kind)) return;
      return {entry:c.b.close,level:c.b.low,invalidation:c.b.low-.35*f.atr,rule:kind==='band'?
        'Next M5 candle closes back inside the band in the trade direction.':'Next M5 candle recovers the fast average and closes in the outer 40%.'};
    },
    confirm(c,s,age) {
      const f=pullbackFeatures(c.rows,WIDTH['5m']);
      if (!f || age!==1 || !londonLiquid(c.at) || c.b.low<=s.invalidation || c.b.close<=c.b.open) return;
      if (!(kind==='band'?c.b.close>f.band:c.b.close>f.fast && c.b.close>c.b.low+.6*(c.b.high-c.b.low))) return;
      return Math.min(c.b.close-.8*f.atr,Math.min(s.level,c.b.low)-.15*f.atr);
    },
  })),
];

const london=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',hourCycle:'h23',weekday:'short'});
function londonLiquid(at: number) {
  const p=Object.fromEntries(london.formatToParts(at).map(x=>[x.type,x.value]));
  return !['Sat','Sun'].includes(p.weekday) && +p.hour>=7 && +p.hour<17;
}
function pullbackFeatures(rows: readonly Bar[], width: number) {
  const data=rows.slice(-25);
  if (data.length!==25 || data.some((b,i)=>i>0 && b.at-data[i-1].at!==width)) return;
  const closes=data.map(b=>b.close), fast=mean(closes.slice(-8)), center=mean(closes.slice(-16));
  const atr=mean(data.slice(-12).map((b,i)=>Math.max(b.high,closes[i+12])-Math.min(b.low,closes[i+12])));
  if (!(atr>0)) return;
  const band=center-2*Math.sqrt(mean(closes.slice(-16).map(v=>(v-center)**2)));
  return {b:data[24],atr,fast,band,trend:(fast-mean(closes.slice(-24)))/atr};
}
function goldWatch(f: NonNullable<ReturnType<typeof pullbackFeatures>>, kind: 'band'|'pullback') {
  return kind==='band'? f.b.close<f.band && Math.abs(f.trend)<.8 : f.trend>.4 && f.b.low<f.fast && f.b.close<f.b.open;
}
