"""Pure replay of a single synthetic FTMO Instant account, from inception."""
from datetime import datetime, timedelta, timezone
from fractions import Fraction
from zoneinfo import ZoneInfo

PRAGUE = ZoneInfo("Europe/Prague")


def utc(stamp):
    if not isinstance(stamp, datetime) or stamp.utcoffset() is None:
        raise ValueError("timezone-aware datetime required")
    return stamp.astimezone(timezone.utc)


def consistency(closed_days):
    """Return the 30% objective alone at a supported assessment anchor."""
    net = sum(closed_days.values())
    best = max(closed_days.values(), default=0)
    return dict(net=net, best=best, meets=net > 0 and 10 * best <= 3 * net)


def replay(initial, events, *, as_of, max_age):
    """Integer minor units. See README for sequencing and input contract."""
    if type(initial) is not int or initial <= 0 or not isinstance(max_age, timedelta) or max_age < timedelta(0):
        raise ValueError("positive initial capital and nonnegative freshness budget required")
    now = utc(as_of)
    balance = peak = initial
    daily_floor = initial - Fraction(3 * initial, 100)
    total_floor = initial - Fraction(initial, 10)
    day = previous = breach = reward = None
    days = {}

    def result(error=None):
        return dict(status="breached" if breach else "unknown" if error else "observed",
                    evidence_error=error, first_breach=breach, daily_floor=daily_floor,
                    total_floor=total_floor, peak=peak, last_consistency=reward)

    for seq, event in enumerate(events, 1):
        try:
            at = utc(event["at"])
            kind, amount, equity = (event[k] for k in ("kind","amount","equity"))
            number = event["seq"]
        except (KeyError, TypeError, ValueError):
            return result("missing or invalid fields")
        if type(number) is not int or number != seq or at > now or (previous and at < previous):
            return result("sequence gap, reversed clock or future evidence")
        if type(amount) is not int or type(equity) is not int:
            return result("integer minor units required")
        local = at.astimezone(PRAGUE)
        date = local.date()
        if seq == 1 and (kind != "open" or equity != initial):
            return result("inception required")
        if kind not in {"open","midnight","mark","close","withdrawal","objectives_met"}:
            return result("unknown event")
        if kind == "open" and seq != 1:
            return result("duplicate inception")
        if day is not None and date != day:
            if kind != "midnight" or date != day + timedelta(days=1) or local.time() != datetime.min.time():
                return result("missing Prague midnight evidence")
        elif kind == "midnight":
            return result("unexpected midnight")
        if kind == "withdrawal" and amount >= 0:
            return result("negative withdrawal required")
        if kind not in {"close","withdrawal"} and amount != 0:
            return result("noncash event changed balance")
        if kind == "midnight":
            daily_floor = balance - Fraction(3 * initial, 100)
            reward = dict(at=at, **consistency(days))
        balance += amount
        if kind == "close":
            days[date] = days.get(date, 0) + amount
            peak = max(peak, balance)
        if kind == "withdrawal":
            days.clear()
            reward = None
        if kind == "objectives_met":
            reward = dict(at=at, **consistency(days))
        total_floor = peak - Fraction(initial, 10)
        if breach is None and (equity < daily_floor or equity < total_floor):
            breach = dict(seq=seq, at=at, daily=equity < daily_floor, total=equity < total_floor)
        day, previous = date, at
    if previous is None or now - previous > max_age or now.astimezone(PRAGUE).date() != day:
        return result("missing, stale or overdue midnight evidence")
    return result()
