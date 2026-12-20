import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';

test('PWA worker keeps release markers, evidence, external and backend requests on the network', () => {
  const handlers = new Map<string,(event:unknown)=>void>();
  runInNewContext(readFileSync('public/service-worker.js','utf8'), {
    self:{location: new URL('https://hashibot.test/service-worker.js'),addEventListener:(event:string,handler:(event:unknown)=>void)=>handlers.set(event,handler)},
    URL,
    caches:{match:()=>{throw new Error('Research must not read an old cache');}},
  });
  for(const path of ['/research/mission2-results.json','/research/mission2-current-validation-combined.json','/research/mission2-current-validation-combined-account-0.json','/rest/v1/signals',
    '/web-release.json','/hashibot-release.json','https://other.test/asset.json']) {
    let intercepted = false;
    handlers.get('fetch')!({request:new Request(new URL(path,'https://hashibot.test')),respondWith:()=>{intercepted=true;}});
    assert.equal(intercepted,false,path);
  }
});
