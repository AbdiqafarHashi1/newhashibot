// Hard fail-closed production preflight via the official Supabase Management API.
// The request is a single SELECT explicitly marked read_only, no DB password
// and no database mutation. No sensitive response data is logged.
import {readFileSync} from 'node:fs';

const ref='uqiwbzfcntlcyyewawfc';
const token=process.env.SUPABASE_ACCESS_TOKEN;
if(typeof token!=='string'||token.length<20)throw Error('SUPABASE_ACCESS_TOKEN_NOT_CONFIGURED');
const query=readFileSync('.github/hashibot-edge-paused-preflight.sql','utf8').trim();
if(!/^--[\s\S]*?select\s/i.test(query) || /\b(insert|update|delete|alter|drop|create|truncate|grant|revoke|copy|call)\s/i.test(query))
  throw Error('PREFLIGHT_SQL_NOT_READ_ONLY');
const response=await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`,{
 method:'POST',
 headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
 body:JSON.stringify({query,read_only:true}),
 signal:AbortSignal.timeout(30000),
 redirect:'error',
});
if(!response.ok)throw Error('SUPABASE_PAUSED_PREFLIGHT_HTTP_'+response.status);
const payload=await response.json();
const rows=Array.isArray(payload)?payload
  :Array.isArray(payload?.result)?payload.result
  :Array.isArray(payload?.data)?payload.data:null;
if(!rows||rows.length!==1||Number(rows[0]?.paused_release_guard)!==1)
  throw Error('SUPABASE_PRODUCTION_NOT_VERIFIABLY_PAUSED');
console.log('Read-only production preflight PASSED: four migrations, AI OFF, schedules OFF, execution OFF.');
