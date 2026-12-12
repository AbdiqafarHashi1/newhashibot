import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.57.4";
import {configuredOwnerAllowed} from '../_shared/owner-bootstrap.ts';
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization, X-Client-Info, Apikey"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return reply({state:'BLOCKED',reason:'METHOD_NOT_ALLOWED'},405);
 try{
  const db=createClient(Deno.env.get('SUPABASE_URL')??'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'',{auth:{persistSession:false}});
  const token=req.headers.get('Authorization')?.replace(/^Bearer\s+/i,'');
  if(!token)return reply({state:'BLOCKED',reason:'SIGN_IN_REQUIRED'},401);
  const {data:{user},error}=await db.auth.getUser(token);
  if(error||!user)return reply({state:'BLOCKED',reason:'SIGN_IN_REQUIRED'},401);
  if(!configuredOwnerAllowed(Deno.env.get('OWNER_BOOTSTRAP_USER_ID'),user))return reply({state:'BLOCKED',reason:'OWNER_APPROVAL_REQUIRED'},403);
  const result=await db.rpc('bootstrap_configured_owner',{p_user_id:user.id});
  if(result.error)return reply({state:'BLOCKED',reason:'OWNER_BOOTSTRAP_UNAVAILABLE'},409);
  return reply(result.data);
 }catch{return reply({state:'BLOCKED',reason:'OWNER_BOOTSTRAP_UNAVAILABLE'},503);}
});
