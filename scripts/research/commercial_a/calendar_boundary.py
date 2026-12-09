"""Matched monthly accounting sensitivity at the first executable opening of each UTC month."""
from dataclasses import replace
from pathlib import Path
import pandas as pd

from accounts import Account, ARMS, MONTHLY
from diagnostic import summarize
from evaluation import lineup
from reference import FIRST, CUT, EVIDENCE, HOUR, context, identity, atomic_json
from transfer import NAME, load_prior, shock
from data import checksum


class OpeningCycleAccount(Account):
    def step(self, at):
        month = pd.Timestamp(at, unit="s", tz="UTC").strftime("%Y-%m")
        if self.stage == "FUNDED" and self.arm.mode == "monthly" and self.earning_month != month:
            quotes, _ = self.tape.prices(at)
            self.earning_month = month
            self.earning_anchor = self.liquidation_value(quotes, "o")
            self.month_book_anchor = self.balance
            self.debits_month = 0.
        super().step(at)


def compare(ctx, start, end):
    tape, raw, offers, trail, profile = ctx
    specs, streams = shock(tape, start, end)
    risk = next(a for a in ARMS if a.name == "F6-cushion-100")
    result = {}
    for policy, style in [(MONTHLY, "incumbent"), (risk, "replace-C6"),
                          (replace(risk, reserve=.085), "replace-C6")]:
        r, sig = lineup(raw, offers, streams, () if style == "incumbent" else (NAME,), style)
        label = f"{policy.name}/{style}/{policy.reserve}"
        result[label] = {}
        for cls in (Account, OpeningCycleAccount):
            a = cls(tape, sig, trail, start, end, "FUNDED", profile=profile, arm=policy, raw=r, sleeves=specs)
            for at in range(start, end, HOUR):
                a.step(at)
                if a.failure:
                    break
            result[label][cls.__name__] = dict(terminal=summarize(a, start, at+HOUR), events=a.events)
    return result


if __name__ == "__main__":
    out = {"benchmark":compare(context(), FIRST, CUT), "prior-2024":compare(*load_prior())}
    atomic_json(EVIDENCE/"calendar-boundary.json", dict(
        definition="opening quotes before settlement and opening exits versus first reference payout observation",
        data={n:checksum(EVIDENCE/n) for n in ("inputs.json","prior-2024-manifest.json","internal-freeze.json")},
        runtime=identity(), results=out))
    for period, arms in out.items():
        for k, pair in arms.items():
            print(period, k, [(v["terminal"]["payouts"], round(v["terminal"]["net_cash"], 2)) for v in pair.values()])

