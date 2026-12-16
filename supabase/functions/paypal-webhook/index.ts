import {createClient} from 'npm:@supabase/supabase-js@2';
import {commerceEnvironment} from '../_shared/commerce-provider-settings.ts';
import {PayPalClient,paypalConfig,PAYPAL_WEBHOOK_EVENTS} from '../_shared/paypal-adapter.ts';
import {recordPayPalNotification} from '../_shared/paypal-commerce.ts';

Deno.serve(async req=>{
 const reply=(status:number,state:string)=>new Response(JSON.stringify({state}),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
 if(req.method!=='POST')return reply(405,'METHOD_NOT_ALLOWED');
 if(Number(req.headers.get('Content-Length')??0)>262144)return reply(413,'REQUEST_TOO_LARGE');
 const db=createClient(Deno.env.get('SUPABASE_URL')??'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'',{auth:{persistSession:false}});
 try{
  const get=await commerceEnvironment(db,key=>Deno.env.get(key)),config=paypalConfig(get);if(!config)return reply(503,'PAYPAL_NOT_CONFIGURED');
  const client=new PayPalClient(config),event=await client.verifyWebhook(await req.text(),req.headers);
  if(!(PAYPAL_WEBHOOK_EVENTS as readonly string[]).includes(event.event_type))return reply(200,'IGNORED_UNSUPPORTED_EVENT');
  const result=await recordPayPalNotification(db,client,event);return reply(200,result?.state??'RECORDED');
 }catch(error){
  const reason=error instanceof Error?error.message:'';
  if(['PAYPAL_WEBHOOK_SIGNATURE_REQUIRED','PAYPAL_WEBHOOK_SIGNATURE_INVALID','PAYPAL_WEBHOOK_CERT_INVALID','PAYPAL_WEBHOOK_INVALID'].includes(reason))return reply(401,'WEBHOOK_VERIFICATION_REQUIRED');
  // Non-2xx asks PayPal to retry; verified source identifiers are durable before processing.
  return reply(503,'PAYPAL_EVENT_RETRY_REQUIRED');
 }
});
