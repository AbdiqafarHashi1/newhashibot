import {createClient} from "npm:@supabase/supabase-js@2";

const headers={"Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json","Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,content-type,idempotency-key,apikey,x-client-info"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});

Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers});
 if(req.method!=='POST')return reply({state:'BLOCKED'},405);
 const url=Deno.env.get('SUPABASE_URL'),anon=Deno.env.get('SUPABASE_ANON_KEY'),key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||!anon||!key)return reply({state:'READY_FOR_CONFIGURATION'},503);
 const authorization=req.headers.get('authorization')??'';
 const {data:{user}}=await createClient(url,anon,{global:{headers:{Authorization:authorization}}}).auth.getUser();
 if(!user)return reply({state:'BLOCKED',reason:'AUTHENTICATION_REQUIRED'},401);
 const db=createClient(url,key,{auth:{persistSession:false}});
 const {data:member,error:memberError}=await db.from('hashibot_profiles').select('id').eq('id',user.id).maybeSingle();
 if(memberError||!member)return reply({state:'BLOCKED',reason:'HASHIBOT_ACCOUNT_REQUIRED'},403);
 const idempotency=req.headers.get('idempotency-key');
 if(!idempotency||idempotency.length>120)return reply({state:'BLOCKED',reason:'IDEMPOTENCY_KEY_REQUIRED'},422);
 const {data,error}=await db.rpc('enroll_free_signals',{p_customer:user.id});
 return reply(error?{state:'BLOCKED',reason:'ENROLLMENT_FAILED'}:data,error?500:200);
});
