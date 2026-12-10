"""Measured follow-ups to the first discovery generation."""
from collections import Counter
from functools import lru_cache
import numpy as np
from market import asset, clock
from paper import session


def second_generation():
    configs = []
    def add(scope, rule, tf, stop, hold, targets, **options):
        configs.extend(dict(generation=2, scope=scope, rule=rule, timeframe=tf, stop=stop, hold=hold,
                            target=t, **options) for t in targets)
    for parent in ("pullback", "asia_accept", "trend_cross", "activity_accept"):
        for rule in ("patient_retest", "failed_acceptance"):
            add("fx", rule, 15, "atr", 120, (.75, 1., 1.5), parent=parent)
    for tf in (30, 60):
        for rule in ("swing_reclaim", "pullback", "band_return"):
            add("fx", rule, tf, "structure", 240, (.75, 1., 1.5))
    for scope in ("gold", "silver"):
        for tf in (5, 30):
            for rule in ("band_return", "pullback"):
                add(scope, rule, tf, "structure", 120, (.75, 1., 1.5))
    for scope, rule in (("silver", "swing_reclaim"), ("silver", "pullback"), ("gold", "gold_h1")):
        for policy in ("original_stop", "fee_be", "trail"):
            native = rule == "gold_h1"
            add(scope, rule, 60 if native else 15, "source" if native else "atr", 120, (.75,), exit_policy=policy)
    return configs


@lru_cache(maxsize=None)
def retests(replay, parent, rule):
    proposals, _ = replay.entries("fx", parent, 15, "atr")
    confirmed, counts = [], Counter()
    used = set()
    for e in proposals:
        counts["raw"] += 1
        counts["watches"] += 1
        at, side, s, risk, ref = (e[k] for k in ("at", "side", "symbol", "risk", "entry"))
        frame = replay.panel.bars(s, 5)
        for t in range(at + 5, at + 31, 5):
            if t >= replay.panel.end or t not in frame.index:
                counts["missing_confirmation"] += 1
                break
            bar = frame.loc[t]
            if not np.isfinite(bar.close):
                counts["missing_confirmation"] += 1
                break
            high = (bar.high if side == 1 else -bar.ask_low) - side * ref
            low = (bar.low if side == 1 else -bar.ask_high) - side * ref
            close = side * (bar.close - ref)
            body = side * (bar.close - bar.bid)
            if high >= .75 * risk or low <= -risk:
                counts["invalidated"] += 1
                break
            patient = rule == "patient_retest"
            trigger = (low <= -.30 * risk and close >= -.15 * risk and body > 0) if patient else (
                low <= -.45 * risk and close < -.35 * risk and body < 0)
            if trigger:
                direction = side if patient else -side
                key = (t, s, direction)
                if key in used:
                    counts["duplicate_trigger"] += 1
                    break
                used.add(key)
                market_clock = clock([t]).iloc[0]
                confirmed.append(dict(e, at=t, watch=at, side=direction, rule=rule, parent=parent,
                                      entry=bar.ask_close if direction == 1 else bar.close, timeframe=5,
                                      session=session(market_clock), day=market_clock.day, spread=bar.ask_close-bar.close))
                counts["confirmed"] += 1
                break
        else:
            counts["expired"] += 1
    return sorted(confirmed, key=lambda e: (e["at"], e["symbol"], e["side"])), dict(counts)


def entries(replay, cfg):
    if cfg["rule"] in ("patient_retest", "failed_acceptance"):
        return retests(replay, cfg["parent"], cfg["rule"])
    return replay.entries(cfg["scope"], cfg["rule"], cfg["timeframe"], cfg["stop"])


def third_generation():
    groups = {"fx": ["second_test", "liquidity_return", "overnight_pressure"],
              "gold": ["second_test", "liquidity_return", "metal_residual", "solo_dislocation"],
              "silver": ["second_test", "liquidity_return", "metal_residual", "solo_dislocation"]}
    return [dict(generation=3, scope=scope, rule=rule, timeframe=tf, stop="structure", hold=180, target=t)
            for scope, names in groups.items() for rule in names for tf in (15, 30) for t in (.75, 1.25)]


def third_masks(panel, symbol, tf, rule, side, f):
    close, op = side * f.close, side * f.bid
    high, low = (f.high, f.low) if side == 1 else (-f.low, -f.high)
    if rule == "second_test":
        # Old 4-bar low, a bounce, then a second attempt on lower relative activity.
        old_low = low.shift(4).rolling(4).min()
        bounce = high.shift().rolling(3).max() - old_low
        raw = ((low - old_low).abs() < .30 * f.atr) & (bounce > 1.3 * f.atr) & (
            f.activity < f.activity.shift(4).rolling(4).max() * .8) & (close > old_low)
        confirm = (close > high.shift()) & (close > op)
    elif rule == "liquidity_return":
        usual = f.spread.shift().rolling(12).median()
        raw = (f.spread > usual + .03 * f.atr) & (side * f.move < -1) & (f.span > 1)
        confirm = (f.spread < f.spread.shift() * .6) & (close > op) & (close > close.shift())
    elif rule == "overnight_pressure":
        inside = (f.london > 120) & (f.london <= 420)
        overnight = close.where(inside).groupby(f.day)
        net = overnight.transform("last") - overnight.transform("first")
        full = overnight.transform("count") == 300 // tf
        raw = f.london.between(480, 570) & full & (net > 1.2 * f.atr) & (close < op) & (low < low.shift())
        confirm = (close > high.shift()) & (close > op)
    elif rule in ("metal_residual", "solo_dislocation"):
        own = side * f.move
        raw = (own < -1.1) & (close > low + .35 * (high - low))
        if rule == "metal_residual":
            other = side * panel.features("XAGUSD" if symbol == "XAUUSD" else "XAUUSD", tf).move
            raw &= (own - other < -1.4) & (other > -.5)
        confirm = (close > op) & (low >= low.shift() - .1 * f.atr)
    else:
        raise ValueError(rule)
    return raw, confirm


def alternative_exit(replay, e, cfg, delay, stress, detailed):
    first = replay.trade(e, cfg, delay, stress, detailed)
    if first["state"] != "target":
        return first
    runner = replay.trade(e, dict(cfg, target=1.5, runner_stop=cfg["exit_policy"]), delay, stress, detailed)
    if "net_r" not in runner:
        return dict(state="unresolved_runner", tp1=True, banked_r=.5*first["net_r"])
    net=.5*(first["net_r"]+runner["net_r"])
    if detailed:
        runner=dict(runner,giveback_r_bound=max(0.,runner["mfe_r_bound"]-net))
    return dict(runner, net_r=net, state="partial_"+runner["state"],
                tp1=True, tp2=runner["state"] == "target", first_exit_at=first["exit_at"],
                first_leg_r=first["net_r"], runner_r=runner["net_r"])
