const PRE_ENTRY = new Set(["waiting", "new", "approved"]);
const LEGACY_EXPIRY_MS = 6 * 60 * 60 * 1000;

export function referencePriceField(signal: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const raw = signal[key];
    if (typeof raw !== "number" && (typeof raw !== "string" || !raw.trim())) continue;
    const value = Number(raw);
    if (Number.isFinite(value)) return value;
  }
  return null;
}

export function outcomeExpiry(signal: Record<string, unknown>, status: string, now: number): string | null {
  const deadline = Date.parse(String(signal.expires_at ?? ""));
  if (Number.isFinite(deadline)) return now >= deadline ? "expires_at_passed" : null;
  // A legacy TP1 position had no canonical time limit. Do not invent one.
  if (status === "tp1_hit") return null;
  const created = Date.parse(String(signal.created_at ?? ""));
  return Number.isFinite(created) && now - created > LEGACY_EXPIRY_MS
    ? "legacy_global_max_age_expired" : null;
}

/** One reference quote cannot establish an earlier entry or barrier touch. */
export function observedCryptoOutcome(signal: Record<string, unknown>, price: number) {
  const status = String(signal.status ?? "waiting");
  const unchanged = { next_status: status, reason: "no_change" };
  if (!Number.isFinite(price) || price <= 0) return unchanged;
  const direction = String(signal.direction ?? "").toLowerCase();
  if (!["buy", "long", "sell", "short"].includes(direction)) return unchanged;
  if (PRE_ENTRY.has(status)) {
    const low = referencePriceField(signal, "entry_low", "entry");
    const high = referencePriceField(signal, "entry_high", "entry");
    const lower = low ?? high;
    const upper = high ?? low;
    return lower !== null && upper !== null && price >= lower && price <= upper
      ? { next_status: "active", reason: "entry_trigger" } : unchanged;
  }
  if (status !== "active" && status !== "tp1_hit") return unchanged;
  const sign = direction === "buy" || direction === "long" ? 1 : -1;
  const sl = referencePriceField(signal, "stop_loss", "sl");
  const tp1 = referencePriceField(signal, "tp1");
  const tp2 = referencePriceField(signal, "tp2");
  if (sl !== null && sign * (price - sl) <= 0) return { next_status: "sl_hit", reason: "price_trigger_sl" };
  if (tp2 !== null && sign * (price - tp2) >= 0) return { next_status: "tp2_hit", reason: "price_trigger_tp2" };
  if (tp1 !== null && status !== "tp1_hit" && sign * (price - tp1) >= 0) {
    return { next_status: "tp1_hit", reason: "price_trigger_tp1" };
  }
  return unchanged;
}
