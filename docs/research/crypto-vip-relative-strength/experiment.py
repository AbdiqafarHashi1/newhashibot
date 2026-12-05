"""Run November; pass the verified October assembled cache as argument to run October."""
import gzip, json, os, shutil, subprocess, sys, tempfile
from pathlib import Path
here=Path(__file__).resolve().parent
root=here.parents[2]
october=len(sys.argv)>1
folder='crypto-vip-202410' if october else 'crypto-vip-canonical-smoke'
source=root/'docs/research'/folder
args=[str(Path(sys.argv[1]).resolve())] if october else ['--full','--export-confirmed']
if october:
    assert json.loads((Path(args[0])/'manifest.json').read_bytes())==json.loads((source/'manifest.json').read_bytes())

def replace(text,old,new):
    assert text.count(old)==1,old
    return text.replace(old,new)

with tempfile.TemporaryDirectory() as tmp:
    work=Path(tmp);shared=work/'supabase/functions/_shared';out=work/'docs/research'/folder
    shutil.copytree(root/'supabase/functions/_shared',shared);out.mkdir(parents=True)
    (work/'package.json').write_text('{"type":"module"}')
    if not october:
        (out.parent/'personal-edge-20261127').symlink_to(source.parent/'personal-edge-20261127')
    shutil.copy(here/'gate.mjs',out/'gate.mjs')
    scanner=shared/'canonical-historical-replay.ts'
    scanner.write_text(replace(scanner.read_text(),'if(!found.setups.length)noTradeCache','if(input.allowSetup)found.setups=found.setups.filter(s=>input.allowSetup(s,now));\n    if(!found.setups.length)noTradeCache'))
    run=replace((source/'run.mjs').read_text(),'const out={',"""const allowSetup=makeGate(datasets,TEN_ASSET_SYMBOLS);
const daily=datasets.find(d=>d.symbol==='BTCUSDT'&&d.timeframe==='1d').candles;
const lookup=new Map(daily.map(b=>[Date.parse(b.open_time),b.close]));
const regimes={};for(let t=start;t<=end;t+=86400000){
 const a=lookup.get(t-86400000),b=lookup.get(t-21*86400000);assert(a>0&&b>0);
 const v=a/b-1;regimes[stamp(t).slice(0,10)]=v>=.05?'bullish':v<=-.05?'bearish':'sideways';
}
const out={regimes,""")
    run=replace(run,'maxSteps:steps,memoizeNoTrade','allowSetup:process.env.ARM==="gate"?allowSetup:undefined,maxSteps:steps,memoizeNoTrade')
    (out/'run.mjs').write_text("import {makeGate} from './gate.mjs';\n"+run)
    score=(source/'score.mjs').read_text()
    if october:
        score=replace(score,"readFileSync(inputs+'/scanner.json')","readFileSync(dir+'scanner.json')")
    else:
        score=score.replace("panel==='core'?7:25","JSON.parse(readFileSync(dir+'scanner.json')).arms[panel].activated")
    (out/'score.mjs').write_text(score)
    results={}
    for arm in ['baseline','gate']:
        runner=os.environ.get('TSX','tsx')
        data=json.loads(subprocess.check_output([runner,str(out/'run.mjs'),*args],cwd=work,env={**os.environ,'ARM':arm}))
        (out/'scanner.json').write_text(json.dumps(data))
        scored=json.loads(subprocess.check_output(['node',str(out/'score.mjs'),*args],cwd=work))
        if arm=='baseline':
            ref=json.loads((source/('scanner.json' if october else 'full.json')).read_bytes())
            assert data['arms']==ref['arms']
        for panel in ['core','ten']:
            confirmed=json.loads(gzip.decompress((out/(panel+'-confirmed.json.gz')).read_bytes()))
            if arm=='baseline':
                assert confirmed==json.loads(gzip.decompress((source/(panel+'-confirmed.json.gz')).read_bytes()))
            meta={x['event']['setupId']:(x['side'],data['regimes'][x['event']['at'][:10]]) for x in confirmed}
            scored[panel]['launches']=[dict(id=k,side=v[0],condition=v[1]) for k,v in meta.items()]
        results[arm]=dict(regimes=data['regimes'],scanner=data['arms'],scored=scored)
        print(arm,'complete',file=sys.stderr,flush=True)
    output=here/('october.json.gz' if october else 'november.json.gz')
    output.write_bytes(gzip.compress(json.dumps(results,separators=(',',':')).encode(),mtime=0))
