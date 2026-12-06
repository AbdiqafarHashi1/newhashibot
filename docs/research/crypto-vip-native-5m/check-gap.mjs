// Exercise the real historical scorer with a gap in a required data series.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {gunzipSync,gzipSync} from 'node:zlib';

const dir=process.argv[2], fixture=mkdtempSync(join(tmpdir(),'vip-gap-'));
try{
 const bars=JSON.parse(gunzipSync(readFileSync(join(dir,'candles.json.gz'))));
 assert.equal(bars.ETHUSDT.shift()[0],Date.UTC(2026,10,1));
 const raw=Buffer.from(JSON.stringify(bars));
 writeFileSync(join(fixture,'candles.json.gz'),gzipSync(raw));
 writeFileSync(join(fixture,'manifest.json'),JSON.stringify({
  candles_sha256:createHash('sha256').update(raw).digest('hex')
 }));
 const r=spawnSync(process.execPath,['--import','tsx',
  'docs/research/crypto-vip-canonical-smoke/score.mjs',fixture],{encoding:'utf8'});
 assert.notEqual(r.status,0);
 assert.match(r.stderr,/missing 5m candle for ETHUSDT at 2026-11-01T00:00:00\.000Z/);
 console.log('Missing required native 5m bar fails closed');
}finally{
 rmSync(fixture,{recursive:true,force:true});
}
