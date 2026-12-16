// Run the owner's real Edge handler against the same local PostgreSQL fixture as the RPC checks.
import {build} from 'esbuild';
export async function ownerDemoHandler(db){
 let handler;
 const service={
  auth:{getUser:async token=>({data:{user:token?{id:token}:null}})},
  from(table){
   if(!['hashibot_profiles','connected_execution_accounts'].includes(table)) throw Error('unexpected table');
   const query={select:()=>query,eq(key,id){
    if(key!=='id') throw Error('unexpected field');
    return {maybeSingle:async()=>({data:(await db.query('select * from '+table+' where id=$1',[id])).rows[0]})};
   }};return query;
  },
  async rpc(name,p){
   try{
    const result=name==='grant_owner_demo_access'?await db.query('select grant_owner_demo_access($1,$2) as value',[p.p_actor,p.p_account]):
     name==='set_customer_account_runtime'?await db.query('select set_customer_account_runtime($1,$2,$3,$4) as value',[p.p_actor_id,p.p_customer_id,p.p_account_id,p.p_control]):
     (()=>{throw Error('unexpected RPC')})();
    return {data:result.rows[0].value};
   }catch(e){return {error:{message:e.message}};}
  }
 };
 const bundle=await build({entryPoints:['supabase/functions/phase-h-authority/index.ts'],bundle:true,platform:'node',format:'esm',write:false,
  plugins:[{name:'local-edge',setup(b){
   b.onResolve({filter:/^(jsr:|npm:)/},args=>({path:args.path,namespace:'fixture'}));
   b.onLoad({filter:/.*/,namespace:'fixture'},args=>{
    if(args.path.startsWith('jsr:@supabase/functions-js/'))return {contents:'export {}'};
    if(args.path==='npm:@supabase/supabase-js@2')return {contents:'export const createClient=()=>globalThis.ownerDemoService'};
    throw Error('unexpected edge dependency');
   });
  }}]});
 globalThis.ownerDemoService=service;
 globalThis.Deno={env:{get:()=>undefined},serve:fn=>{handler=fn}};
 try{
  await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64')+'#'+crypto.randomUUID());
  return {async invoke(id,body){
   const response=await handler(new Request('https://offline.invalid/',{method:'POST',headers:{Authorization:'Bearer '+id},body:JSON.stringify(body)}));
   const json=await response.json();if(!response.ok)throw Error(json.reason);return json.data;
  },dispose(){delete globalThis.ownerDemoService;delete globalThis.Deno;}};
 }catch(e){delete globalThis.ownerDemoService;delete globalThis.Deno;throw e;}
}
