"""Mission A historical account policies and instrumentation on the pinned V2 engine."""
from collections import Counter
from dataclasses import dataclass, replace
from statistics import mean

from reference import CAPITAL, CUT, DAY, HOUR, CONTROL, GUARDED, FinalCampaign
import crypto_prop_2step_campaign as fills
from crypto_prop_2step_signals import FVG, DONCHIAN
from crypto_prop_ten_coin import PULLBACK
from crypto_prop_profiles import MAJORS, evaluation_pnl
from crypto_prop_v2_final import FUNDED, RELATIVE, FinalTier
from crypto_prop_v2_lifecycle import eligible

EPS = 1e-7


@dataclass(frozen=True)
class Arm:
    name: str
    mode: str = "monthly"
    sizing: str = "reference"
    risk: float = .0055
    cost_engines: tuple = (FVG,PULLBACK)
    cooldown: bool = True
    cap: bool = True
    slots: int = 2
    engines: tuple = ()
    priority: str = ""
    target: float = .05
    retain: float = .10
    reserve: float = .015
    review_hours: int = 8
    calendar_lock: bool = True
    pause_fix: bool = True
    beta_budget: bool = False
    guarded: bool = False


MONTHLY = Arm("F5-monthly5")
F1 = replace(MONTHLY,name="F1-eval-entries-funded-size",cost_engines=(),cooldown=False)
F2 = replace(F1,name="F2-continue-phase2-risk",sizing="phase2")
ARMS = [
    replace(MONTHLY,name="F0",mode="reference",pause_fix=False),
    replace(MONTHLY,name="F4-pause-fix",mode="reference"),
    replace(MONTHLY,name="F5-rolling5",mode="rolling5",pause_fix=False),
    MONTHLY,F1,F2,
    *[replace(MONTHLY,name=f"F3-fixed-{n}",sizing="fixed",risk=n/10000) for n in (50,75,100,125,150)],
    replace(MONTHLY,name="F4-no-c1-cost",cost_engines=(PULLBACK,)),
    replace(MONTHLY,name="F4-no-c6-cost",cost_engines=(FVG,)),
    replace(MONTHLY,name="F4-no-cost",cost_engines=()),
    replace(MONTHLY,name="F4-no-cooldown",cooldown=False),
    replace(MONTHLY,name="F4-no-headroom",cap=False),
    replace(MONTHLY,name="F4-one-slot",slots=1),
    replace(MONTHLY,name="F4-c2-only",engines=(DONCHIAN,)),
    replace(MONTHLY,name="F4-rank-cost",priority="cost"),
    replace(MONTHLY,name="F4-beta-stop-budget",beta_budget=True),
    replace(MONTHLY,name="F5-monthly2",target=.02),
    replace(MONTHLY,name="F5-no-debit",mode="accumulate"),
    replace(MONTHLY,name="F5-retain-all",mode="shadow"),
    replace(MONTHLY,name="F5-no-review-delay",review_hours=0),
    replace(MONTHLY,name="F5-after-review-restart",calendar_lock=False),
    replace(MONTHLY,name="F5-reserve-principal",reserve=.085),
    replace(MONTHLY,name="F6-cushion-100",sizing="cushion",risk=.01),
    replace(MONTHLY,name="F6-cushion-075",sizing="cushion",risk=.0075),
]


class Account(FinalCampaign):
    def __init__(self,tape,offers,trail,start,end,stage,*,profile,arm,raw,post_pass=False,stress=None,sleeves=None):
        self.arm, self.raw, self.sleeves = arm,raw,sleeves or {}
        rule = RELATIVE if arm.guarded else FUNDED
        # The pinned cost check is retained for exact reference paths. Other arms can isolate either engine.
        original = arm.mode in ("reference","rolling5")
        lifecycle = replace(rule, cost_limit=.12 if original else 0., funded_buffer=.0125 if arm.cap else 0.,
                            cycle_harvest=.05 if arm.mode=="rolling5" else .02)
        super().__init__(tape,offers,trail,start,end,stage,profile={**profile,"max_concurrent":arm.slots},
                         lifecycle=lifecycle,tier=FinalTier(guard=arm.guarded),extension={},minutes={},
                         stress=stress or {})
        if post_pass:
            self.ready = start+HOUR
        self.funnel = Counter()
        self.blocked = Counter()
        self.hours = Counter()
        self.events = []
        self.secured = None
        self.wait_until = None
        self.next_month = None
        self.earning_anchor = CAPITAL
        self.earning_month = None
        self.month_book_anchor = CAPITAL
        self.debits_month = 0.
        self.target_5_at = None
        self.lock_observations = []
        self.observed_min = self.observed_peak = CAPITAL
        self.synced_dd = 0.
        self.bound_failure = False
        self.bounds_seen = 0
        self._in_bound = False
        self.last_nominal = 0.
        self.last_cap = 0.
        self.nominals = Counter()
        self.max_util = self.util_sum = self.exposure_sum = 0.
        self.account_hours = 0
        self.recovery_at = None
        self.recoveries = []
        self.prepared = set()

    def adverse_bound(self,quotes,marks):
        self._in_bound = True
        return super().adverse_bound(quotes,marks)

    def observe(self,value,at,peak=True):
        bounded = self._in_bound and not peak
        self._in_bound = False
        if bounded:
            self.bounds_seen += 1
        else:
            self.observed_min = min(self.observed_min,value)
            self.observed_peak = max(self.observed_peak,value)
            self.synced_dd = max(self.synced_dd,1-value/self.observed_peak)
        prev = self.failure
        super().observe(value,at,peak)
        if not prev and self.failure and bounded and len(self.positions)>1:
            self.bound_failure = True

    def nominal(self,equity):
        if self.stage != "FUNDED" or self.arm.sizing == "phase2":
            # CeilingCampaign explicitly implements sprint-only sizing. The generic helper
            # defaults to a defense tier in older serialized profiles without defense_enabled.
            phase = "PHASE_2" if self.stage == "FUNDED" else self.stage
            ramp = self.profile["evaluation_ramp"]
            if evaluation_pnl(equity, CAPITAL) >= ramp["sprint_trigger"]:
                return ramp["sprint_risk"][phase]
            return self.profile["risk_per_trade"][phase]
        if self.arm.sizing == "fixed":
            return self.arm.risk
        if self.arm.sizing == "cushion":
            floor = max(CAPITAL*(1+self.profile["static_floor_guard"]),
                        self.day_open*(1+self.profile["daily_loss_guard"]))
            reserved = sum(self.remaining_stop_cost(p,self.tape.mark[s][self.at]["o"]) for s,p in self.positions.items())
            # No increase below the initial-equity allocation. Reserve 65% of the smaller remaining loss budget.
            return min(self.arm.risk,max(0.,(.35*(equity-floor)-reserved)/equity))
        return self.profile["funded_throttle"]["reduced_risk"] if self.reduced else self.profile["risk_per_trade"]["FUNDED"]

    def risk_fraction(self,equity):
        self.last_nominal = self.nominal(equity)
        if self.stage != "FUNDED" or self.arm.sizing == "reference":
            self.last_cap = super().risk_fraction(equity)
        else:
            signal, quotes = self._entry_context
            self.last_cap = self.finalize_entry_risk(self.last_nominal,equity,signal,quotes)
        return self.last_cap

    def fixed_reward(self,engine):
        return self.sleeves[engine]["reward"] if engine in self.sleeves else super().fixed_reward(engine)

    def opening_stops(self,quotes):
        super().opening_stops(quotes)
        for symbol,p in list(self.positions.items()):
            spec=self.sleeves.get(p.signal.engine)
            if spec and self.at>=p.opened+spec["hours"]*HOUR:
                self.exit(symbol,quotes[symbol]["o"],self.at,"TIME_EXIT")

    def enter(self,signal,quotes,marks):
        self.funnel["attempted"] += 1
        if self.arm.pause_fix and self.paused:
            self.blocked["daily_pause"] += 1
            return
        if self.stage=="FUNDED":
            if self.secured is not None or (self.next_month and self.month==self.next_month):
                self.blocked["cycle_lock"] += 1
                return
            if self.arm.engines and signal.engine not in self.arm.engines:
                self.blocked["strategy"] += 1
                return
            if self.arm.mode not in ("reference","rolling5") and signal.engine in self.arm.cost_engines:
                raw,fill,stop=self.entry_prices(signal,quotes)
                distance=signal.side*(fill-stop)
                if distance>0 and 2*(fills.TAKER+fills.SLIP)*raw/distance>.12:
                    self.blocked["cost_"+signal.engine] += 1
                    return
            if not self.arm.cooldown:
                self.resume_at = 0
            if self.arm.beta_budget and signal.symbol not in MAJORS and any(p.signal.side==signal.side for p in self.positions.values()):
                # Additional cap on same-direction beta; the original alt slot restriction still applies.
                self.blocked["same_direction"] += 1
                return
        before = self.counters.copy()
        count=len(self.entries)
        equity=self.equity(marks,"o")
        super().enter(signal,quotes,marks)
        if len(self.entries)==count:
            reasons=self.counters-before
            reason=next((k for k in reasons if k.endswith(("reject","rejected","rejections","excluded"))),None)
            if reason=="profile_slot_rejections":
                reason=("slots" if len(self.positions)>=self.profile["max_concurrent"] else
                        "same_symbol" if signal.symbol in self.positions else "alt_bucket")
            self.blocked[reason or next(iter(reasons),"other")] += 1
            return
        e=self.entries[-1]
        e.update(nominal_pct=self.last_nominal*100, capped_pct=self.last_cap*100, equity_before=equity,
                 liability=e["risk_pct"]*equity/100,protected_state=self.reduced)
        self.nominals[round(self.last_nominal*100,6)] += 1
        self.funnel["admitted"] += 1

    def _mark_cycle(self,quotes,field,at):
        flat=self.liquidation_value(quotes,field)
        if min(self.balance,flat)+sum(p["gross"] for p in self.payouts) >= CAPITAL*1.05-EPS and self.target_5_at is None:
            self.target_5_at=at
        return flat

    def payout(self,quotes,field,at,month_end=False):
        if self.stage!="FUNDED":
            return super().payout(quotes,field,at,month_end)
        flat=self._mark_cycle(quotes,field,at)
        if self.arm.mode in ("reference","rolling5"):
            n=len(self.payouts)
            super().payout(quotes,field,at,month_end)
            if len(self.payouts)>n:
                self.observed_peak-=self.payouts[-1]["gross"]
            return
        was_locked=self.locked
        self.locked=True
        try:
            super().payout(quotes,field,at,month_end)
        finally:
            self.locked=was_locked
        if self.failure or self.arm.mode=="accumulate":
            return
        # Guards may have closed inventory. Calendar P&L accounts for inventory carried into the month.
        flat=self.liquidation_value(quotes,field)
        if self.earning_month!=self.month:
            self.earning_month=self.month
            self.earning_anchor=flat
            self.month_book_anchor=self.balance
            self.debits_month=0.
        if self.next_month==self.month:
            return
        if self.secured is None:
            booked=self.balance-self.month_book_anchor+self.debits_month
            earned=min(booked,flat-self.earning_anchor+self.debits_month)
            if earned < self.arm.target*CAPITAL-EPS or self.paused:
                return
            self.flatten(quotes,field,at,"TARGET_LOCK")
            self.observe(self.balance,at)
            if self.failure or self.balance-self.earning_anchor+self.debits_month < self.arm.target*CAPITAL-EPS:
                return
            self.secured=dict(target_at=at,secured_at=at,net_secured=self.balance-self.earning_anchor+self.debits_month,
                              balance=self.balance,traded_days=len(self.cycle_days),anchor=self.cycle_anchor,
                              cycle_month=self.month)
            self.events.append(self.secured)
        if self.wait_until is None:
            if not eligible(at,self.cycle_anchor,self.cycle_days):
                return
            floor=self.payout_floor()+CAPITAL*self.arm.reserve
            gross=min(self.secured["net_secured"]*(1-self.arm.retain),self.balance-floor)
            if gross<.0075*CAPITAL-EPS:
                return
            self.secured.update(eligible_at=at,request_at=at,review_hours=self.arm.review_hours,reserve=floor,
                                requested_gross=gross)
            self.wait_until=at+self.arm.review_hours*HOUR
        if at<self.wait_until:
            return
        event=self.secured
        gross=event["requested_gross"] if self.arm.mode!="shadow" else 0.
        self.balance-=gross
        self.observed_peak-=gross
        self.peak=max(self.balance,self.peak-gross)
        self.day_open-=gross/.95
        self._month_debits+=gross
        self.debits_month+=gross
        self.monthly["gross_debit"]+=gross
        event.update(debit_at=at,gross=gross,cash80=.8*gross,retained_profit=event["net_secured"]-gross,
                     balance_after=self.balance,internal_cushion=self.balance-self.payout_floor())
        if gross:
            self.payouts.append(dict(at=at,month=self.month,gross=gross,cash80=.8*gross,cash90=.9*gross))
        if self.arm.calendar_lock:
            self.next_month=self.month
        self.earning_anchor=self.month_book_anchor=self.balance
        self.debits_month=0.
        self.cycle_anchor,self.cycle_balance=at,self.balance
        self.cycle_days.clear()
        self.cycle_cash.clear()
        self.secured=self.wait_until=None

    def prepare_month(self,at):
        if self.stage != "FUNDED" or self.arm.mode not in ("monthly","shadow"):
            return
        if self.earning_month is not None and at % DAY:
            return
        month = fills.iso(at)[:7]
        if self.earning_month != month:
            quotes, _ = self.tape.prices(at)
            self.earning_month = month
            self.earning_anchor = self.liquidation_value(quotes,"o")
            self.month_book_anchor = self.balance
            self.debits_month = 0.

    def step(self,at):
        stage=self.stage
        self.prepare_month(at)
        if self.arm.pause_fix and self.day!=at//DAY:
            self.paused=False
        raw=len(self.raw.get(at,()))
        offered=self.signals.get(at,())
        self.funnel["raw"]+=raw
        self.funnel["confirmed"]+=len(offered)
        previous=self.signals
        if self.arm.priority=="cost" and len(offered)>1:
            q,_=self.tape.prices(at)
            def cost(signal):
                price,fill,stop=self.entry_prices(signal,q)
                return price/max(1e-12,signal.side*(fill-stop))
            self.signals={at:sorted(offered,key=cost)}
        try:
            super().step(at)
        finally:
            self.signals=previous
        quotes, marks=self.tape.prices(at)
        value=self.equity(marks,"c")
        notional=sum(marks[s]["c"]*p.quantity for s,p in self.positions.items())
        util=notional/max(value,1.)
        self.util_sum+=util
        self.max_util=max(self.max_util,util)
        self.exposure_sum+=sum(self.remaining_stop_cost(p,marks[s]["c"]) for s,p in self.positions.items())/max(value,1.)
        self.account_hours+=1
        self.hours["occupied"]+=int(bool(self.positions))
        self.hours["reduced_state"]+=int(self.reduced)
        self.hours["locked"]+=int(self.locked or self.secured is not None or self.next_month==self.month)
        self.hours["review"]+=int(self.wait_until is not None)
        self.hours["awaiting_eligibility"]+=int(self.secured is not None and self.wait_until is None)
        self.hours["paused"]+=int(self.paused)
        if self.reduced and self.recovery_at is None:
            self.recovery_at=at
        if not self.reduced and self.recovery_at is not None:
            self.recoveries.append((at-self.recovery_at)/HOUR)
            self.recovery_at=None
        if stage!=self.stage:
            self.observed_peak=CAPITAL

