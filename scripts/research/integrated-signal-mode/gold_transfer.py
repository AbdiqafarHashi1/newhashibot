"""Replay the two prespecified, pinned XAUUSD transfer blocks with the original scanner and ordered ticks."""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'commercial-c'))
from market import PERIODS
from payoff_inputs import BLOCKS
from quotes import CACHE, claim_usage, month_bounds, prepare
from signal_mode_gold import run

REPORT = Path('docs/research/integrated-signal-mode')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--restore', action='store_true')
    args = parser.parse_args()
    for phase, (month, start, end) in BLOCKS.items():
        manifest = REPORT.parent / 'commercial-C-20261210' / f'payoff-{phase}-inputs.json'
        pinned = {('XAUUSD', month): json.loads(manifest.read_text())['symbols']['XAUUSD']}
        if args.restore:
            claim_usage(CACHE, 'gold', *month_bounds(month), 'development', 'Mission-C')
            (CACHE / 'quotes').mkdir(parents=True, exist_ok=True)
            prepare(('XAUUSD', month), {}, pinned)
        if not (CACHE / 'quotes' / f'XAUUSD-{month}.npz').exists():
            raise SystemExit('Missing pinned archive. Restore with --restore.')
        PERIODS[phase] = ([month], start, end)
        run(phase, (manifest, pinned), REPORT, REPORT/'PROTOCOL.md')
