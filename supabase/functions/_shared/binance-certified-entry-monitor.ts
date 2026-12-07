type Evidence = Record<string, unknown>;
const TERMINAL = new Set(["FILLED", "CANCELED", "EXPIRED", "EXPIRED_IN_MATCH", "REJECTED"]);

export function admitCertifiedBinanceEntry(input: {
  symbol: string;
  direction: string;
  clientId: string;
  orderId: string;
  approved: number;
  position: number;
  order: Evidence | null;
}) {
  const {symbol, direction, clientId, orderId, approved, position, order} = input;
  const side = ["BUY", "LONG"].includes(direction.toUpperCase()) ? "BUY" :
    ["SELL", "SHORT"].includes(direction.toUpperCase()) ? "SELL" : null;
  const id = String(order?.orderId ?? "");
  if (!order || !/^\d+$/.test(id) || !side || order.symbol !== symbol ||
      order.side !== side || (!clientId && !orderId) ||
      (clientId && order.clientOrderId !== clientId) || (orderId && id !== orderId)) {
    throw new Error("CERTIFIED_BINANCE_ENTRY_IDENTITY_UNCONFIRMED");
  }
  const filled = Number(order.executedQty);
  const requested = Number(order.origQty);
  const status = String(order.status);
  if (!Number.isFinite(approved) || approved <= 0 || !Number.isFinite(position) ||
      order.executedQty === "" || order.executedQty == null ||
      !Number.isFinite(filled) || filled < 0 || filled > approved + 1e-12 ||
      !Number.isFinite(requested) || Math.abs(requested - approved) > 1e-12 ||
      (position !== 0 && ((position > 0 ? "BUY" : "SELL") !== side || Math.abs(position) > filled + 1e-12))) {
    throw new Error("CERTIFIED_BINANCE_POSITION_OWNERSHIP_UNCONFIRMED");
  }
  if (status === "PARTIALLY_FILLED" && filled > 0) return {id, action:"cancel_remainder" as const};
  if (status === "NEW" && filled === 0) return {id, action:"wait" as const};
  if (!TERMINAL.has(status) || (status === "FILLED" && Math.abs(filled - approved) > 1e-12)) {
    throw new Error("CERTIFIED_BINANCE_ENTRY_STATE_UNCONFIRMED");
  }
  return {id, action:"terminal" as const};
}

export function binanceLifecycleLabel(environment: "live" | "testnet") {
  return environment === "live" ? "BINANCE LIVE" : "BINANCE TESTNET — NOT LIVE";
}

export function certifiedBinanceProtectionErrors(order: Evidence, expected: {
  side: string; type: string; quantity: number; triggerPrice: number;
}) {
  const errors: string[] = [];
  if (String(order.algoStatus ?? order.status) !== "NEW") errors.push("not_working");
  if (String(order.side) !== expected.side) errors.push("wrong_side");
  if (String(order.orderType ?? order.type) !== expected.type) errors.push("wrong_type");
  const closeAll = String(order.closePosition) === "true";
  if (String(order.reduceOnly) !== "true" && !(closeAll && expected.type === "STOP_MARKET")) {
    errors.push("not_reduce_only");
  }
  const qty = Number(order.origQty ?? order.quantity);
  if (!(closeAll && expected.type === "STOP_MARKET") &&
      !(qty > 0 && Math.abs(qty - expected.quantity) <= Math.max(expected.quantity * 1e-6, 1e-8))) {
    errors.push("wrong_quantity");
  }
  const trigger = Number(order.triggerPrice ?? order.stopPrice);
  if (!(trigger > 0 && Math.abs(trigger - expected.triggerPrice) <= Math.max(expected.triggerPrice * 1e-6, 1e-8))) {
    errors.push("wrong_trigger_price");
  }
  return errors;
}
