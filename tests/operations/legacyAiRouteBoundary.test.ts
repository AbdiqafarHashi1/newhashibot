import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';
import express from 'express';
import {retiredAiRoute} from '../../server/ai-route-boundary.ts';

test('retired AI routes never dispatch, even with the former internal token; non-AI routes remain available',async()=>{
 const app=express();let dispatched=0;
 app.use('/api/ai',retiredAiRoute);
 app.use('/api/ai',(_req,res)=>{dispatched++;res.json({unexpected:true})});
 app.get('/api/health',(_req,res)=>res.json({status:'ok'}));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const address=server.address();assert.ok(address&&typeof address!=='string');
  for(const name of ['generate','adaptive-optimizer','marketing','pulse','advisor','alpha']){
   const response=await fetch(`http://127.0.0.1:${address.port}/api/ai/${name}`,{method:'POST',headers:{'x-hashibot-ai-internal-secret':'formerly-valid-server-token','content-type':'application/json'},body:'{"prompt":"paid call must not run"}'});
   assert.equal(response.status,410);assert.equal((await response.json()).error,'USE_CANONICAL_BOUNDED_AI_PIPELINE');
  }
  assert.equal(dispatched,0);assert.equal((await fetch(`http://127.0.0.1:${address.port}/api/health`)).status,200);
  const source=await readFile('server.ts','utf8');
  assert.match(source,/app\.use\("\/api\/ai", retiredAiRoute\)/);
  assert.doesNotMatch(source,/GoogleGenAI|generateContent|HASHIBOT_AI_INTERNAL_SECRET/);
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()))}
});
