"""Assign reusable evidence to the closed set inventoried by crypto_inventory.ts."""
from collections import Counter
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'docs/research/mission1-commercial-e-20261203'
D = 'mission1-commercial-d-20261203/RESULTS.md'
C = 'mission1-commercial-c-20261202/RESULTS.md'
B = 'mission1-qualification-b-20261202/RESULTS.md'
PE = 'personal-edge-20261127/RESULTS.md'
LAUNCH = 'launch-20261113/completed-canonical-replays.json'
DISPOSITIONS = {}


def add(family, decision, evidence, limitation, *ids):
    for id_ in ids:
        key = f'crypto.{id_}'
        if key in DISPOSITIONS:
            raise ValueError(f'Duplicate disposition: {key}')
        DISPOSITIONS[key] = dict(
            family=family, decision=decision, evidence=evidence, limitation=limitation,
        )


add('Trend pullback', 'RETAIN', D, 'Preserved swing core. No connected demo or independent commercial qualification.',
    'launch-trend-pullback-48-1.5-5')
add('Trend pullback', 'EXPERIMENTAL', D, 'Positive known November contribution; correlated geometry and limited out-of-time evidence.',
    'launch-trend-pullback-48-2-3-h72', 'complementary-ema-pullback')
add('Trend pullback', 'RETIRE', 'signal-ensemble/README.md', 'Exact sleeve rejected on net payoff.',
    'sleeve-trend')
add('Trend pullback', 'RETIRE', 'crypto-team-causal/README.md', 'Exact role failed net payoff.',
    'team-trend')
add('Trend pullback', 'BLOCKED', 'scanner-regression/README.md', 'No matched continuous commercial result located for this exact generic evaluator.',
    'trend-pullback')
add('Trend continuation and reclaim', 'RETAIN', B, 'Preserved continuation companion in qualified-research lane only.',
    'm1-swing-continuation-4h-v1')
add('Trend continuation and reclaim', 'RETIRE', 'scanner-regression/README.md', 'Original legacy replay failed net payoff.',
    'swing-continuation')
add('Trend continuation and reclaim', 'RETIRE', 'ten-asset-regimes/README.md', 'Regime-specific continuation failed preserved gates, no repeat without new evidence.',
    'regime-continuation')
add('Fast directional scalp', 'RETIRE', 'scanner-regression/README.md', 'Original-four costed signal replay negative; remains outside curated commercial roster.',
    'micro-scalper', 'quick-scalp')
add('Volatility compression breakout', 'RETIRE', 'scanner-regression/README.md', 'Legacy implementation has no successful commercial confirmation.',
    'compression-breakout')
add('Volatility compression breakout', 'RETIRE', 'signal-ensemble/README.md', 'Exact sleeve rejected on net payoff.',
    'sleeve-breakout')
add('Volatility compression breakout', 'RETIRE', C, 'Negative execution-priced gross cash and stressed net payoff.',
    'm1-compression-acceptance-15m-v1')
add('Volatility compression breakout', 'BLOCKED', LAUNCH, 'No matched equal-cost evaluation recovered for each exact parameter configuration.',
    'launch-squeeze-24-1.5-3', 'launch-squeeze-24-3-1.5')
add('Channel and range breakout', 'RETIRE', 'crypto-team-causal/README.md', 'Exact role missed PF and stress gates.',
    'team-breakout')
add('Channel and range breakout', 'BLOCKED', LAUNCH, 'No matched independent execution evidence for this exact configuration.',
    'launch-donchian-48-1.5-3', 'launch-donchian-48-1.5-5-h24')
add('Channel and range breakout', 'RETIRE', 'complementary/summary.json', '405 validation signals, net PF 0.872 and stressed PF 0.762 across the frozen pooled scope.',
    'complementary-donchian-breakout')
add('Channel and range breakout', 'RETIRE', 'ten-asset/README.md', 'Exact cross-asset channel sleeve missed frozen stress gate.',
    'regime-channel-breakout')
add('Channel and range breakout', 'RETIRE', LAUNCH, 'Excluded from frozen canonical shortlist; exact rule remains archived outside runtime.',
    'native-donchian-15-48-3-1.5-ethusdt-h24-v0.006')
add('EMA trend and crossover', 'BLOCKED', LAUNCH, 'No exact commercial confirmation identified for this crossover configuration.',
    'launch-ema-cross-24-1.5-3')
add('EMA trend and crossover', 'EXPERIMENTAL', 'daily-connected/README.md', '23 closes, 1.151 R PF, BTC lagged ETH; target-free spot execution path remains gated.',
    'daily-ema-trend')
add('RSI2 exhaustion pullback', 'EXPERIMENTAL', D, 'Known November costed evidence, insufficient independent confirmation.',
    'launch-rsi2-48-3-3-h72')
add('RSI2 exhaustion pullback', 'RETIRE', LAUNCH, 'Excluded from canonical shortlist; no positive commercial evidence.',
    'native-rsi2-15-12-1.5-5-solusdt-h24-v0.006')
add('Exhaustion and divergence reversal', 'RETIRE', 'signal-ensemble/README.md', 'Exact sleeve failed costed development.',
    'sleeve-reversal')
add('Exhaustion and divergence reversal', 'BLOCKED', 'complementary/summary.json', 'Only three development and one validation signal for divergence; no useful performance sample.',
    'complementary-level-divergence')
add('Exhaustion and divergence reversal', 'BLOCKED', 'scanner-regression/README.md', 'No matched continuous evidence recovered for the generic reversal implementation.',
    'reversal-exhaustion')
add('Band and range mean reversion', 'RETIRE', LAUNCH, 'Exact configurations excluded after canonical research.',
    'native-bollinger-15-24-2-1.5-xrpusdt-h24-v0.006', 'native-bollinger-5-24-3-5-adausdt-h24-v0.006')
add('Band and range mean reversion', 'RETIRE', 'complementary/summary.json', '125 validation signals; pooled net PF 0.323 and stress PF 0.231.',
    'complementary-band-reclaim')
add('Band and range mean reversion', 'EXPERIMENTAL', 'crypto-team-causal/README.md', 'Positive PF on six resolves only; no promotion.',
    'team-range')
add('Band and range mean reversion', 'RETIRE', 'ten-asset-regimes/README.md', 'Preserve failed frozen suite; no release.',
    'regime-range-rejection')
add('Sweep and failed-breakout reclaim', 'RETIRE', PE, 'LTC excluded by commercial overlay; negative fresh screen.',
    'native-failed-breakout-15-48-3-1.5-ltcusdt-h24-v0.006')
add('Sweep and failed-breakout reclaim', 'RETIRE', C, 'Three-month gross negative; November base signal faded under stress.',
    'm1-auction-reclaim-15m-v1')
add('Sweep and failed-breakout reclaim', 'RETIRE', 'intraday15', 'Failed frozen intraday evidence.',
    'failed-auction-15m')
add('Sweep and failed-breakout reclaim', 'BLOCKED', 'complementary/summary.json', 'Only two development and two validation signals, both costed samples negative.',
    'complementary-fvg-sweep')
add('VWAP reclaim', 'EXPERIMENTAL', PE, 'Two fresh DOGE decisions, insufficient for customer use.',
    'native-vwap-reclaim-5-24-2-1.5-dogeusdt-h12-v0.006')
add('VWAP reclaim', 'RETIRE', 'intraday15', 'Frozen intraday hypothesis did not establish profitable coverage.',
    'vwap-reclaim-15m')
add('Cross-sectional relative momentum', 'EXPERIMENTAL', 'crypto-team-causal/README.md', 'Prior conditional upside on small or selective scope, no independent coverage.',
    'alt-relative-strength-v1', 'team-alt')
add('Cross-sectional relative momentum', 'EXPERIMENTAL', 'mission1-20261202/CRYPTO-DEVELOPMENT.md', 'Lower than preserved swing; long-side cash negative in development.',
    'm1-relative-momentum-4h-v1')
add('Cross-sectional relative momentum', 'RETIRE', 'signal-ensemble/README.md', 'Best development scope failed later PF.',
    'sleeve-relative')
add('Cross-sectional relative momentum', 'RETIRE', 'ten-asset-regimes/README.md', 'Bearish extension failed cost and stress validation.',
    'alt-relative-weakness-v1')
add('Breadth and market expansion', 'RETIRE', C, 'Negative gross follow-through before commission.',
    'm1-market-expansion-15m-v1')
add('Volume ignition', 'RETIRE', 'mission1-20261202/CRYPTO-DEVELOPMENT.md', 'Negative standalone base and stressed return.',
    'm1-volume-ignition-15m-v1')
add('Funding pressure unwind', 'RETIRE', B, 'Negative gross reversal and net under both costs.',
    'm1-funding-unwind-15m-v1')
add('Funding-aligned continuation', 'RETIRE', C, 'Negative gross continuation and net under both costs.',
    'm1-funding-continuation-15m-v1')
add('Cost-aware supervised selection', 'RETIRE', 'cost-aware/README.md', 'Frozen cost-aware learning rules failed or abstained.',
    'cost-aware-15m')


def main():
    rows = json.loads((ROOT / '.tmp/m1-e-inventory.json').read_bytes())
    if {row['id'] for row in rows} != set(DISPOSITIONS):
        raise ValueError('Catalogue and reviewed disposition IDs differ')
    for row in rows:
        row.update(DISPOSITIONS[row['id']])
        if row['decision'] == 'RETIRE' and (row['vip_allowlisted'] or row['personal_selectable']):
            raise ValueError(f'Retired strategy remains in a customer lineup: {row["id"]}')
    summary = dict(
        scope='Named strategy configurations in watchedStrategyCatalog plus explicit named Mission 1 and native short evaluator variants. Excludes portfolio wrappers, transient grid cells and archive-only research screens; these are not additional live strategy configs.',
        configurations=len(rows),
        runtime_catalogue=sum(row['runtime_catalogued'] for row in rows),
        families=len({row['family'] for row in rows}),
        counts=Counter(row['decision'] for row in rows),
        rows=rows,
    )
    (OUT / 'inventory.json').write_text(json.dumps(summary, indent=2) + '\n')
    print(summary['configurations'], summary['runtime_catalogue'], summary['families'], summary['counts'])


if __name__ == '__main__':
    main()
