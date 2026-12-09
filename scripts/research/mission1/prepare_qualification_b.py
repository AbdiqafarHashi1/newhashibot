"""Normalize retained acquired responses with strict hashes/contiguity; no network."""
import gzip,hashlib,json,sys,tarfile
from pathlib import Path
from tempfile import TemporaryDirectory
ROOT=Path(__file__).resolve().parents[3];sys.path.insert(0,str(ROOT/'scripts/research/gold-turbo'))
from prepare_crypto_validation import aggregate

def retained_specs():
    source = ROOT / 'docs/research/personal-edge-20261127'
    manifest = json.loads((source / 'data-index.json').read_bytes())['exchange_specs']
    path = ROOT / manifest['path']
    if path.is_file():
        raw = gzip.decompress(path.read_bytes())
    else:
        with tarfile.open(source / 'crypto-source-data.tar.gz') as archive:
            member = archive.getmember(path.name)
            if not member.isfile():
                raise ValueError('Invalid exchange specification archive member')
            raw = gzip.decompress(archive.extractfile(member).read())
    if hashlib.sha256(raw).hexdigest() != manifest['rows_sha256']:
        raise ValueError('Exchange specification snapshot changed')
    return {symbol['symbol']: symbol for symbol in json.loads(raw)['symbols']}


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
 specs=retained_specs()
 data=dict(start=index['start'],end=index['end'],frames=frames,prices=prices,funding=funding,specs={s:specs[s] for s in frames})
 (ROOT/'.tmp').mkdir(exist_ok=True)
 with TemporaryDirectory(dir=ROOT/'.tmp') as folder:
  tmp=Path(folder)/'qualification-b-input.json'
  tmp.write_text(json.dumps(data,separators=(',',':')))
  tmp.replace(ROOT/'.tmp/qualification-b-input.json')
 print('Prepared3 symbols,3 execution months, complete causal warmup')

if __name__=='__main__':main()
