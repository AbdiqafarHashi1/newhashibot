"""Same-date overlap against saved primary Crypto VIP paper replay; no routing."""
from collections import Counter, defaultdict
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
from statistics import mean

from replay import BAR, DAY, END, START, SYMBOLS, net, read

BASELINE = Path(__file__).resolve().parents[1] / "mission1-commercial-e-20261203/vip-paper-source-replay.json"
PRIMARY = 'crypto.launch-trend-pullback-48-1.5-5'


def main():
    source = BASELINE.read_bytes()
    receipts = json.loads(source)['receipts']
    assert len(receipts) == 113 and sum(r['entry'] is not None for r in receipts) == 112
    days = set(range(START+DAY, END, DAY))
    proposals = Counter()
    activated = Counter()
    for row in receipts:
        strategy, symbol, timestamp = row['signal_id'].split('/')
        assert strategy == PRIMARY and symbol in SYMBOLS
        day = int(timestamp) // DAY * DAY
        if day in days:
            proposals[day] += 1
            if row['entry'] is not None:
                activated[day] += 1
    candles = {s: {r[0]: [float(x) for x in r[1:5]] for r in read('klines',s,'15m')} for s in SYMBOLS}
    funding = {s: read('funding',s,'rates') for s in SYMBOLS}
    by_month = defaultdict(list)
    for day in sorted(days):
        scores = {s: candles[s][day-BAR][3] / candles[s][day-DAY][0] - 1 for s in SYMBOLS}
        leader = max(SYMBOLS, key=scores.get)
        if scores[leader] <= 0:
            continue
        paid = sum(float(e['markPrice'])*float(e['fundingRate']) for e in funding[leader] if day+BAR < e['fundingTime'] < day+95*BAR)
        outcome = net(candles[leader][day+BAR][0], candles[leader][day+95*BAR][0], paid, 15)
        month = datetime.fromtimestamp(day/1000,timezone.utc).strftime('%Y-%m')
        by_month['all'].append((day,outcome))
        by_month[month].append((day,outcome))
    assert len(days) == 91 and len(by_month['all']) == 65
    assert round(mean(v for _,v in by_month['all']),3) == 52.239
    cand = {d for d,_ in by_month['all']}
    groups = {}
    for month, rows in by_month.items():
        quiet = [v for d,v in rows if not proposals[d]]
        same = [v for d,v in rows if proposals[d]]
        groups[month] = {'no_primary_proposal_candidates':len(quiet),'no_primary_proposal_mean_net_bps':round(mean(quiet),3) if quiet else None,
                         'same_day_primary_proposal_candidates':len(same),'same_day_primary_proposal_mean_net_bps':round(mean(same),3) if same else None}
    print(json.dumps({'baseline_receipt_sha256':sha256(source).hexdigest(),'eligible_days':len(days),
        'candidate_days':len(cand),'primary_proposals':sum(proposals.values()),'primary_proposal_days':len(proposals),
        'primary_paper_activated':sum(activated.values()),'primary_activated_proposal_days':len(activated),
        'union_proposal_days':len(cand|proposals.keys()),'union_activated_proposal_days':len(cand|activated.keys()),
        'by_month':groups,
        'limitations':['Primary VIP family only, not November four-source lineup','Grouped by UTC proposal date; paper activation may occur later','A quiet day is determined retrospectively and is not an entry filter','No arbitration, simultaneous position checks or portfolio outcome claim']},indent=2))


if __name__=='__main__':
    main()
