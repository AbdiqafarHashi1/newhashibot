import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import JSZip from 'jszip';
await mkdir('.tmp/operations-http',{recursive:true});
const outfile=resolve('.tmp/operations-http/mt5-bootstrap-package.mjs');
await build({entryPoints:['src/lib/mt5BootstrapPackage.ts'],outfile,bundle:true,packages:'external',platform:'node',format:'esm',logLevel:'silent'});
const {mt5BootstrapFiles,createMt5BootstrapArchive,MT5_BOOTSTRAP_REQUIRED_FILES}=await import(pathToFileURL(outfile).href);
const fixture={schema_version:'mt5-owner-bootstrap/v1',account_id:'11111111-1111-4111-8111-111111111111',owner_id:'22222222-2222-4222-8222-222222222222',execution_account_id:'33333333-3333-4333-8333-333333333333',credential_ref:'44444444-4444-4444-8444-444444444444',bridge_id:'hbmt5-55555555-5555-4555-8555-555555555555',worker_id:'worker-66666666-6666-4666-8666-666666666666',revision:1,environment:'demo',purpose:'EXECUTION',feed_identity:null,pairing_expires_at:'2026-12-17T02:00:00Z',execution_enabled:false,issued_at:'2026-12-17T01:00:00Z',supabase_url:'https://fixture.invalid',bridge_token:'hbmt5_'+'a'.repeat(64),pairing_code:'0123456789'};
async function sources(){const result={};for(const file of await readdir('mt5-agent'))if(/\.(py|ps1|cmd)$/.test(file)||['.env.example','README.md','requirements.txt'].includes(file))result['mt5-agent/'+file]=await readFile('mt5-agent/'+file,'utf8');for(const file of await readdir('mt5-agent/mql5'))if(file.endsWith('.mq5'))result['mt5-agent/mql5/'+file]=await readFile('mt5-agent/mql5/'+file,'utf8');return result;}
test('actual downloadable ZIP includes complete installer, exact paused account config and only nonsecret metadata',async()=>{
 const source=await sources(),data=await createMt5BootstrapArchive(fixture,source),zip=await JSZip.loadAsync(data);
 const env=await zip.file('mt5-agent/.env').async('string'),metadata=await zip.file('mt5-agent/bootstrap.json').async('string');
 assert.match(env,/MT5_BOOTSTRAP_VERSION="1"/);assert.ok(env.includes(fixture.bridge_token));assert.ok(env.includes('HASHIBOT_PAIRING_CODE="0123456789"'));assert.ok(env.includes('MT5_ACCOUNT_ID="'+fixture.account_id+'"'));assert.match(env,/MT5_EXPECTED_ENVIRONMENT="demo"/);assert.match(env,/MT5_ALLOW_LIVE_EXECUTION="false"/);assert.match(env,/MT5_DATA_ONLY="false"/);
 assert.doesNotMatch(env,/SUPABASE_SERVICE_ROLE_KEY|PASSWORD|ACCOUNT_NUMBER|SUPABASE_ANON/);assert.ok(!metadata.includes(fixture.bridge_token));assert.ok(!metadata.includes(fixture.pairing_code));assert.equal(JSON.parse(metadata).entries_paused,true);assert.match(JSON.parse(metadata).next_step,/install\.cmd.*HashiCalendar.*new empty chart.*start\.cmd/);assert.match(env,/MT5_NEWS_CONTEXT_PATH="AUTO"/);
 for(const file of MT5_BOOTSTRAP_REQUIRED_FILES)assert.equal(await zip.file(file).async('string'),source[file]);
 const manifest=await readFile('src/lib/mt5AgentPackage.ts','utf8');assert.match(manifest,/'\/mt5-agent\/\.env\.example'/);assert.match(manifest,/'\/mt5-agent\/\*\.cmd'/);assert.doesNotMatch(manifest,/'\/mt5-agent\/\.env'/);
});
test('feed package contains no execution pairing; incomplete, path-injected, non-HTTPS and scope-invalid packages are rejected',async()=>{
 const feed={...fixture,purpose:'SCANNER_FEED',execution_account_id:null,pairing_code:null,pairing_expires_at:null,feed_identity:'owner-feed'};
 const values=mt5BootstrapFiles(feed),env=values['mt5-agent/.env'];assert.match(env,/MT5_DATA_ONLY="true"/);assert.match(env,/HASHIBOT_PAIRING_CODE=""/);assert.match(env,/MT5_MARKET_DATA_FEED_ID="owner-feed"/);
 assert.match(JSON.parse(values['mt5-agent/bootstrap.json']).next_step,/No calendar chart is required/);
 const source=await sources();for(const name of MT5_BOOTSTRAP_REQUIRED_FILES){const incomplete={...source};delete incomplete[name];await assert.rejects(createMt5BootstrapArchive(fixture,incomplete),/INCOMPLETE/);}
 await assert.rejects(createMt5BootstrapArchive(fixture,{...source,'mt5-agent/../outside':'bad'}),/PATH_INVALID/);await assert.rejects(createMt5BootstrapArchive(fixture,{...source,'mt5-agent/.env':'persisted-secret'}),/PATH_INVALID/);
 for(const change of [{execution_enabled:true},{environment:'testnet'},{bridge_token:'weak'},{supabase_url:'http://fixture.invalid'},{supabase_url:'https://user:pass@fixture.invalid'},{purpose:'SCANNER_FEED'},{pairing_code:'0123456789\nPASSWORD=x'},{account_id:'foreign\nVALUE=x'}])assert.throws(()=>mt5BootstrapFiles({...fixture,...change}));
 assert.throws(()=>mt5BootstrapFiles({...feed,feed_identity:'safe\nSECRET=x'}));
});
