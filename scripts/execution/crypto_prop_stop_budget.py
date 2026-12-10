"""Cash available for one additional CFT Evaluation stop in the research preview."""
from math import isfinite

FEE = .00075
EXIT_SHORTFALL = .001 + .0035


def stop_cost(side, mark, stop):
    if side not in (-1, 1) or not all(isfinite(v) and v > 0 for v in (mark, stop)):
        raise ValueError("A positive verified mark, stop and valid side are required")
    trigger = min(mark, stop) if side > 0 else max(mark, stop)
    exit_price = trigger*(1-side*EXIT_SHORTFALL)
    return max(0., side*(mark-exit_price)+FEE*exit_price)


def available_units(equity, initial, day_open, positions, side, fill, stop, fraction):
    """positions contains (signed direction, positive base units, current mark, resting stop)."""
    if not all(isfinite(v) and v > 0 for v in (equity, initial, day_open)) or fraction not in (.5, 1.):
        raise ValueError("Invalid Evaluation account or stop allocation")
    floor = max(.965*day_open, .915*initial)
    available = equity-floor-.005*initial
    for direction, quantity, mark, protection in positions:
        if not isfinite(quantity) or quantity <= 0:
            raise ValueError("Positive open quantity required")
        available -= quantity*stop_cost(direction, mark, protection)
    if side*(fill-stop) <= 0:
        return 0.
    return fraction*max(0., available)/(stop_cost(side, fill, stop)+FEE*fill)
