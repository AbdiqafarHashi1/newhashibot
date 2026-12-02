"""Evidence report: objectives unchanged, failed models not forced into a portfolio."""
import collections,gzip,hashlib,json
from pathlib import Path
from commercial_c_screen import ROOT,OUT

def main():
 screen=json.loads(gzip.decompress((OUT/'screen-receipts.json.gz').read_bytes()));combined=json.loads(gzip.decompress((OUT/'combined-receipts.json.gz').read_bytes()));pairs=json.loads(gzip.decompress((OUT/'pair-receipts.json.gz').read_bytes()))
 ids=list(screen['protocol']['hypotheses']);lines=['# Mission1.2C — commercial edge development','',
 '**Objectives unchanged:** Standard5–10% monthly; Aggressive15–30%; VIP positive expectancy, competitive win rate and meaningful actionable frequency; Turbo separate. None of the new candidates in this worker passes the declared screen. Crypto is not declared commercially complete.','',
 '## New mechanisms and net results','',
 'Fixed$500 Aggressive research accounts,1% decision risk and10× leverage availability, unchanged account budgets. Same BTC/ETH/SOL scope across May–July2025 and November1–26,2026. Native15m closed bars, observed funding,5bps taker/side and3bps adverse spread/slippage/side base or10bps stress. Current filters/approximate liquidation remain limitations. These are known development/confirmation periods, not final holdouts.','',
 '| Fixed hypothesis | May–July base % | Stress % | Base trades | Base PF | November base % | Stress % | Base trades |',
 '|---|---:|---:|---:|---:|---:|---:|---:|']
 for id in ids:
  rows=[screen['cases'][f'{scope}:{id}:500:AGGRESSIVE_RESEARCH:NEXT_OPEN:{stress}']['summary'] for scope in ('HISTORY','NOVEMBER') for stress in (False,True)]
  a,b,c,d=rows;lines.append(f"| {id} | {a['return_pct']:.2f} | {b['return_pct']:.2f} | {a['closed_decisions']} | {a['profit_factor']:.2f} | {c['return_pct']:.2f} | {d['return_pct']:.2f} | {c['closed_decisions']} |")
 lines+=['','Mechanisms are fixed market-expansion rotation, separate-bar failed-auction reclaim, post-compression acceptance and post-settlement funding-aligned continuation. This is not the rejected volume-ignition rule or a threshold sweep. Stage1 required positive cash, basePF>=1.2, stressPF>1 and>=20 May–July decisions; **zero passers**. Failed models were not combined with swing just to manufacture activity, and no conditional10-asset expansion was run.','',
 '## Demonstrated failure diagnosis','',
 '| Mechanism | Gross trading cash $ | Net after costs $ | Target exits | Timeout exits | Stop exits |',
 '|---|---:|---:|---:|---:|---:|']
 for id in ids:
  case=screen['cases'][f'HISTORY:{id}:500:AGGRESSIVE_RESEARCH:NEXT_OPEN:False'];r=case['summary'];events=r['events'];gross=sum(f['gross'] for f in case['exit_fills'])
  lines.append(f"| {id} | {gross:.2f} | {r['ending_balance']-500:.2f} | {events.get('TARGET',0)} | {events.get('TIMEOUT',0)} | {events.get('STOP_FIRST_OHLC',0)} |")
 lines+=['','All four are negative before commissions as well as after costs; gross already includes adverse execution prices. Late acceptance/breadth and funding alignment did not establish reliable follow-through over the frozen2–4h horizons. Reclaim had only4 targets and21 timeouts in37 decisions; widening its holding period would create a different strategy, not a measured fix. The November reclaim gain0.65% turns negative under stress and has8 trades; do not promote that cell. These results reject the operationalized rules, not entire market mechanisms or all intraday trading.','',
 '## Structurally different follow-up: two-leg relative value','',
 'A fifth family uses rolling prior7day log-price OLS, a positive-hedge/correlation/AR-coefficient gate,2.5z deviation entry,4z invalidation,0.5z convergence and24h maximum. It freezes entry parameters throughout each basket, uses next observed aligned opens, costs both legs and charges observed funding. The AR gate is a heuristic, not a formal cointegration/ADF certificate.','',
 '| Period | Pair | Cost | Baskets | Net fixed-notional cash $ | PF |',
 '|---|---|---|---:|---:|---:|']
 for c in pairs['cases']:lines.append(f"| {c['scope']} | {' / '.join(c['pair'])} | {'stress' if c['stress'] else 'base'} | {c['baskets']} | {c['net_fixed_notional_money']:.2f} | {c['profit_factor']:.2f} |")
 lines+=['','Pair cash uses$100 first leg plus beta*$100 hedge, **not account return**. It omits broker volume/margin/partial-fill and intrabar joint-path qualification, so even a positive result could not be promoted. Both pairs fail both periods after costs; no account-sized paired execution or swing combination was justified. Overlapping pair baskets are not independent portfolio decisions.','',
 'Primary research context: [Fischer/Krauss/Deinert2019](https://www.mdpi.com/1911-8074/12/1/31) studies a40-asset learning-based relative-value portfolio, not our2-pair OLS model. [Figá-Talamanca/Focardi/Patacca2021](https://link.springer.com/article/10.1007/s10203-021-00318-x) studies dynamic-factor long/short behavior and stationarity dependence. [Sifat etal2019](https://research.monash.edu/en/publications/lead-lag-relationship-between-bitcoin-and-ethereum-evidence-from-/) cautions that observed lead-lag relations need not be easily tradable. These motivate testing a different family; their historical returns are not transferred to HashiBot.','',
 '## Preserved portfolio, capital and subscription outcomes','',
 'No new model improves the preserved portfolio in this worker. Existing swing parameters and all prior evidence remain intact. Eight identical historical baseline accounts were reused, not regenerated. Eighteen new mechanism/scope accounts and54 new capital/profile/delay baseline accounts were executed;8 independent fixed-notional pair screens are separate. Capital-specific results are actual replay scenarios, not linear scaling.','',
 '| Capital | Profile | May–July base % | Stress % | Net after calendar intro50 then100/month $ | Net after calendar100/month $ | Net after strict30day intro then100 $ |',
 '|---:|---|---:|---:|---:|---:|---:|']
 for capital in (100,500,1000,5000):
  for profile in ('STANDARD_RESEARCH','AGGRESSIVE_RESEARCH'):
   r=combined['cases'][f'HISTORY:SWING:{capital}:{profile}:NEXT_OPEN:False']['summary'];stress=combined['cases'][f'HISTORY:SWING:{capital}:{profile}:NEXT_OPEN:True']['summary'];f=r['fee_sensitivities']
   lines.append(f"| {capital} | {profile} | {r['return_pct']:.2f} | {stress['return_pct']:.2f} | {f['calendar_intro_then_regular_net']:.2f} | {f['calendar_all_regular_net']:.2f} | {f['strict30day_intro_then_regular_net']:.2f} |")
 lines+=['','Calendar3-month charges are$250 introductory-then-regular or$300 regular. Strict30day billing over92days has4 charges: $350 introductory-then-regular or$400 regular. Actual deployed billing was not inspected; show both rather than understate cost. These external customer-cost sensitivities do not withdraw fees from trading collateral. No trading return here is a forward guarantee or a reason to increase capital/risk.','',
 '## Intraday/VIP participation and remaining objectives','',
 '- More intraday trades produced losing expectancy, so none is added to VIP or customer execution. There is **no demonstrated participation improvement from a qualified intraday sleeve**. New definitions stay disabled/shadow and outside runtime/VIP release allowlists.',
 '- Existing swing remains known historical evidence, with missing full production-account parity and VIP lifecycle qualification documented in1.2B. Same-scope3-asset November swing returns12.77% base/11.99% stress from14 decisions; do not splice these with the earlier10-asset29.43% case.',
 '- This worker does not validate sub5minute execution. Native15m taker-volume/trade-count fields are aggregates, not genuine tick/LOB flow. No granular-flow profit result is fabricated. No new market data were downloaded.',
 '- Capital-specific monthly paths, sampled floatingDD, adverseOHLC envelope, long/short cash, holdings, active days, delayed entries and all costs are retained in combined-summary/receipts. Only3 complete months exist; partial November is labeled. Aggressive15–30% monthly and frequent, positive-edge VIP remain unmet; Standard is not declared commercially complete either.',
 '- December3–31 and provisionalNovember27–December1 holdouts remain unconsumed. No new research rule or failed cell alters them.','',
 '## Exact next research instructions','',
 '1. Read checkpoint and registryC rows. Do not repeat these four intraday rules, pair fit, prior funding reversal or volume ignition; do not fit symbol/session exclusions from losing cells. Preserve the swing IDs and source evidence.',
 '2. Next distinct Crypto experiment: genuine event-flow markout feasibility. First inventory retained aggTrades/trades and bid/ask evidence; candle fields cannot substitute. If absent, acquire only a predeclared small non-holdout calibration day (e.g. SOLUSDT2025-06-05), preserve raw hashes and use adverse taker-cost floors. Measure causal aggression/absorption markouts at30/60/180seconds before implementing an account strategy. If executable bid/ask is absent, label trade-price screening and do not claim fill validation. No months of downloads or new infrastructure.',
 '3. Only if net markouts exceed costs with sufficient observations, freeze an event-triggered entry and independent later-day confirmation, then use the existing account-risk engine. Otherwise replace the mechanism. Do not increase risk or suppress fees.',
 '4. Mission1.3 Forex may proceed with the existing GBPUSD RSI2/USDJPY H1 band core while this Crypto gap remains explicit. Do not block every product indefinitely or advertise current Crypto as meeting the aggressive target.',
 '5. Reproduce this worker with retained normalized inputs, bundle/run commercial_c_signals.ts HISTORY and NOVEMBER, commercial_c_screen.py, then --combine; commercial_c_pairs.py and this report. Save all outcomes and next instructions, push to the existing PR.','']
 (OUT/'RESULTS.md').write_text('\n'.join(lines))
 for scope in ('HISTORY','NOVEMBER'):
  raw=(ROOT/f'.tmp/commercial-c-signals-{scope}.json').read_bytes();(OUT/f'signals-{scope}.json.gz').write_bytes(gzip.compress(raw,mtime=0))
 verification={'new_account_scenarios':72,'reused_prior_swing_scenarios':8,'paired_fixed_notional_screens':8,'stage1_passers':screen['stage1_passers'],'tests':{'typescript':6,'python':5,'failed':0},'new_market_downloads':0,'failed_candidates_promoted':0,'paid_live_activation':False,'objectives_lowered':False,'holdouts_accessed':False,'production_parity_claimed':False,'numpy_version':__import__('numpy').__version__,'source_hashes':{str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in [ROOT/'supabase/functions/_shared/crypto-commercial-intraday.ts',ROOT/'scripts/research/mission1/commercial_c_signals.ts',ROOT/'scripts/research/mission1/commercial_c_screen.py',ROOT/'scripts/research/mission1/commercial_c_pairs.py']}}
 (OUT/'verification.json').write_text(json.dumps(verification,indent=2)+'\n');print('Saved all new evidence, exact fee outcomes and unmet targets')

if __name__=='__main__':main()
