"""Signal-level execution on the first observed arrival quote and subsequent bid/ask minute envelopes."""
from collections import Counter
from functools import cached_property, lru_cache
import json

import numpy as np
import pandas as pd

from market import CONTROLS, TARGETS, SYMBOLS, asset, watch_masks
from quotes import CACHE


def first(mask):
    return int(mask.argmax()) if mask.any() else len(mask)


@lru_cache(maxsize=4096)
def rollover(utc_day):
    noon = pd.Timestamp(utc_day * 86400 + 43200, unit="s", tz="UTC").tz_convert("America/New_York")
    reset = noon.replace(hour=17, minute=0)
    weight = 0 if noon.weekday() >= 5 else 3 if noon.weekday() == 2 else 1
    return reset.value // 60_000_000_000, weight


def financing_units(arrival, exit_at):
    boundaries = (rollover(day) for day in range(arrival // 1440, exit_at // 1440 + 1))
    return sum(weight for minute, weight in boundaries if arrival < minute <= exit_at)


def session(f):
    if f["london"] >= 480 and 480 <= f["ny"] < 720:
        return "London/New York overlap"
    if 480 <= f["london"] < 1020:
        return "London"
    if 480 <= f["ny"] < 1020:
        return "New York"
    return "Asia/other"


class Replay:
    def __init__(self, panel):
        self.panel = panel
        self.times = {s: q.index.to_numpy() for s, q in panel.quotes.items()}
        self.values = {s: q.to_numpy() for s, q in panel.quotes.items()}
        self.fx = lru_cache(maxsize=250_000)(panel.quote_per_usd)

    @cached_property
    def native(self):
        return json.loads((CACHE / f"native-{self.panel.period}.json").read_text())["events"]

    @lru_cache(maxsize=None)
    def entries(self, scope, rule, tf, stop):
        cfg = dict(scope=scope, rule=rule, timeframe=tf, stop=stop)
        rows, funnel = [], Counter()
        for s in SYMBOLS:
            if asset(s) != scope:
                continue
            f = self.panel.features(s, tf)
            data = f.to_dict("list")
            grid = f.index
            def add(i, side, ref, risk, watch_at):
                a = {k: data[k][i] for k in ("ny", "london", "day", "trend", "activity", "atr", "spread")}
                if not np.isfinite(risk) or risk <= 0:
                    raise ValueError("Invalid stop")
                trend, activity = a["trend"], a["activity"]
                # Ordering score uses only the just-closed bar. It is not a probability.
                score = min(activity, 3) - 4 * a["spread"] / risk if np.isfinite(activity) else 0.
                rows.append(dict(at=int(grid[i]), watch=watch_at, symbol=s, side=side, entry=ref, risk=risk,
                                 day=a["day"], session=session(a), rule=rule, timeframe=tf,
                                 regime="unavailable" if not np.isfinite(trend) else
                                 ("up" if trend > .5 else "down" if trend < -.5 else "range"),
                                 score=float(score), spread=a["spread"] if np.isfinite(a["spread"]) else None))
            if rule in CONTROLS:
                if s != CONTROLS[rule][0]:
                    continue
                # Unchanged entry gate, stop and timestamps. Tracks all sessions for the native strategies.
                for e in self.native:
                    if e["id"] == CONTROLS[rule][1]:
                        add(grid.get_loc(e["at"]), e["side"], e["entry"], abs(e["entry"] - e["stop"]), None)
                        funnel["raw"] += 1
                        funnel["confirmed"] += 1
                continue
            for side in (1, -1):
                _, raw, confirmation = watch_masks(self.panel, s, cfg, side)
                start = raw & ~raw.shift(fill_value=False)
                for i in np.flatnonzero(start):
                    at = int(grid[i])
                    if at < self.panel.start or at >= self.panel.end:
                        continue
                    funnel["raw"] += 1
                    j = i
                    if confirmation is not None:
                        funnel["watches"] += 1
                        j += 1
                        if j >= len(grid) or grid[j] >= self.panel.end or not np.isfinite(data["close"][j]):
                            funnel["missing_confirmation"] += 1
                            continue
                        lo, hi = data["low"], data["high"]
                        invalid = lo[j] <= lo[i] - .35 * data["atr"][i] if side == 1 else hi[j] >= hi[i] + .35 * data["atr"][i]
                        if invalid:
                            funnel["invalidated"] += 1
                            continue
                        if not confirmation.iloc[j]:
                            funnel["expired"] += 1
                            continue
                    ref = data["ask_close" if side == 1 else "close"][j]
                    atr = data["atr"][j]
                    risk = (1.25 if scope == "fx" else 1.65) * atr
                    if stop == "structure":
                        extreme = min(data["low"][i:j+1]) if side == 1 else max(data["high"][i:j+1])
                        risk = max(.8 * atr, side * (ref - extreme) + .15 * atr)
                    funnel["confirmed"] += 1
                    add(j, side, ref, risk, at if confirmation is not None else None)
        return sorted(rows, key=lambda r: (r["at"], r["symbol"], r["side"])), dict(funnel)

    def trade(self, e, cfg, delay=5, stress=False, detailed=False):
        s, side, at, ref, risk = (e[k] for k in ("symbol", "side", "at", "entry", "risk"))
        take = cfg["target"]
        times, values = self.times[s], self.values[s]
        arrival, expiry = at + delay, at + cfg["hold"]
        begin, i = times.searchsorted([at, arrival])
        if i >= len(times) or times[i] != arrival:
            return {"state": "missing_arrival"}
        q = values[i]
        contract = 100 if s == "XAUUSD" else 5000 if s == "XAGUSD" else 100000
        def slip(price):
            if s == "XAUUSD":
                return .05 if stress else .02
            return price * (1.5 if stress else .5) / 10000
        entry_quote = q[4 if side == 1 else 0]
        entry = entry_quote + side * slip(entry_quote)
        signed_sl = side * ref - risk
        signed_tp = side * ref + risk * take
        opening = 0 if side == 1 else 4
        adverse = 2 if side == 1 else 5
        favorable = 1 if side == 1 else 6
        before = values[begin:i]
        if delay and (begin == i or times[begin] != at
                      or np.any(values[begin+1:i+1, 9] - values[begin:i, 10] > 300000)):
            return {"state": "missing_prearrival"}
        if len(before) and ((side * before[:, adverse] <= signed_sl).any() or (side * before[:, favorable] >= signed_tp).any()):
            return {"state": "invalid_before_arrival"}
        mark = side * q[opening]
        if mark <= signed_sl or mark >= signed_tp:
            return {"state": "invalid_before_arrival"}
        deviation = side * (entry - ref) / risk
        if abs(deviation) > cfg.get("zone", .35) or side * entry >= signed_tp:
            return {"state": "outside_entry_zone", "deviation_r": deviation}
        # The timeout uses the first quote in the expiry minute. The following minute's range is never borrowed.
        limit = min(expiry, self.panel.end)
        end = times.searchsorted(limit)
        path = values[i:end]
        if not len(path):
            return {"state": "unresolved_cutoff"}
        gap = first(path[1:, 9] - path[:-1, 10] > 300000) + 1
        path = path[:gap]
        high, low = side * path[:, favorable], side * path[:, adverse]
        stops = np.full(len(path), signed_sl)
        if cfg.get("runner_stop") in ("fee_be", "trail"):
            trigger = first(high >= side * ref + .75 * risk)
            change = trigger + 1  # Only previously closed-minute information can adjust the stop.
            if change < len(path):
                fee_reserve = 2 * (5. if stress else 3.5) * self.fx(s[3:], arrival) / contract
                stops[change:] = side * entry + slip(entry) + fee_reserve
                if cfg["runner_stop"] == "trail":
                    peak = np.maximum.accumulate(high[trigger:-1])
                    stops[change:] = np.maximum(stops[change:], peak - .65 * risk)
        sl, tp = first(low <= stops), first(high >= signed_tp)
        j = min(sl, tp)
        fees = 5. if stress else 3.5
        if j < len(path):
            exit_at = int(times[i+j])
            stopped = sl <= tp
            signed_exit = min(stops[j], side * path[j, opening]) if stopped else signed_tp
            state = "stop" if stopped else "target"
        else:
            if gap < end - i:
                return {"state": "unresolved_gap"}
            if limit < expiry or end >= len(times) or times[end] != expiry or expiry >= self.panel.end:
                return {"state": "unresolved_cutoff" if expiry >= self.panel.end else "unresolved_gap"}
            if values[end, 9] - path[-1, 10] > 300000:
                return {"state": "unresolved_gap"}
            signed_exit = side * values[end, opening]
            exit_at = int(times[end])
            state = "time"
        rate_in = self.fx(s[3:], arrival)
        rate_out = self.fx(s[3:], exit_at)
        if not np.isfinite(rate_in + rate_out):
            return {"state": "unresolved_conversion"}
        cost = fees * (rate_in + rate_out) / contract
        carry_days = financing_units(arrival, exit_at)
        carry = ref * carry_days * (.0002 if stress else .0001)
        net = (signed_exit - side * entry - slip(abs(signed_exit)) - cost - carry) / risk
        result = dict(state=state, net_r=net, exit_at=exit_at, deviation_r=deviation)
        if detailed:
            end_j = min(j + 1, len(path))
            # Bounds within exit minute; ordering of its non-triggering extremum is unknown.
            excursions = (high[:end_j] - side * entry) / risk
            underwater = (low[:end_j] - side * entry) / risk
            touches = {}
            original_stop = first(low <= signed_sl)
            for ratio in TARGETS:
                k = first(high >= side * ref + ratio * risk)
                if k < original_stop and k < len(path):
                    touches[str(ratio)] = int(times[i+k] - arrival)
            result.update(entry=entry, first_quote_ms=int(q[9]), stop=side * signed_sl, target=side * signed_tp,
                          exit_time_bounds_ms=([int(path[j,9]),int(path[j,10])] if j<len(path)
                                               else [int(values[end,9]),int(values[end,9])]),
                          exit_before_slip=side * signed_exit, quote_per_usd_entry=rate_in, quote_per_usd_exit=rate_out,
                          spread=q[4]-q[0], commission_quote=cost, financing_quote=carry, effective_rr=(take-deviation)/(1+deviation),
                          holding_min=exit_at-arrival, mfe_r_bound=max(0., float(excursions.max())),
                          original_stop_min=(int(times[i+original_stop]-arrival) if original_stop<len(path) else None),
                          mae_r_bound=min(0., float(underwater.min())), to_mfe_min=int(times[i+excursions.argmax()]-arrival),
                          giveback_r_bound=max(0., float(excursions.max()) - net), target_minutes_before_original_stop=touches,
                          simultaneous_levels=bool(j == sl == tp and j < len(path)))
        return result


def stats(outcomes):
    r = np.array([o["net_r"] for o in outcomes if "net_r" in o], dtype=float)
    pos, neg = r[r > 0], r[r < 0]
    return dict(completed=len(r), wins=len(pos), losses=len(neg), breakeven=int((r == 0).sum()),
                win_rate=float(len(pos)/len(r)) if len(r) else None,
                net_r=float(r.sum()), expectancy_r=float(r.mean()) if len(r) else None,
                mean_win_r=float(pos.mean()) if len(pos) else None, mean_loss_r=float(neg.mean()) if len(neg) else None,
                profit_factor=float(-pos.sum()/neg.sum()) if len(neg) else None,
                states=dict(Counter(o["state"] for o in outcomes)))
