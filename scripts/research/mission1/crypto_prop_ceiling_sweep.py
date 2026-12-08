"""Run the single frozen 54-cell CFT evaluation search."""
from copy import deepcopy
from itertools import product
import gzip
from hashlib import sha256
import json
from statistics import median

from crypto_prop_2step_campaign import CAPITAL, Tape, iso
from crypto_prop_2step_data import epoch, load_campaign
from crypto_prop_equity_ramp_replay import OUT as BASELINE, SprintOnly
from crypto_prop_profiles import PHASES, evaluation_pnl
from crypto_prop_ten_coin import (
    C6_QUALITY, DAY, PULLBACK, ROOT, SYMBOL_UNIVERSE, compact, engine_counts,
    macro_filter, pullbacks, raw_lineup,
)

OUT = ROOT/'crypto-prop-ceiling-sweep-20261208'
BASE = ((.0135,.012),(.015,.0135),(.0165,.0145))
TRIGGERS = (.015,.02,.025)
SPRINT = ((.0185,.0165),(.02,.018),(.022,.0195))
FIRM_BREACH = {'DAILY_LOSS','STATIC_LOSS'}
TRAINING_END = epoch('2026-01-01')


class CeilingCampaign(SprintOnly):
    def __init__(self,*args,profile,strict_signals=None):
        super().__init__(*args,profile=profile)
        self.strict_signals = strict_signals

    def risk_fraction(self,equity):
        if self.stage == 'FUNDED':
            return super().risk_fraction(equity)
        settings = self.profile['evaluation_ramp']
        allocation = (settings['sprint_risk'] if evaluation_pnl(equity,CAPITAL)>=settings['sprint_trigger']
                      else self.profile['risk_per_trade'])
        return allocation[self.stage]

    def enter(self,signal,quotes,marks):
        if (self.stage != 'FUNDED' and self.strict_signals is not None and signal.engine == PULLBACK
                and (self.at,signal) not in self.strict_signals):
            self.counters['eval_c6_quality_rejections'] += 1
            return
        return super().enter(signal,quotes,marks)


def summarize(cases):
    durations = [(c['full_at']-c['start'])/DAY for c in cases if c['full_at'] is not None]
    count = len(durations)
    paid = sum(c['paid_at'] is not None for c in cases)
    return dict(starts=len(cases),phase1=sum(c['phase1_at'] is not None for c in cases),full=count,
                under30=sum(days<30 for days in durations),median_days=median(durations) if count else None,
                paid=paid,payout_rate=paid/count if count else 0.,
                firm_breaches=sum(c['full_at'] is not None and c['failure'] in FIRM_BREACH for c in cases),
                guard_stops=sum(c['full_at'] is not None and c['failure']=='STATIC_GUARD' for c in cases))


def metrics(case):
    phases = case['phases']
    return dict(start=case['start'],phase1_at=phases[0]['passed_at'] if phases else None,full_at=phases[-1]['passed_at'] if len(phases)==2 else None,
                failure=case['failure'],failure_at=case['failure_at'],
                paid_at=case['payouts'][0]['at'] if case['payouts'] else None)


def rank(row, subset='overall'):
    s = row[subset]
    return (-s['full'],-s['under30'],s['median_days'] if s['median_days'] is not None else float('inf'),row['id'])


def safety(summary):
    return summary['full']>0 and summary['firm_breaches']==0 and 10*summary['paid']>=9*summary['full']


def eligible(row,floor):
    return (row['overall']['full']>=10 and safety(row['overall'])
            and all(row[year]['full']>=floor[year]['full'] for year in ('2025','2026')))


def censor_training(case):
    result = case.copy()
    for field in ('phase1_at','full_at','failure_at','paid_at'):
        if result[field] is not None and result[field] > TRAINING_END:
            result[field] = None
    if result['failure_at'] is None:
        result['failure'] = None
    return result


def training_nomination(rows):
    # Payouts are right-censored at the training cutoff. Select on observed
    # evaluation outcomes, and apply full payout safety to completed paths.
    return min((row for row in rows if row['training']['full'] and not row['training']['firm_breaches']),
               key=lambda row:rank(row,'training'),default=None)


def row_stats(cases):
    by_year = {year:[case for case in cases if iso(case['start'])[:4]==year]
               for year in ('2025','2026')}
    return dict(overall=summarize(cases),training=summarize([censor_training(case) for case in by_year['2025']]),
                **{year:summarize(cohort) for year,cohort in by_year.items()})


def main():
    archive = (BASELINE/'receipt.json.gz').read_bytes()
    saved = json.loads(gzip.decompress(archive))
    pinned = saved['attribution_controls']['sprint_only']['evaluation']
    root_profile = saved['profile']
    sources, inputs = load_campaign(SYMBOL_UNIVERSE,variable_funding=True)
    if inputs != saved['inputs']:
        raise ValueError('Market archive differs from 8ff3795')
    tape = Tape(sources,SYMBOL_UNIVERSE)
    raw, trail = raw_lineup(tape.trade)
    signals = macro_filter(tape.trade,raw,SYMBOL_UNIVERSE)
    if engine_counts(raw)!=saved['raw_signals'] or engine_counts(signals)!=saved['gated_signals']:
        raise ValueError('Saved E-gated entries changed')
    strict = {(at,signal) for symbol in SYMBOL_UNIVERSE for at,signal in
              pullbacks(symbol,list(tape.trade[symbol].values()),quality='strict_adx25_vol1.5')}

    def evaluate(template,profile,quality):
        market_filter = strict if quality == 'strict_adx25_vol1.5' else None
        return compact(CeilingCampaign(tape,signals,trail,template['start'],template['end'],template['initial'],
                                       profile=profile,strict_signals=market_filter).run())

    results = []
    for i,(base,trigger,sprint,quality) in enumerate(product(BASE,TRIGGERS,SPRINT,C6_QUALITY),1):
        profile = deepcopy(root_profile)
        profile['risk_per_trade'].update(zip(PHASES,base))
        profile['evaluation_ramp'].update(sprint_risk=dict(zip(PHASES,sprint)),sprint_trigger=trigger)
        evaluated = [evaluate(c,profile,quality) for c in pinned]
        if (base,trigger,sprint,quality) == (BASE[0],TRIGGERS[-1],SPRINT[0],'baseline_adx22'):
            # The historical tier label is @2.5%; its counters should still match exactly.
            if evaluated != pinned:
                raise ValueError('Sprint-Only floor did not reproduce')
        cases = [metrics(c) for c in evaluated]
        results.append(dict(id=i,base=base,trigger=trigger,sprint=sprint,quality=quality,cases=cases,**row_stats(cases)))
        if i % 6 == 0:
            print(f'{i}/54 cells',flush=True)

    floor = row_stats([metrics(c) for c in pinned])
    results.sort(key=rank)
    qualified = [r for r in results if eligible(r,floor)]
    training_winner = training_nomination(results)
    # Strict evaluation quality has no influence on any independent or continuous Funded path.
    for template in [*saved['funded'],saved['funded_continuous']]:
        profile = deepcopy(root_profile)
        profile['evaluation_ramp']['sprint_trigger'] = .015
        if evaluate(template,profile,'strict_adx25_vol1.5') != template:
            raise ValueError('Funded path changed')
    receipt = dict(schema='cft-evaluation-ceiling/v1',baseline_sha256=sha256(archive).hexdigest(),
                   floor=floor,input_count=len(inputs),ranked=results,
                   promoted=qualified[0]['id'] if qualified else None,
                   training_winner=training_winner['id'] if training_winner else None)
    encoded = json.dumps(receipt,separators=(',',':'),allow_nan=False).encode()
    (OUT/'receipt.json.gz').write_bytes(gzip.compress(encoded,mtime=0))
    print('floor',floor,'promotion',receipt['promoted'],'2025 choice',receipt['training_winner'],flush=True)
    for row in results[:5]:
        print({k:v for k,v in row.items() if k!='cases'},flush=True)


if __name__ == '__main__':
    main()
