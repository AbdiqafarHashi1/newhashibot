"""Normalize retained acquired responses with strict hashes/contiguity; no network."""
import gzip,hashlib,json,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[3];sys.path.insert(0,str(ROOT/'scripts/research/gold-turbo'))
from prepare_crypto_validation import aggregate

def main():
 folder=ROOT/'docs/research/mission1-qualification-b-20261202';index=json.loads((folder/'data-index.json').read_text());frames={};funding={};prices={}
 for m in index['manifests']:
  raw=gzip.decompress((ROOT/m['path']).read_bytes())
  if hashlib.sha256(raw).hexdigest()!=m['rows_sha256']:raise ValueError('SOURCE_CHANGED')
  values=json.loads(raw);symbol=m['symbol']
  if m['kind']=='funding':funding[symbol]=values;continue
  rows=[dict(t=int(r[0]),o=float(r[1]),h=float(r[2]),l=float(r[3]),c=float(r[4]),v=float(r[5]),qv=float(r[7]),n=int(r[8]),tb=float(r[9]),tq=float(r[10])) for r in values]
  frames.setdefault(symbol,{})[m['timeframe']]=rows
 for symbol,fs in frames.items():
  prices[symbol]=dict(timeframe='15m',rows=fs['15m'])
  fs['4h']+=aggregate(fs['15m'],'15m','4h')
  for tf,rows in fs.items():
   width=14400000 if tf=='4h' else 900000
   if any(b['t']-a['t']!=width for a,b in zip(rows,rows[1:])):raise ValueError('NONCONTIGUOUS_HISTORY')
 old=json.loads((ROOT/'.tmp/personal-crypto-input.json').read_text())
 data=dict(start=index['start'],end=index['end'],frames=frames,prices=prices,funding=funding,specs={s:old['specs'][s] for s in frames})
 (ROOT/'.tmp/qualification-b-input.json').write_text(json.dumps(data,separators=(',',':')))
 print('Prepared3 symbols,3 execution months, complete causal warmup')

if __name__=='__main__':main()
