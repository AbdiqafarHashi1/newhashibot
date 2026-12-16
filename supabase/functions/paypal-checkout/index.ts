import {createClient} from 'npm:@supabase/supabase-js@2';
import {commerceEnvironment} from '../_shared/commerce-provider-settings.ts';
import {PayPalClient,paypalConfig} from '../_shared/paypal-adapter.ts';
import {reconcilePayPalCheckout} from '../_shared/paypal-commerce.ts';
import {confirmedCommerceMember} from '../_shared/commerce-membership.ts';

const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json','Cache-Control':'no-store'};
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers});if(req.method!=='POST')return reply(405,{state:'METHOD_NOT_ALLOWED'});
 const url=Deno.env.get('SUPABASE_URL')??'',key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'',db=createClient(url,key,{auth:{persistSession:false}});
 const {data:{user}}=await db.auth.getUser((req.headers.get('Authorization')??'').replace(/^Bearer\s+/i,''));if(!user)return reply(401,{state:'AUTHENTICATION_REQUIRED'});
 if(!await confirmedCommerceMember(db,user))return reply(403,{state:'CONFIRMED_HASHIBOT_MEMBERSHIP_REQUIRED'});
 try{
  const body=await req.json(),id=String(body.checkout_id??'');if(!/^[a-f0-9-]{36}$/i.test(id))return reply(422,{state:'CHECKOUT_REQUIRED'});
  const co=await db.from('commerce_checkout_sessions').select('id,status').eq('id',id).eq('customer_id',user.id).eq('provider','PAYPAL').maybeSingle();if(co.error||!co.data)return reply(404,{state:'CHECKOUT_NOT_AVAILABLE'});
  // The browser supplies only its own checkout ID; PayPal token/payer/status query strings have no authority.
  const get=await commerceEnvironment(db,key=>Deno.env.get(key)),config=paypalConfig(get);if(!config)return reply(503,{state:'PAYPAL_NOT_CONFIGURED'});
  const result=await reconcilePayPalCheckout(db,new PayPalClient(config),id);return reply(200,result);
 }catch{return reply(409,{state:'PAYMENT_CONFIRMATION_PENDING',reason:'CHECK_BILLING_BEFORE_ANOTHER_PAYMENT'})}
});
