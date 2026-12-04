"""Read existing Git evidence only. Run twice and compare the JSON receipt."""
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
receipt = {}
for name in ('futures-trend-filter', 'signal-ensemble-extended'):
    data = (root / name / 'summary.json').read_bytes()
    report = json.loads(data)
    if name == 'futures-trend-filter':
        stage = next(x for x in report['protocol']['stages'] if x['name'] == 'VALIDATION')
        assert any(x['stage'] == 'VALIDATION' and x['status'] == 'EVALUATED' for x in report['results'])
    else:
        stage = report['protocol']['validation']
        assert report['cycles']['validation'] > 0
    assert stage['from'][:10] <= '2024-10-01' and stage['until'][:10] >= '2024-11-01'
    sources = [s for s in report['sources'] if '2024-10.zip' in s.get('url', s.get('sourceUrl', ''))]
    assert sources and all(s['rows'] > 0 and len(s['rawSha256']) == 64 for s in sources)
    receipt[name] = {'reportSha256': hashlib.sha256(data).hexdigest(), 'validation': stage, 'octoberSources': sources}
print(json.dumps({'decision':'STOP_PREVIOUSLY_EVALUATED','requestedUtc':['2024-10-01','2024-11-01'],'evidence':receipt},indent=2))
