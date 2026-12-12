"""Observed quote-bar settlement. Missing paths remain unresolved; no order authority."""
from __future__ import annotations
from collections import Counter
import math
import numpy as np
import pandas as pd
from market import STEP, MINUTE

COSTS = {"ordinary": {"commission": 3.5, "fx_slip": .00005, "gold_slip": .02},
         "adverse": {"commission": 5.0, "fx_slip": .00015, "gold_slip": .05}}


def conversion(symbol, quote):
    return 1.0 / quote if symbol.startswith("USD") else 1.0


class QuoteTape:
    def __init__(self, symbol, frame):
        self.symbol = symbol
        self.time = frame.index.asi8 // 1_000_000
        self.index = {int(t): i for i, t in enumerate(self.time)}
        self.values = frame[["open", "high", "low", "close", "ask_open", "ask_high", "ask_low", "ask_close"]].to_numpy()
        self.contract = 100.0 if symbol == "XAUUSD" else 100_000.0

    def slip(self, price, costs):
        return costs["gold_slip"] if self.symbol == "XAUUSD" else price * costs["fx_slip"]

    def settle(self, event, cost_name="ordinary", delay_minutes=0):
        side, stop, target = event["side"], event["stop"], event["target"]
        at, start = event["at"], event["at"] + delay_minutes * MINUTE
        end = event["deadline"]
        if start >= end:
            return None, "arrival_after_deadline"
        # Price barriers before arrival cancel an old plan; missing pre-arrival quotes block it.
        for when in range(at, start, STEP):
            j = self.index.get(when)
            if j is None:
                return None, "pre_arrival_quote_missing"
            b = self.values[j]
            adverse, favorable = (b[2], b[1]) if side == 1 else (b[5], b[6])
            if side * (adverse - stop) <= 0 or side * (favorable - target) >= 0:
                return None, "pre_arrival_barrier_touched"
        first = self.index.get(start)
        if first is None:
            return None, "entry_quote_missing"
        opening = self.values[first]
        costs = COSTS[cost_name]
        quoted_entry = opening[4] if side == 1 else opening[0]
        distance = abs(event["reference"] - stop)
        spread = opening[4] - opening[0]
        if distance <= 0 or spread > distance * .1:
            return None, "spread_over_ten_percent_risk"
        if abs(quoted_entry - event["reference"]) > distance * .15:
            return None, "arrival_displacement_over_fifteen_percent_risk"
        entry_slip = self.slip(quoted_entry, costs)
        entry = quoted_entry + side * entry_slip
        reserve = 2 * costs["commission"]
        stop_slip = self.slip(stop, costs)
        risk_per_lot = (side * (entry - stop) + stop_slip) * self.contract * conversion(self.symbol, stop) + reserve
        target_net = side * (target - entry) * self.contract * conversion(self.symbol, target) - reserve - self.slip(target, costs) * self.contract * conversion(self.symbol, target)
        if side * (entry - stop) <= 0 or risk_per_lot <= 0 or target_net <= 0:
            return None, "nonpositive_executable_geometry"
        trade = {"configuration": event["configuration"], "symbol": self.symbol, "side": side,
                 "decision": at, "start": start, "deadline": end, "entry": float(entry),
                 "reference": event["reference"], "stop": stop, "target": target,
                 "risk_per_lot": float(risk_per_lot), "cost": cost_name, "delay_minutes": delay_minutes,
                 "entry_spread": float(spread), "entry_slippage": float(entry_slip), "status": "UNRESOLVED"}
        worst, best, final = 0.0, 0.0, None
        path = []
        for when in range(start, end, STEP):
            j = self.index.get(when)
            if j is None:
                trade.update(reason="required_quote_path_missing", unresolved_at=when)
                break
            b = self.values[j]
            op, low, high, close = (b[0], b[2], b[1], b[3]) if side == 1 else (b[4], b[5], b[6], b[7])
            worst = max(worst, side * (entry - low))
            best = max(best, side * (high - entry))
            path.append([when + STEP, float(close)])
            if side * (low - stop) <= 0:
                price = op if side * (op - stop) < 0 else stop
                final = price, when + STEP, "STOP"
            elif side * (high - target) >= 0:
                final = target, when + STEP, "TARGET"
            else:
                boundary = when + STEP
                band = event.get("band_exit", {}).get(boundary)
                if band is not None and side * (b[3] - band) <= 0:
                    k = self.index.get(boundary)
                    if k is None:
                        trade.update(reason="management_exit_quote_missing", unresolved_at=boundary)
                        break
                    price = self.values[k][0 if side == 1 else 4]
                    final = price, boundary, "BAND_RETURN"
                elif boundary == end:
                    k = self.index.get(end)
                    if k is None:
                        trade.update(reason="deadline_exit_quote_missing", unresolved_at=end)
                        break
                    price = self.values[k][0 if side == 1 else 4]
                    final = price, end, "TIME"
            if final is not None:
                price, finished, reason = final
                exit_slip = self.slip(price, costs)
                fill = price - side * exit_slip
                gross = side * (fill - entry) * self.contract * conversion(self.symbol, fill)
                net = gross - reserve
                trade.update(status="CLOSED", end=finished, exit=float(fill), reason=reason,
                             net_per_lot=float(net), netR=float(net / risk_per_lot),
                             commission_per_lot=reserve, exit_slippage=float(exit_slip),
                             total_slippage_per_lot=float((entry_slip + exit_slip) * self.contract * conversion(self.symbol, fill)))
                break
        trade["maeR_bar_bound"] = float(worst * self.contract * conversion(self.symbol, entry) / risk_per_lot)
        trade["mfeR_bar_bound"] = float(best * self.contract * conversion(self.symbol, entry) / risk_per_lot)
        trade["mark_path"] = path
        return trade, None


def replay(events, tapes, start, end, cost_name="ordinary", delay_minutes=0):
    results, reasons = [], Counter()
    occupied = 0
    for event in sorted(events, key=lambda e: (e["at"], e["symbol"], e["configuration"])):
        if not start <= event["at"] < end:
            continue
        # The declared maximum horizon, not eventual outcome, determines admissibility.
        if event["deadline"] > end:
            reasons["declared_horizon_outside_block"] += 1
            continue
        if event["at"] < occupied:
            reasons["position_occupied"] += 1
            continue
        trade, blocked = tapes[event["symbol"]].settle(event, cost_name, delay_minutes)
        if blocked:
            reasons[blocked] += 1
            continue
        results.append(trade)
        # A missing path does not allow an overlapping replacement position.
        occupied = trade.get("end", trade["deadline"])
    return results, dict(reasons)


def metrics(trades, start, end):
    closed = [t for t in trades if t["status"] == "CLOSED"]
    unresolved = len(trades) - len(closed)
    returns = np.array([t["netR"] for t in closed], dtype=float)
    positive, negative = returns[returns > 0].sum(), -returns[returns < 0].sum()
    curve = np.r_[0, np.cumsum(returns)]
    dd = float(np.max(np.maximum.accumulate(curve) - curve)) if len(curve) else 0.0
    first = pd.Timestamp(start, unit="ms", tz="UTC").tz_convert("Africa/Nairobi").date()
    last = pd.Timestamp(end - 1, unit="ms", tz="UTC").tz_convert("Africa/Nairobi").date()
    days = [d.date().isoformat() for d in pd.bdate_range(first, last)]
    daily = Counter(pd.Timestamp(t["start"], unit="ms", tz="UTC").tz_convert("Africa/Nairobi").date().isoformat() for t in trades)
    profits = Counter()
    for t in closed:
        key = pd.Timestamp(t["end"], unit="ms", tz="UTC").tz_convert("Africa/Nairobi").date().isoformat()
        profits[key] += t["netR"]
    wins = int((returns > 0).sum())
    n = len(trades)
    if n:
        p, z = wins / n, 1.959963984540054
        center, radius = (p + z*z/(2*n))/(1+z*z/n), z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/(1+z*z/n)
        interval = [100*(center-radius), 100*(center+radius)]
    else:
        interval = None
    return {"entries": n, "resolved": len(closed), "unresolved": unresolved,
            "unresolved_fraction": unresolved / n if n else 0.0,
            "netR": float(returns.sum()), "conservative_netR": float(returns.sum()) - unresolved,
            "profitFactor": float(positive / negative) if negative > 0 else None,
            "winRatePct": 100*wins/n if n else None, "winRateWilson95Pct": interval,
            "expectancyR": float(returns.mean()) if len(returns) else None,
            "maxDrawdownR": dd, "nairobiWeekdays": len(days),
            "entriesPerWeekday": n / len(days) if days else None,
            "zeroEntryWeekdays": sum(daily[d] == 0 for d in days),
            "worstDayR": min(profits.values()) if profits else None,
            "netRWithoutBestDay": float(returns.sum()) - max(profits.values()) if profits else None,
            "grossWinR": float(positive), "grossLossR": float(negative)}
