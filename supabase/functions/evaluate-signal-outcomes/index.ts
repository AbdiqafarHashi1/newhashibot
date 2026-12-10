import {vipPaperPreviewRequest} from "../_shared/vip-paper-subscriber.ts";
import {forexVipPaperPreviewRequest} from "../_shared/vip-forex-subscriber.ts";
import { observedCryptoOutcome, outcomeExpiry, referencePriceField as numberField } from "../_shared/signal-outcome-observation.ts";
import {signalReferenceR} from '../_shared/signal-level-outcomes.ts';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { authorizeInternalOrAdmin } from "../_shared/internal-auth.ts";
import { publicSignalReference, renderProfessionalTelegramMessage, telegramTypeForSignalStatus } from "../_shared/professional-telegram.ts";
import { paperIntentStatusForSignalStatus } from "../_shared/paper-trade-lifecycle.ts";
import { loadMT5Candles, normalizeMT5Timeframe } from "../_shared/mt5-market-data-provider.ts";
import { consecutiveMarketBars } from "../_shared/conditional-market.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-scanner-cron-secret, x-hashibot-cron-token",
};

const TERMINAL = new Set(["tp2_hit", "sl_hit", "expired", "cancelled"]);
const EVALUATED_STATUSES = ["waiting", "active", "new", "approved", "tp1_hit"];

type SupabaseClient = ReturnType<typeof createClient>;

type SignalRow = Record<string, unknown> & {
  id: string;
  candidate_id?: string | null;
  symbol: string;
  market_type?: string | null;
  direction?: string | null;
  status?: string | null;
  data_source?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};



interface OutcomeCandle {
  open_time: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

interface CandleOutcomeResult {
  next_status: string;
  reason: string;
  price: number | null;
  source: string;
}

function isJpyPair(symbol: string): boolean {
  return normalizeForexSymbol(symbol).endsWith("JPY");
}

function forexPrecision(symbol: string): number {
  return isJpyPair(symbol) ? 3 : 5;
}

function forexPipSize(symbol: string): number {
  return isJpyPair(symbol) ? 0.01 : 0.0001;
}

function formatPriceForMarket(sig: SignalRow, value: number | null, empty = "—"): string {
  if (value === null || !Number.isFinite(value)) return empty;
  return String(sig.market_type ?? "").toLowerCase() === "forex"
    ? value.toFixed(forexPrecision(sig.symbol))
    : value >= 100 ? value.toFixed(2) : value.toFixed(5);
}

function pipDistance(sig: SignalRow, from: number | null, to: number | null): number | null {
  if (from === null || to === null || !Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.abs(to - from) / forexPipSize(sig.symbol);
}

function formatPips(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "—" : `${value.toFixed(1)} pips`;
}

function rMultipleForStatus(sig: SignalRow, status: string): number | null {
  return signalReferenceR({entry:entryMidpoint(sig),stop:numberField(sig,'stop_loss','sl'),tp1:numberField(sig,'tp1'),tp2:numberField(sig,'tp2'),direction:String(sig.direction??'').toLowerCase()},status);
}

function toTwelveDataInterval(tf: string): string | null {
  const map: Record<string, string> = { "5m": "5min", "15m": "15min", "30m": "30min", "1h": "1h", "4h": "4h", "1d": "1day" };
  return map[tf] ?? null;
}

function parseTwelveDataDate(value: string): string {
  if (!value) return new Date().toISOString();
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(value)) return new Date(value).toISOString();
  return new Date(`${value.replace(" ", "T")}Z`).toISOString();
}

function classifyProviderFailure(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("rate") || m.includes("limit") || m.includes("429")) return "provider_rate_limited";
  if (m.includes("unsupported") || m.includes("timeframe") || m.includes("interval")) return "unsupported_timeframe";
  if (m.includes("json") || m.includes("invalid") || m.includes("unexpected")) return "provider_invalid_response";
  if (m.includes("no values") || m.includes("no_data") || m.includes("unavailable")) return "provider_data_unavailable";
  return "provider_data_unavailable";
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function parseBooleanEnv(name: string, fallback: boolean): boolean {
  const raw = Deno.env.get(name);
  if (raw === undefined || raw === null || raw === "") return fallback;
  return !["false", "0", "off", "no"].includes(raw.trim().toLowerCase());
}

function hasFiniteNumber(sig: Record<string, unknown>, ...keys: string[]) {
  return numberField(sig, ...keys) !== null;
}

function entryMidpoint(sig: Record<string, unknown>): number | null {
  const entry = numberField(sig, "entry");
  if (entry !== null) return entry;
  const low = numberField(sig, "entry_low");
  const high = numberField(sig, "entry_high");
  if (low !== null && high !== null) return (low + high) / 2;
  return high ?? low;
}

function normalizeBinanceSymbol(symbol: string): string {
  return symbol.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

async function binancePrice(symbol: string): Promise<number | null> {
  try {
    const binanceSymbol = normalizeBinanceSymbol(symbol);
    const r = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(binanceSymbol)}`, {
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) return null;
    const j = await r.json() as { price?: string };
    const price = Number(j.price);
    return Number.isFinite(price) ? price : null;
  } catch {
    return null;
  }
}

function normalizeForexSymbol(symbol: string): string {
  return symbol.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

async function mt5ForexPrice(sig: SignalRow, supabase: SupabaseClient): Promise<number | null> {
  const result = await loadMT5Candles(supabase, sig.symbol, String(sig.timeframe ?? "15m"), 1);
  if (result.candles && result.candles.length > 0) {
    const last = result.candles[result.candles.length - 1];
    return last.close > 0 ? last.close : null;
  }
  return null;
}

function candleWidth(timeframe: string) {
  const tf = normalizeMT5Timeframe(timeframe);
  return tf ? parseInt(tf) * (tf.endsWith("d") ? 86400000 : tf.endsWith("h") ? 3600000 : 60000) : NaN;
}

async function mt5ForexCandles(
  supabase: SupabaseClient,
  symbol: string,
  timeframe: string,
  sinceIso: string
): Promise<{ candles: OutcomeCandle[] | null; source: string; reason?: string }> {
  const result = await loadMT5Candles(supabase, symbol, timeframe, 120, {vipAnalysis:true});
  if (result.error || !result.candles || result.candles.length === 0) {
    return { candles: null, source: "mt5_durable_candles", reason: result.error ?? "provider_data_unavailable" };
  }
  const sinceMs = Date.parse(sinceIso), width = candleWidth(timeframe);
  if (!Number.isFinite(sinceMs) || !Number.isFinite(width)) return {candles:null, source:"mt5_durable_candles", reason:"invalid_reference_clock"};
  const candles: OutcomeCandle[] = result.candles
    .map((c: any) => ({
      open_time: c.open_time,
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
    }))
    .filter((c: OutcomeCandle) => Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close) && c.high >= c.low)
    .sort((a: OutcomeCandle, b: OutcomeCandle) => new Date(a.open_time).getTime() - new Date(b.open_time).getTime())
    .filter((c: OutcomeCandle) => Date.parse(c.open_time) + width > sinceMs);

  if (candles.length === 0) return { candles: null, source: "mt5_durable_candles", reason: "insufficient_candles" };
  return { candles, source: "mt5_durable_candles" };
}

async function latestPrice(sig: SignalRow, supabase: SupabaseClient): Promise<{ price: number | null; source: string; reason?: string }> {
  const marketType = String(sig.market_type ?? "").toLowerCase();
  if (marketType === "crypto") return { price: await binancePrice(sig.symbol), source: "binance_latest_price" };
  if (marketType === "forex" || marketType === "gold") {
    if (!parseBooleanEnv("SIGNAL_ENABLE_FOREX", false)) return { price: null, source: "mt5_durable_price", reason: "forex_disabled" };
    return { price: await mt5ForexPrice(sig, supabase), source: "mt5_durable_price" };
  }
  return { price: null, source: "unsupported", reason: "unsupported_market_type" };
}

function entryTouched(sig: SignalRow, candle: OutcomeCandle): boolean {
  const direction = String(sig.direction ?? "").toLowerCase();
  const entryLow = numberField(sig, "entry_low", "entry");
  const entryHigh = numberField(sig, "entry_high", "entry");
  if (entryLow === null && entryHigh === null) return false;
  const low = entryLow ?? entryHigh!;
  const high = entryHigh ?? entryLow!;
  if (direction === "sell") return candle.high >= low && candle.low <= high;
  return candle.high >= low && candle.low <= high;
}

function evaluateCandleAfterEntry(sig: SignalRow, candle: OutcomeCandle): { next_status: string; reason: string; price: number | null } | null {
  const direction = String(sig.direction ?? "").toLowerCase();
  const currentStatus = String(sig.status ?? "waiting");
  const sl = numberField(sig, "stop_loss", "sl");
  const tp1 = numberField(sig, "tp1");
  const tp2 = numberField(sig, "tp2");

  if (direction === "buy") {
    const slHit = sl !== null && candle.low <= sl;
    const tp2Hit = tp2 !== null && candle.high >= tp2;
    const tp1Hit = tp1 !== null && candle.high >= tp1;
    // Conservative same-candle handling: if SL and any TP are touched in the same candle, SL wins.
    if (slHit) return { next_status: "sl_hit", reason: tp1Hit || tp2Hit ? "candle_trigger_sl_conservative_same_candle" : "candle_trigger_sl", price: sl };
    if (tp2Hit) return { next_status: "tp2_hit", reason: "candle_trigger_tp2", price: tp2 };
    if (tp1Hit && currentStatus !== "tp1_hit") return { next_status: "tp1_hit", reason: "candle_trigger_tp1", price: tp1 };
    return null;
  }

  if (direction === "sell") {
    const slHit = sl !== null && candle.high >= sl;
    const tp2Hit = tp2 !== null && candle.low <= tp2;
    const tp1Hit = tp1 !== null && candle.low <= tp1;
    // Conservative same-candle handling: if SL and any TP are touched in the same candle, SL wins.
    if (slHit) return { next_status: "sl_hit", reason: tp1Hit || tp2Hit ? "candle_trigger_sl_conservative_same_candle" : "candle_trigger_sl", price: sl };
    if (tp2Hit) return { next_status: "tp2_hit", reason: "candle_trigger_tp2", price: tp2 };
    if (tp1Hit && currentStatus !== "tp1_hit") return { next_status: "tp1_hit", reason: "candle_trigger_tp1", price: tp1 };
  }
  return null;
}

export function getForexOutcomeFromCandles(sig: SignalRow, candles: OutcomeCandle[], since: number): CandleOutcomeResult {
  const currentStatus = String(sig.status ?? "waiting");
  let entered = !["waiting", "new", "approved"].includes(currentStatus);
  let entryTriggered = false;
  let lastPrice: number | null = null;

  const source = "mt5_durable_candles", width = candleWidth(String(sig.timeframe ?? "15m"));
  const unresolved = (reason: string) => ({next_status:currentStatus, reason, price:null, source});
  if (!Number.isFinite(width) || !Number.isFinite(since)) return unresolved("invalid_reference_clock");
  let previous = Math.floor(since / width) * width - width;
  const schedule = sig.symbol === "XAGUSD" ? "XAUUSD" : ["EURJPY","GBPJPY"].includes(sig.symbol) ? "EURUSD" : sig.symbol;
  for (const candle of candles) {
    const openAt = Date.parse(candle.open_time);
    if (openAt + width <= since) continue;
    if (!consecutiveMarketBars(schedule, previous, openAt, width)) return unresolved("reference_candle_gap");
    previous = openAt;
    lastPrice = candle.close;
    const exit = evaluateCandleAfterEntry(sig, candle);
    if (openAt < since) {
      if (entered ? exit : entryTouched(sig, candle)) return unresolved("reference_boundary_order_unobserved");
      continue;
    }
    if (!entered) {
      if (!entryTouched(sig, candle)) continue;
      entered = true;
      entryTriggered = true;
      if (exit && !entryTouched(sig, {...candle, high:candle.open, low:candle.open})) {
        return unresolved("reference_entry_exit_order_unobserved");
      }
    }
    if (exit) return { ...exit, source };
  }

  if (entryTriggered && ["waiting", "new", "approved"].includes(currentStatus)) {
    return { next_status: "active", reason: "candle_entry_trigger", price: lastPrice, source };
  }

  return { next_status: currentStatus, reason: "no_change", price: lastPrice, source };
}

function classifyExpiryCause(sig: SignalRow, price: number | null, candidate: Record<string, unknown> | null): { cause: string; evidence: Record<string, unknown> } {
  const direction = String(sig.direction ?? "").toLowerCase();
  const entry = entryMidpoint(sig);
  const stop = numberField(sig, "stop_loss", "sl");
  const tp1 = numberField(sig, "tp1");
  const tp2 = numberField(sig, "tp2");
  const risk = entry !== null && stop !== null ? Math.abs(entry - stop) : 0;
  const scoreBreakdown = (candidate?.score_breakdown && typeof candidate.score_breakdown === "object" ? candidate.score_breakdown : {}) as Record<string, unknown>;
  const candidateReason = String(candidate?.rejection_reason ?? scoreBreakdown.primary_failed_gate ?? "");
  const strategy = String(sig.strategy_name ?? "");
  const confidence = Number(sig.confidence_score ?? candidate?.confidence_score ?? 0);
  const rr = Number(sig.risk_reward ?? candidate?.risk_reward ?? 0);
  const tp1R = entry !== null && tp1 !== null && risk > 0 ? Math.abs(tp1 - entry) / risk : null;
  const tp2R = entry !== null && tp2 !== null && risk > 0 ? Math.abs(tp2 - entry) / risk : rr;
  const tpProgress = price !== null && entry !== null && tp1 !== null
    ? direction === "sell" ? (entry - price) / Math.max(entry - tp1, 1e-12) : (price - entry) / Math.max(tp1 - entry, 1e-12)
    : null;
  const adverseProgress = price !== null && entry !== null && stop !== null
    ? direction === "sell" ? (price - entry) / Math.max(stop - entry, 1e-12) : (entry - price) / Math.max(entry - stop, 1e-12)
    : null;

  let cause = "chop/no follow-through";
  if (["arbitration_blocked", "duplicate_active_signal"].includes(candidateReason)) cause = "wrong arbitration winner";
  else if (candidateReason && candidateReason !== "passed") cause = "strategy should not have entered";
  else if ((tp1R !== null && tp1R > 1.35) || tp2R > 2.4) cause = "TP too far";
  else if (String(sig.status ?? "") === "waiting" || String(sig.status ?? "") === "new" || String(sig.status ?? "") === "approved") cause = "entry too late";
  else if (confidence < 78 || Number(scoreBreakdown.momentum_score ?? 100) < 45) cause = "weak momentum";
  else if (strategy === "CompressionBreakout" && (Number(scoreBreakdown.breakout_distance_atr ?? 1) < 0.20 || Number(scoreBreakdown.atr_expansion ?? 2) < 1.05)) cause = "fake breakout";
  else if (strategy === "SwingContinuation" && (scoreBreakdown.strict_reclaim_confirmed === false || Number(scoreBreakdown.trend_score ?? 100) < 55)) cause = "bad continuation";
  else if (tpProgress !== null && tpProgress > 0.65) cause = "expiry too short";
  else if (adverseProgress !== null && adverseProgress > 0.55) cause = "strategy should not have entered";

  return {
    cause,
    evidence: {
      price, entry, stop, tp1, tp2, risk_reward: rr, tp1_r: tp1R, tp2_r: tp2R,
      tp_progress_to_tp1: tpProgress !== null && Number.isFinite(tpProgress) ? Number(tpProgress.toFixed(3)) : null,
      adverse_progress_to_sl: adverseProgress !== null && Number.isFinite(adverseProgress) ? Number(adverseProgress.toFixed(3)) : null,
      candidate_rejection_reason: candidateReason || "passed",
      confidence_score: confidence,
      candidate_momentum_score: scoreBreakdown.momentum_score ?? null,
      candidate_breakout_distance_atr: scoreBreakdown.breakout_distance_atr ?? null,
      candidate_atr_expansion: scoreBreakdown.atr_expansion ?? null,
      candidate_strict_reclaim_confirmed: scoreBreakdown.strict_reclaim_confirmed ?? null,
      candidate_trend_score: scoreBreakdown.trend_score ?? null,
    },
  };
}

function eventLabel(status: string): string {
  const labels: Record<string, string> = {
    tp1_hit: "TP1 HIT",
    tp2_hit: "TP2 HIT",
    sl_hit: "SL HIT",
    expired: "EXPIRED",
  };
  return labels[status] ?? status.replace(/_/g, " ").toUpperCase();
}

function deliveryType(status: string): string {
  const map: Record<string, string> = {
    tp1_hit: "outcome_tp1_hit",
    tp2_hit: "outcome_tp2_hit",
    sl_hit: "outcome_sl_hit",
    expired: "outcome_expired",
  };
  return map[status] ?? `outcome_${status}`;
}

function formatOutcomeMessage(sig: SignalRow, newStatus: string, price: number | null) {
  const entry = entryMidpoint(sig);
  const stopLoss = numberField(sig, "stop_loss", "sl");
  const tp1 = numberField(sig, "tp1");
  const tp2 = numberField(sig, "tp2");
  const marketType = String(sig.market_type ?? "unknown").toLowerCase();
  return renderProfessionalTelegramMessage({
    type: telegramTypeForSignalStatus(newStatus), signal_reference: publicSignalReference(sig.id), market: marketType, symbol: sig.symbol,
    side: String(sig.direction ?? "buy").toLowerCase() === "sell" ? "sell" : "buy", strategy_display_name: String(sig.strategy_name ?? "HashiBot Strategy"),
    strategy_version: typeof sig.strategy_version === "string" ? sig.strategy_version : undefined, timeframe: String(sig.timeframe ?? "—"), event_price: price,
    entry_low: entry ?? undefined, entry_high: entry ?? undefined, stop_loss: stopLoss ?? undefined, tp1: tp1 ?? undefined, tp2: tp2 ?? undefined,
    realized_r: rMultipleForStatus(sig, newStatus), closure_reason: newStatus, session_context: marketType === "forex" ? String(sig.session_context ?? "Forex session") : undefined,
    evidence: [`Persisted lifecycle status: ${newStatus}`, "Virtual signal-level observation; reference-level R is gross and is not provider fill or net account P&L."], occurred_at: new Date().toISOString(),
  });
}

// ─── Main handler ─────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const source = typeof body.source === "string" && body.source ? body.source : "manual_button";
    const auth = await authorizeInternalOrAdmin(req, supabase);
    if (!auth.ok) return jsonResponse({ success: false, error: auth.error }, auth.status);

    if (body.mode === "forex_vip_paper_preview") {
      const result = forexVipPaperPreviewRequest(body, Deno.env.get("FOREX_VIP_PAPER_PREVIEW") === "true");
      return jsonResponse(result.body, result.status);
    }

    if (body.mode === "crypto_vip_paper_preview") {
      const result = vipPaperPreviewRequest(body, Deno.env.get("CRYPTO_VIP_PAPER_PREVIEW") === "true");
      return jsonResponse(result.body, result.status);
    }

    const { data: cfgRow } = await supabase.from("scanner_config").select("scan_forex_enabled,signal_enable_forex,scan_crypto_enabled,signal_enable_crypto").eq("id", 1).maybeSingle();
    const dbForexEnabled = cfgRow ? (cfgRow.scan_forex_enabled !== false && cfgRow.signal_enable_forex !== false) : true;
    const dbCryptoEnabled = cfgRow ? (cfgRow.scan_crypto_enabled !== false && cfgRow.signal_enable_crypto !== false) : true;

    const signalEnableCrypto = parseBooleanEnv("SIGNAL_ENABLE_CRYPTO", true) && dbCryptoEnabled;
    const signalEnableForex = Deno.env.get("SIGNAL_ENABLE_FOREX") !== undefined
      ? parseBooleanEnv("SIGNAL_ENABLE_FOREX", true)
      : dbForexEnabled;
    const marketMode = signalEnableCrypto && !signalEnableForex ? "crypto_only" : signalEnableForex && !signalEnableCrypto ? "forex_only" : signalEnableForex ? "mixed" : "disabled";

    const { data: signals, error: signalError } = await supabase
      .from("signals")
      .select("*")
      .in("status", EVALUATED_STATUSES)
      .or("mode_slug.is.null,mode_slug.neq.conditional_execution")
      .order("created_at", { ascending: false })
      .limit(200);

    if (signalError) {
      return jsonResponse({ success: false, error: signalError.message }, 500);
    }

    const out = {
      success: true,
      source,
      automatic: source !== "manual_button",
      market_mode: marketMode,
      signals_checked: 0,
      signals_updated: 0,
      paper_intents_updated: 0,
      lifecycle_events: 0,
      invalid_transitions: 0,
      duplicate_events_suppressed: 0,
      updates: [] as Array<{ signal_id: string; symbol: string; from: string; to: string; price: number | null; reason: string; telegram_status?: string; telegram_reason?: string }>,
      telegram_sent: 0,
      telegram_skipped: 0,
      telegram_failed: 0,
      telegram_duplicates_suppressed: 0,
      telegram_skip_reasons: [] as string[],
      forex_skipped: !signalEnableForex,
      forex_skipped_count: 0,
      price_unavailable: 0,
      expired: 0,
      skipped: 0,
      skipped_reasons: [] as string[],
      price_source: signalEnableForex ? "binance_latest_price+mt5_durable_candles" : "binance_latest_price",
      price_source_limitation: "Crypto uses latest ticker price. Forex uses MT5 durable candles and conservative same-candle handling: if TP and SL are both touched in one candle, SL wins.",
    };

    for (const sig of ((signals ?? []) as SignalRow[])) {
      const currentStatus = String(sig.status ?? "waiting");
      if (TERMINAL.has(currentStatus)) continue;

      const marketType = String(sig.market_type ?? "").toLowerCase();
      if (marketType === "crypto" && !signalEnableCrypto) {
        out.skipped++;
        out.skipped_reasons.push("crypto_disabled");
        continue;
      }
      const brokerMarket = marketType === "forex" || marketType === "gold";
      if (brokerMarket && !signalEnableForex) {
        out.forex_skipped_count++;
        continue;
      }
      if (marketType !== "crypto" && !brokerMarket) {
        out.skipped++;
        out.skipped_reasons.push("unsupported_market_type");
        continue;
      }
      if (String(sig.data_source ?? "").toUpperCase() !== "REAL DATA") {
        out.skipped++;
        out.skipped_reasons.push("not_real_data");
        continue;
      }
      if (!sig.symbol || !sig.direction || !hasFiniteNumber(sig, "entry_low", "entry") || !hasFiniteNumber(sig, "stop_loss", "sl") || !hasFiniteNumber(sig, "tp1")) {
        out.skipped++;
        out.skipped_reasons.push("invalid_trade_fields");
        continue;
      }

      out.signals_checked++;
      let next = currentStatus;
      let price: number | null = null;
      let reason = "no_change";
      let observationSource: string | undefined;

      const expiry = outcomeExpiry(sig, currentStatus, Date.now());
      if (expiry) {
        next = "expired";
        reason = expiry;
      } else if (brokerMarket) {
        const sinceForOutcome = ["active", "tp1_hit"].includes(currentStatus)
          ? String(sig.updated_at ?? sig.created_at ?? new Date().toISOString())
          : String(sig.created_at ?? new Date().toISOString());
        const candleResult = await mt5ForexCandles(supabase, sig.symbol, String(sig.timeframe ?? "15m"), sinceForOutcome);
        if (!candleResult.candles) {
          out.price_unavailable++;
          out.skipped_reasons.push(candleResult.reason ?? "provider_data_unavailable");
          continue;
        }
        const outcome = getForexOutcomeFromCandles(sig, candleResult.candles, Date.parse(sinceForOutcome));
        if (outcome.reason.startsWith("reference_") || outcome.reason === "invalid_reference_clock") {
          out.price_unavailable++;
          out.skipped_reasons.push(outcome.reason);
          continue;
        }
        observationSource = outcome.source;
        next = outcome.next_status;
        price = outcome.price;
        reason = outcome.reason;
      } else {
        const priceResult = await latestPrice(sig, supabase);
        price = priceResult.price;
        if (price === null) {
          out.price_unavailable++;
          out.skipped_reasons.push(priceResult.reason ?? `${marketType}_price_unavailable`);
          continue;
        }
        const outcome = observedCryptoOutcome(sig, price);
        next = outcome.next_status;
        reason = outcome.reason;
      }

      if (next === currentStatus) continue;

      let finalReason = reason;
      let expiryCause: string | null = null;
      let expiryEvidence: Record<string, unknown> | null = null;
      if (next === "expired") {
        let candidate: Record<string, unknown> | null = null;
        if (sig.candidate_id) {
          const { data: candidateData } = await supabase
            .from("strategy_candidates")
            .select("rejection_reason, confidence_score, risk_reward, score_breakdown")
            .eq("id", sig.candidate_id)
            .maybeSingle();
          candidate = (candidateData as Record<string, unknown> | null) ?? null;
        }
        if (price === null) {
          const priceResult = await latestPrice(sig, supabase);
          price = priceResult.price;
        }
        const classified = classifyExpiryCause(sig, price, candidate);
        expiryCause = classified.cause;
        expiryEvidence = classified.evidence;
        finalReason = `${reason}; expiry_cause=${expiryCause}`;
      }

      const paperStatus = paperIntentStatusForSignalStatus(next);
      const message = `${eventLabel(next)} via ${finalReason}${observationSource ? " on " + observationSource : ""} (source: ${source})`;
      const details = ["tp1_hit", "tp2_hit", "sl_hit", "expired"].includes(next)
        ? formatOutcomeMessage(sig, next, price) : null;
      const { data: committed, error: commitError } = await supabase.rpc("commit_reference_signal_outcome", {
        p_signal_id: sig.id,
        p_previous_status: currentStatus,
        p_expected_updated_at: sig.updated_at ?? null,
        p_next_status: next,
        p_price: price,
        p_reason: finalReason,
        p_message: message,
        p_paper_status: paperStatus?.status ?? null,
        p_paper_block_reason: paperStatus?.block_reason ?? null,
        p_details: details,
      });
      if (commitError) throw new Error(commitError.message);
      if (!committed.applied) {
        out.duplicate_events_suppressed++;
        continue;
      }
      if (committed.paper_updated) out.paper_intents_updated++;
      if (next === "expired") out.expired++;
      out.lifecycle_events++;

      const telegramReason = committed.publication_id ? "canonical_publication_queued" : undefined;
      if (telegramReason) {
        out.telegram_skipped++;
        out.telegram_skip_reasons.push(telegramReason);
      }

      out.signals_updated++;
      out.updates.push({
        signal_id: sig.id,
        symbol: sig.symbol,
        from: currentStatus,
        to: next,
        price,
        reason: finalReason,
        ...(expiryCause ? { expiry_cause: expiryCause, expiry_evidence: expiryEvidence } : {}),
        telegram_status: telegramReason ? "skipped" : "not_required",
        telegram_reason: telegramReason,
      });
    }

    out.telegram_skip_reasons = Array.from(new Set(out.telegram_skip_reasons));
    out.skipped_reasons = Array.from(new Set(out.skipped_reasons));

    return jsonResponse(out);
  } catch (e) {
    return jsonResponse({ success: false, error: e instanceof Error ? e.message : "Unknown" }, 500);
  }
});
