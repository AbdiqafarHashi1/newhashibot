import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {StaticRouter} from 'react-router-dom';
import {providerProofUrl} from '../../src/lib/executionAccounts';

await mkdir('.tmp/runtime-proof-ui',{recursive:true});
await build({entryPoints:['src/pages/admin/operator/tabs/RuntimeProofTab.tsx'],outfile:'.tmp/runtime-proof-ui/component.mjs',
 bundle:true,platform:'node',format:'esm',packages:'external',jsx:'automatic',logLevel:'silent'});
const {RuntimeProofTab}=await import('../../.tmp/runtime-proof-ui/component.mjs' as string);
const render=(props:Record<string,unknown>)=>renderToStaticMarkup(createElement(StaticRouter,{location:'/admin/operator/runtime-proof'},createElement(RuntimeProofTab,props)));

test('actual runtime proof screen has no passing or verified assertions when evidence is absent',()=>{
 const html=render({runtimeProof:null,schedulerTruth:[]});
 assert.match(html,/>UNKNOWN</);
 assert.doesNotMatch(html,/>PASS<|>Verified<|Native exchange stop-loss attached|Single Scanner Architecture/);
 assert.match(html,/href="\/admin\/providers"/);
 assert.match(html,/Choose account for provider proof/);
 assert.doesNotMatch(html,/<button/,'the global proof surface navigates to account selection');
});

test('actual failed observations preserve false, zero, unknown values, blockers and observation time',()=>{
 const html=render({runtimeProof:{status:'FAIL',generated_at:'2026-12-16T05:00:00Z',
  proof:{scanner_enabled:false,active_quarantines:0,account_equity:null},blockers:['scanner_disabled']},
  schedulerTruth:[{job_name:'fixture_monitor',provider:'bybit',environment:'demo',status:'WARNING',last_run_at:null,latest_blocker:'not_started'}]});
 assert.match(html,/>FAIL</);assert.match(html,/>WARNING</);assert.doesNotMatch(html,/>PASS</);
 for(const literal of ['>false<','>0<','>UNKNOWN<','scanner_disabled','2026-12-16T05:00:00Z','fixture_monitor','not_started'])assert.ok(html.includes(literal),literal);
});

test('an actual aggregate PASS is shown once without manufacturing provider lifecycle checks',()=>{
 const html=render({runtimeProof:{status:'PASS',generated_at:'2026-12-16T05:00:00Z',proof:{live_trading_disabled:true}}});
 assert.equal((html.match(/>PASS</g)??[]).length,1);
 assert.match(html,/Runtime configuration report/);
 assert.match(html,/verification require evidence from the selected account/);
 assert.doesNotMatch(html,/Trade Management Protection|Native exchange stop-loss attached|Cryptographic and relational verification/);
});

test('missing status or a failed source cannot reuse a passing cached report',()=>{
 assert.doesNotMatch(render({runtimeProof:{generated_at:'2026-12-16T05:00:00Z',proof:{scanner_enabled:false}}}),/>PASS</);
 const html=render({runtimeProof:{status:'PASS',proof:{scanner_enabled:true}},sourceError:'Backend unavailable'});
 assert.doesNotMatch(html,/>PASS</);assert.match(html,/>UNKNOWN</);assert.match(html,/Backend unavailable/);
});

test('proof routes pin the selected connected account and never fall back across provider or environment',()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const paused={id,provider:'BYBIT',environment:'demo',enabled:false,execution_enabled:false};
 assert.equal(providerProofUrl(paused),`/admin/providers/bybit?account_id=${id}&tab=diagnostics_debug`);
 assert.equal(providerProofUrl({id,provider:'binance',environment:'testnet'}),`/admin/providers/binance?account_id=${id}&tab=diagnostics_debug`);
 for(const account of [{id,provider:'bybit',environment:'live'},{id,provider:'bybit',environment:'testnet'},
  {id,provider:'binance',environment:'demo'},{id,provider:'MT5',environment:'demo'},
  {id:'',provider:'bybit',environment:'demo'}])assert.equal(providerProofUrl(account),null);
});
