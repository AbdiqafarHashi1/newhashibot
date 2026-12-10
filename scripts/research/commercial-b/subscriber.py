"""Cost and fill an immutable confirmed plan from native five-minute bars."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone, timedelta
import numpy as np

from panel import DAY, FIVE, HOUR, stamp

FOLDS = {
    "discovery": ("2025-06-01", "2025-09-01"),
    "selection": ("2025-09-01", "2025-10-01"),
    "transfer": ("2025-10-01", "2025-12-01"),
}
NAIROBI = timezone(timedelta(hours=3))


def local_day(t):
    return datetime.fromtimestamp(t / 1000, tz=NAIROBI).date().isoformat()


def day_grid(a, b):
    start = datetime.fromtimestamp(a / 1000, tz=NAIROBI).date()
    end = datetime.fromtimestamp((b - 1) / 1000, tz=NAIROBI).date()
    return [(start + timedelta(days=i)).isoformat() for i in range((end-start).days+1)]


@dataclass(frozen=True)
class Geometry:
    entry: float
    stop: float
    target: float
    width: float


def geometry(offer, cfg):
    risk = cfg["width"] * offer.atr
    return Geometry(offer.entry, offer.entry - offer.side*risk, offer.entry + offer.side*risk*cfg["target"], risk)


def partial_exit(rows, funding, side, entry, plan, first, fill_at, complete_horizon):
    quantity = 1.
    cash = 0.
    carry = 0.
    ambiguity = False
    for i,(opened,high,low,close) in enumerate(rows):
        if not np.isfinite([opened,high,low,close]).all():
            return dict(status="open_path_gap",until=fill_at+len(rows)*FIVE)
        if i:
            carry += quantity * funding[i]
        adverse,favorable = (low,high) if side==1 else (high,low)
        stop = plan.stop if quantity==1 else plan.entry
        target = first if quantity==1 else plan.target
        if side*(adverse-stop)<=0:
            exit_price=side*min(side*opened,side*stop)
            status="stop" if quantity==1 else "partial_then_protected_stop"
            ambiguity |= side*(favorable-target)>=0
        else:
            if quantity==1 and side*(favorable-first)>=0:
                cash += .5*first
                quantity=.5
                # Both the reclaim to the protected stop and the path to TP2 are
                # possible after TP1 in this bar. Charge the adverse ordering.
                if side*(adverse-plan.entry)<=0:
                    exit_price,status=plan.entry,"partial_then_protected_stop"
                    ambiguity=True
                    break
            if quantity==.5 and side*(favorable-plan.target)>=0:
                exit_price,status=plan.target,"partial_then_target"
            elif i==len(rows)-1:
                if not complete_horizon:
                    return dict(status="open_at_cutoff",until=fill_at+len(rows)*FIVE)
                exit_price,status=close,"time_exit" if quantity==1 else "partial_then_time"
            else:
                continue
        break
    cash += quantity * exit_price
    until=fill_at+(i+1)*FIVE
    if not np.isfinite(carry):
        return dict(status="funding_unknown",until=until)
    return dict(status=status,until=until,filled_at=fill_at,entry=float(entry),exit=float(cash),
                ambiguous=bool(ambiguity),gross_r=float(side*(cash-entry)/plan.width),
                funding_r=float(side*carry/plan.width),side_notional_r=float((entry+cash)/plan.width))


def trade(tape, offer, cfg, lag, end, *, plan=None):
    plan = plan if plan is not None else geometry(offer, cfg)
    side = offer.side
    start = (offer.at-tape.start)//FIVE
    fill = start + lag//5
    limit = min(start + cfg["hours"]*12, (end-tape.start)//FIVE)
    bars = tape.native[offer.symbol]
    reference_end = tape.start + limit*FIVE
    def unavailable(status):
        return dict(status=status, until=reference_end)
    if min(plan.stop, plan.target) <= 0 or fill >= limit:
        return unavailable("invalid_plan")
    before = bars[start:fill]
    if not np.isfinite(before).all():
        return unavailable("gap_before_entry")
    adverse = 2 if side == 1 else 1
    favorable = 1 if side == 1 else 2
    first_target = plan.entry + side*cfg["partial"]*plan.width if "partial" in cfg else plan.target
    for row in before:
        if side*row[adverse] <= side*plan.stop:
            return unavailable("invalidated_before_arrival")
        if side*row[favorable] >= side*first_target:
            return unavailable("target_before_arrival")
    entry = bars[fill,0]
    if not np.isfinite(entry):
        return unavailable("entry_gap")
    if side*(entry-plan.stop) <= 0 or side*(first_target-entry) <= 0 or abs(entry-plan.entry) > .35*plan.width:
        return unavailable("outside_entry_zone")
    rows = bars[fill:limit]
    complete_horizon = limit == start + cfg["hours"]*12
    if "partial" in cfg:
        return partial_exit(rows,tape.funding[offer.symbol][fill:limit],side,entry,plan,first_target,
                            tape.start+fill*FIVE,complete_horizon)
    stopped = side*rows[:,adverse] <= side*plan.stop
    hit = side*rows[:,favorable] >= side*plan.target
    gap = ~np.isfinite(rows).all(axis=1)
    touches = np.flatnonzero(stopped | hit | gap)
    n = int(touches[0]) if len(touches) else len(rows)-1
    if gap[n]:
        return unavailable("open_path_gap")
    if stopped[n]:
        exit_price = side*min(side*rows[n,0], side*plan.stop)
        status = "stop"
    elif hit[n]:
        exit_price, status = plan.target, "target"
    else:
        if not complete_horizon:
            return unavailable("open_at_cutoff")
        exit_price, status = rows[n,3], "time_exit"
    # A close at the end is before settlement at the following open.
    carry = tape.funding[offer.symbol][fill+1:fill+n+1]
    until = tape.start+(fill+n+1)*FIVE
    if not np.isfinite(carry).all():
        return dict(status="funding_unknown", until=until)
    return dict(status=status, until=until, filled_at=tape.start+fill*FIVE,
                entry=float(entry), exit=float(exit_price), ambiguous=bool(stopped[n] and hit[n]),
                gross_r=float(side*(exit_price-entry)/plan.width),
                funding_r=float(side*carry.sum()/plan.width),
                side_notional_r=float((entry+exit_price)/plan.width))


def result_stats(values):
    net = np.asarray(values, dtype=float)
    gain, loss = net[net > 0].sum(), -net[net < 0].sum()
    return dict(completed=len(net), wins=int((net > 0).sum()), losses=int((net < 0).sum()),
                breakeven=int((net == 0).sum()), net_r=float(net.sum()),
                expectancy_r=float(net.mean()) if len(net) else 0.,
                profit_factor=float(gain/loss) if loss else None,
                win_rate=float((net > 0).mean()) if len(net) else None)


def evaluate(tape, streams, configs, fold, ledger=False, interval=None):
    a,b = map(stamp, interval if interval else FOLDS[fold])
    days = day_grid(a,b)
    first, stop = a + DAY, b - DAY
    configs = {cfg["family"]: cfg for cfg in configs}
    events = []
    watch_count = 0
    for (family, side), (watches, offers) in streams.items():
        if family not in configs:
            continue
        watch_count += int(watches.loc[(watches.index >= first) & (watches.index < stop)].sum().sum())
        events.extend(e for e in offers if first <= e.watch_at and e.at < stop)
    events.sort(key=lambda e:(e.at,-e.priority,e.symbol,e.family,-e.side))
    outcomes = {lag: [] for lag in (0,5,15)}
    admissions = Counter()
    occupied = {}
    reasons = Counter()
    rows = []
    last_hour = None
    for offer in events:
        hour = offer.at // HOUR
        if hour != last_hour:
            batch_sides = set()
            batch_assets = set()
            last_hour = hour
        if offer.symbol in batch_assets:
            reasons["same_batch_symbol"] += 1
            continue
        if offer.at < occupied.get(offer.symbol, 0):
            reasons["existing_reference"] += 1
            continue
        if offer.side in batch_sides:
            reasons["same_batch_direction"] += 1
            continue
        batch_sides.add(offer.side)
        batch_assets.add(offer.symbol)
        cfg = configs[offer.family]
        plan = geometry(offer,cfg)
        if min(plan.stop,plan.target) <= 0:
            reasons["bad_geometry"] += 1
            continue
        daily = local_day(offer.at)
        admissions[daily] += 1
        arrivals = {lag:trade(tape,offer,cfg,lag,b) for lag in outcomes}
        occupied[offer.symbol] = arrivals[0]["until"]
        for lag, trade_row in arrivals.items():
            outcomes[lag].append((offer, daily, trade_row))
        if ledger:
            rows.append(dict(signal_id=f"{offer.family}/{offer.symbol}/{offer.side}/{offer.watch_at}",
                             watch_at=offer.watch_at, confirmed_at=offer.at, day=daily, symbol=offer.symbol,
                             side=offer.side, regime=offer.regime, family=offer.family, price=plan.entry,
                             entry_min=max(plan.entry-.35*plan.width,plan.stop if offer.side==1 else plan.target),
                             entry_max=min(plan.entry+.35*plan.width,plan.target if offer.side==1 else plan.stop),
                             stop=plan.stop, target=plan.target, arrivals=arrivals))
    arms = {}
    for lag, outcomes_at_lag in outcomes.items():
        costs = {}
        for fee in (8,15):
            daily_net = defaultdict(list)
            groups = defaultdict(list)
            net = []
            for offer, day, row in outcomes_at_lag:
                if "gross_r" not in row:
                    continue
                r = row["gross_r"] - row["funding_r"] - fee/10000*row["side_notional_r"]
                net.append(r)
                daily_net[day].append(r)
                for label in (offer.symbol, offer.regime, "long" if offer.side == 1 else "short"):
                    groups[label].append(r)
            costs[fee] = dict(**result_stats(net), months={
                month:result_stats([x for day in days if day.startswith(month) for x in daily_net[day]])
                for month in sorted({day[:7] for day in days if a <= stamp(day) < b})},
                daily_net_r={day:sum(daily_net[day]) for day in days},
                attribution={k:result_stats(v) for k,v in groups.items()})
        arms[lag] = dict(costs=costs, status_counts=dict(Counter(t["status"] for _,_,t in outcomes_at_lag)),
                         ambiguous_stop_first=sum(t.get("ambiguous",False) for _,_,t in outcomes_at_lag))
    count = sum(admissions.values())
    stress = arms[15]["costs"][15]
    result = dict(configs=list(configs.values()), fold=fold, raw_watches=watch_count,
                  confirmed=len(events), selection_rejections=dict(reasons),
                  publishable=count, modeled_per_nairobi_day=count/len(days),
                  zero_days=sum(not admissions[d] for d in days), daily={d:admissions[d] for d in days},
                  transport_delivered=None, arms=arms,
                  **{k:stress[k] for k in ("completed","net_r","expectancy_r","profit_factor","win_rate")})
    return result, rows
