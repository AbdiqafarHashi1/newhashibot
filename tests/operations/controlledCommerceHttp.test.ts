import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir} from 'node:fs/promises';

test('actual checkout HTTP gate rejects shared identities and client flags, then submits only the one server-authorized payment',async()=>{
 const global=globalThis as any,old={Deno:global.Deno,client:global.__controlledCommerceClient,fetch:global.fetch};
 const CUSTOMER='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222';
 const PRICE='44444444-4444-4444-8444-444444444444',GRANT='55555555-5555-4555-8555-555555555555',KEY='verify.fixed-fixture';
 const provider={enabled:false,revision:1,verified_revision:1,verified_products:['VIP_SIGNALS']};
 const price={id:PRICE,provider:'MPESA',product_code:'VIP_SIGNALS',currency:'KES',amount_minor:120000,version:1,configured:false,fixed_period_days:7,billing_interval:'fixed_period',active:true};
 const checkouts:any[]=[],attempts:any[]=[],transport:string[]=[],mutations:string[]=[];
 let handler:any;
 const users:any={customer:{id:CUSTOMER,email_confirmed_at:'2026-12-16T00:00:00Z'},other:{id:OTHER,email_confirmed_at:'2026-12-16T00:00:00Z'},shared:{id:'beirut',email_confirmed_at:'2026-12-16T00:00:00Z'},unconfirmed:{id:CUSTOMER}};
 const db={
  from(table:string){
   let operation='select',values:any,single=false;const filters:((x:any)=>boolean)[]=[];
   const q:any={select:()=>q,insert:(v:any)=>{operation='insert';values=v;return q;},update:(v:any)=>{operation='update';values=v;return q;},eq:(k:string,v:any)=>{filters.push(x=>x[k]===v);return q;},neq:(k:string,v:any)=>{filters.push(x=>x[k]!==v);return q;},is:(k:string,v:any)=>{filters.push(x=>(x[k]??null)===v);return q;},in:(k:string,v:any[])=>{filters.push(x=>v.includes(x[k]));return q;},order:()=>q,limit:()=>q,maybeSingle:()=>{single=true;return q;},single:()=>{single=true;return q;},then:(resolve:any,reject:any)=>Promise.resolve().then(()=>{
    let rows:any[]=table==='hashibot_profiles'?[{id:CUSTOMER,role:'user'},{id:OTHER,role:'user'}]:table==='commerce_provider_configuration'?[{provider:'MPESA',...provider}]:table==='commerce_product_prices'?[price]:table==='commerce_checkout_sessions'?checkouts:table==='commerce_payment_attempts'?attempts:[];
    if(operation==='insert'){
     if(table==='commerce_checkout_sessions'&&rows.some(x=>x.customer_id===values.customer_id&&x.idempotency_key===values.idempotency_key))return{data:null,error:{code:'23505'}};
     mutations.push(table);const row={id:crypto.randomUUID(),...values};rows.push(row);return{data:single?row:[row],error:null};
    }
    rows=rows.filter(x=>filters.every(f=>f(x)));
    if(operation==='update'){mutations.push(table);for(const row of rows)Object.assign(row,values);}
    return{data:single?rows[0]??null:rows,error:null,count:rows.length};
   }).then(resolve,reject)};return q;
  },
  async rpc(name:string,a:any){
   if(name==='market_sales_readiness')return{data:{analysis_ready:true,execution_providers:[]}};
   if(name==='load_commerce_provider_configuration')return{data:a.p_provider==='MPESA'?{DARAJA_CONSUMER_KEY:'fake-key',DARAJA_CONSUMER_SECRET:'fake-secret',DARAJA_SHORT_CODE:'123456',DARAJA_PASSKEY:'fake-passkey',DARAJA_CALLBACK_URL:'https://fixture.supabase.co/functions/v1/mpesa-webhook',DARAJA_ENVIRONMENT:'production'}:null};
   if(name==='validate_commerce_verification_authorization')return a.p_id===GRANT&&a.p_customer===CUSTOMER&&a.p_provider==='MPESA'&&a.p_product==='VIP_SIGNALS'&&a.p_price===PRICE&&a.p_revision===1&&a.p_account===null&&a.p_key===KEY?{data:{authorized:true,expires_at:new Date(Date.now()+30*60000).toISOString()}}:{data:null,error:{message:'CONTROLLED_CHECKOUT_NOT_AUTHORIZED'}};
   if(name==='claim_commerce_provider_submission'){const co=checkouts.find(x=>x.id===a.p_checkout_id),attempt=attempts.find(x=>x.id===a.p_attempt_id);if(co)co.status='PROVIDER_PENDING';if(attempt)attempt.provider_state='SUBMISSION_IN_PROGRESS';return{data:true};}
   if(name==='acknowledge_mpesa_submission'){checkouts.find(x=>x.id===a.p_checkout).status='ACTION_REQUIRED';return{data:{state:'ACTION_REQUIRED'}};}
   throw Error(`Unexpected RPC ${name}`);
  },
 };
 try{
  global.__controlledCommerceClient=(options:any)=>({...db,auth:{getUser:async(token?:string)=>({data:{user:users[(token??options?.global?.headers?.Authorization??'').replace(/^Bearer\s+/i,'')]??null}})}});
  global.Deno={env:{get:(key:string)=>({SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_ANON_KEY:'public-fixture',SUPABASE_SERVICE_ROLE_KEY:'private-service-fixture'} as Record<string,string>)[key]},serve:(fn:any)=>handler=fn};
  global.fetch=async(url:string,options:any)=>{
   transport.push(url);
   if(url==='https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials')return Response.json({access_token:'fake-oauth-token'});
   if(url==='https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest'){assert.equal(JSON.parse(options.body).Amount,1200);return Response.json({ResponseCode:'0',MerchantRequestID:'merchant-fixture',CheckoutRequestID:'request-fixture'});}
   throw Error('Unexpected external transport in local test');
  };
  await mkdir('.tmp/controlled-commerce-http',{recursive:true});
  await build({entryPoints:['supabase/functions/commerce-checkout/index.ts'],outfile:'.tmp/controlled-commerce-http/handler.mjs',bundle:true,platform:'node',format:'esm',logLevel:'silent',plugins:[{name:'local-client',setup(b){b.onResolve({filter:/^npm:/},args=>({path:args.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const createClient=(_url,_key,options)=>globalThis.__controlledCommerceClient(options);',loader:'js'}));}}]});
  await import('../../.tmp/controlled-commerce-http/handler.mjs' as string);
  const call=async(token='customer',patch:any={},key=KEY)=>{
   const response=await handler(new Request('https://fixture.supabase.co/functions/v1/commerce-checkout',{method:'POST',headers:{Authorization:`Bearer ${token}`,'x-idempotency-key':key},body:JSON.stringify({product_code:'VIP_SIGNALS',provider:'MPESA',currency:'KES',term_days:7,amount_minor:120000,phone:'0700000000',...patch})}));return{status:response.status,body:await response.json()};
  };
  assert.equal((await call('unknown')).status,401);
  assert.equal((await call('shared',{verification_authorization_id:GRANT})).status,403);
  assert.equal((await call('unconfirmed',{verification_authorization_id:GRANT})).status,403);
  assert.equal((await call('customer',{verification:true,is_admin:true})).body.reason,'RELEASE1_SALES_PAUSED');
  assert.equal((await call('customer',{verification_authorization_id:true})).status,422);
  assert.equal((await call('other',{verification_authorization_id:GRANT})).status,403);
  assert.equal((await call('customer',{verification_authorization_id:GRANT},'different-attempt')).status,403);
  assert.equal((await call('customer',{verification_authorization_id:GRANT,amount_minor:120001})).body.reason,'CLIENT_PRICE_TAMPERING');
  assert.equal(transport.length,0);assert.equal(checkouts.length,0);
  const success=await call('customer',{verification_authorization_id:GRANT});assert.equal(success.status,200);assert.equal(success.body.state,'ACTION_REQUIRED');
  assert.equal(checkouts.length,1);assert.equal(checkouts[0].verification_authorization_id,GRANT);assert.equal(transport.length,2);
  assert.ok(!JSON.stringify(success).includes('private-service-fixture'));
  const duplicate=await call('customer',{verification_authorization_id:GRANT});assert.equal(duplicate.body.checkout_id,success.body.checkout_id);assert.equal(transport.length,2,'same authorization never repeats the native payment request');
  assert.equal((await call()).body.reason,'RELEASE1_SALES_PAUSED');assert.equal(provider.enabled,false);assert.equal(price.configured,false);
  assert.ok(!mutations.includes('commerce_provider_configuration'));assert.ok(!mutations.includes('commerce_product_prices'));
 }finally{global.Deno=old.Deno;global.__controlledCommerceClient=old.client;global.fetch=old.fetch;}
});
