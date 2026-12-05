"""E/G production-candidate policy, shared by stressed replay and paper worker."""
from hashlib import sha256
import json
from pathlib import Path

from crypto_prop_idea import CAPITAL, IdeaAccount, run
from crypto_prop_iteration3 import ROOT, prepare_universe
from crypto_prop_iteration6 import E, G, HarvestAccount, generate
from commercial_d import load

OUT = ROOT / 'docs/research/crypto-prop-native-bracket-20261205'
LINEUPS = {'EG_6R': (E, G)}


class NativeTargetAccount(HarvestAccount):
    initial_month_floor_pct = -1.5

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.pending_payout_month = None
        self.awaiting_withdrawal_mark = False

    def funded_target_reference(self):
        return max(self.cycle.reference, CAPITAL)

    def armed_floor_reference(self):
        return self.funded_target_reference()

    def month_open_reference(self, equity):
        if self.pending_payout_month == self.cycle.key:
            self.pending_payout_month = None
            self.awaiting_withdrawal_mark = equity >= CAPITAL * 1.052
            return min(equity, CAPITAL)
        return equity

    def account_floor_locked(self, at, marks, adverse_equity):
        locked = super().account_floor_locked(at, marks, adverse_equity)
        if self.phase == 'FUNDED' and self.awaiting_withdrawal_mark:
            self.awaiting_withdrawal_mark = self.equity(marks) >= CAPITAL * 1.052
        return locked or self.awaiting_withdrawal_mark

    def prepare_entry(self, signal, opening, at):
        if signal['strategy_id'] == G:
            signal = dict(signal, trailing_only=False, reward_r=6.0)
        return super().prepare_entry(signal, opening, at)

    def process_bar(self, symbol, bar, at):
        IdeaAccount.process_bar(self, symbol, bar, at)
        position = self.positions.get(symbol)
        if not position or position['strategy_id'] != G or position['opened'] > bar['t']:
            return
        trend = self.trailing.get(symbol, {}).get(at)
        if trend is None or trend[0] != position['side']:
            return
        side, line = trend
        if side * (line - position['stop']) > 0:
            position['stop'] = line


def main():
    previous = json.loads((OUT.parent/'crypto-prop-iteration6-20261205/receipt.json').read_bytes())['scopes']
    scopes = {}
    for scope, baseline in previous.items():
        data, _, digest = load(scope, symbols=None)
        if (digest, data['start'], data['end']) != (baseline['input_sha256'], baseline['start'], baseline['end_exclusive']):
            raise ValueError('Iteration 6 inputs changed')
        symbols = prepare_universe(data, tuple(data['frames']))
        if list(symbols) != baseline['symbols']:
            raise ValueError('Iteration 6 universe changed')
        result = run(data, generate, LINEUPS, NativeTargetAccount, (True,), symbols=symbols, directional=True, payoff=True)
        for case in result['cases'].values():
            case['funded_months'] = [
                dict(c, payout_target=round(max(c['reference'], CAPITAL)*1.052, 2))
                for c in case['funded_months']]
        scopes[scope] = dict(start=data['start'], end_exclusive=data['end'], input_sha256=digest, symbols=symbols, **result)
    script = Path(__file__).resolve()
    paths = [script, OUT/'PROTOCOL.md', ROOT/'scripts/research/gold-turbo/crypto_personal_screen.py',
             ROOT/'scripts/research/gold-turbo/prepare_crypto_validation.py']
    paths.extend(script.with_name(name) for name in ('crypto_prop_idea.py', 'crypto_prop_iteration4.py',
                  'crypto_prop_iteration5.py', 'crypto_prop_iteration6.py', 'crypto_prop_iteration3.py', 'commercial_d.py'))
    receipt = dict(schema='crypto-prop-native-target/v1', scopes=scopes,
                   sha256={str(p.relative_to(ROOT)): sha256(p.read_bytes()).hexdigest() for p in paths})
    (OUT/'receipt.json').write_text(json.dumps(receipt, indent=2, allow_nan=False)+'\n')


if __name__ == '__main__':
    main()
