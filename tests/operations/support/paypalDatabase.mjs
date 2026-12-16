import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {accountSchema} from './accountSchema.mjs';
import {commerceSchema} from './commerceSchema.mjs';

export const PAYPAL_OWNER='11111111-1111-4111-8111-111111111111';
export const PAYPAL_OTHER='22222222-2222-4222-8222-222222222222';
export const paypalSettings={PAYPAL_CLIENT_ID:'client-fixture',PAYPAL_CLIENT_SECRET:'secret-fixture',PAYPAL_MERCHANT_ID:'MERCHANTFIXTURE',PAYPAL_WEBHOOK_ID:'WEBHOOKFIXTURE',PAYPAL_ENVIRONMENT:'production',PAYPAL_BUSINESS_APPROVED:'true'};

export async function paypalDatabase(){
 const db=new PGlite();
 await db.exec(accountSchema);await commerceSchema(db);
 await db.exec(`create view vault.decrypted_secrets as select id,secret as decrypted_secret from vault.secrets;
  alter table phase_h_products add capacity integer,add name text;
  alter table commerce_checkout_sessions add provider_action_url text;
  alter table founding_slot_reservations add checkout_session_id uuid,add created_at timestamptz default now(),add terms_version text;
  create table conditional_signal_setups(updated_at timestamptz,state jsonb);
  create table strategy_release_candidates(state text);
  create table scanner_runs(status text,finished_at timestamptz);
  create table customer_system_certification_runs(provider text,execution_account_id uuid,customer_id uuid,status text,protection_state text,completed_at timestamptz,last_provider_evidence jsonb);
  create table account_closed_provider_outcomes(id uuid,customer_id uuid,execution_account_id uuid);
  insert into profiles values('${PAYPAL_OWNER}','admin'),('${PAYPAL_OTHER}','user');
  insert into commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,configured) values
   ('VIP_SIGNALS','USD',2900,'month','WHOP',1,true),('FOUNDING_AUTO_EXECUTION','USD',10000,'month','WHOP',1,true);
 `);
 for(const name of ['20261017011709_commerce_connection_console.sql','20261030182256_execution_commerce_launch.sql','20261216013759_daraja_fixed_term_execution_access.sql','20261216013907_paypal_standard_checkout.sql'])await db.exec(await readFile(`supabase/migrations/${name}`,'utf8'));
 const enable=async()=>{
  const revision=(await db.query("select revision from commerce_provider_configuration where provider='PAYPAL'")).rows[0].revision;
  await db.query("select control_commerce_provider_configuration($1,'PAYPAL',$2,'VERIFIED',array['VIP_SIGNALS','FOUNDING_AUTO_EXECUTION'])",[PAYPAL_OWNER,revision]);
  await db.query("select control_commerce_provider_configuration($1,'PAYPAL',$2,'ENABLE','{}')",[PAYPAL_OWNER,revision]);return revision;
 };
 const configure=async(settings=paypalSettings)=>{await db.query("select save_commerce_provider_configuration($1,'PAYPAL',$2)",[PAYPAL_OWNER,JSON.stringify(settings)]);return enable()};
 const account=async(customer=PAYPAL_OWNER)=>{
  const id=crypto.randomUUID();await db.query("insert into connected_execution_accounts(id,customer_id,provider,environment,account_id,credential_ref) values($1,$2,'bybit','demo',$3,'fixture')",[id,customer,`fixture-${id}`]);return id;
 };
 const checkout=async({product='VIP_SIGNALS',provider='PAYPAL',currency=provider==='MPESA'?'KES':'USD',amount=product==='VIP_SIGNALS'?2900:10000,version=1,accountId=null,customer=PAYPAL_OWNER,days=30,expires=null}={})=>{
  const row=(await db.query(`insert into commerce_checkout_sessions(customer_id,product_code,provider,currency,amount_minor,price_version,billing_interval,idempotency_key,status,safe_return_url,expires_at,execution_account_id)
   values($1,$2,$3,$4,$5,$6,$7,$8,'CREATED','https://hashibot.app/payment/result',coalesce($9::timestamptz,now()+interval '15 minutes'),$10) returning *`,[customer,product,provider,currency,amount,version,provider==='WHOP'?'month':'fixed_period',crypto.randomUUID(),expires,accountId])).rows[0];
  if(product==='FOUNDING_AUTO_EXECUTION'){
   const slot=(await db.query("select r.* from reserve_founding_slot($1,$2,now()+interval '15 minutes') r",[customer,row.id])).rows[0];
   await db.query("update commerce_checkout_sessions set founding_reservation_id=$2,status='SLOT_RESERVED' where id=$1",[row.id,slot.id]);row.founding_reservation_id=slot.id;row.status='SLOT_RESERVED';
  }
  return row;
 };
 const claim=async(co,action='CREATE',lease=crypto.randomUUID())=>(await db.query("select claim_paypal_order_work($1,$2,$3,$4,'production','MERCHANTFIXTURE','client-fixture') value",[co.id,co.customer_id,action,lease])).rows[0].value;
 const bind=async(co,orderId='ORDER-'+crypto.randomUUID(),captureId='CAPTURE-'+crypto.randomUUID())=>{
  await claim(co);await db.query("select bind_paypal_order_source($1,'production','MERCHANTFIXTURE','client-fixture',$2,$3,$4)",[co.id,orderId,captureId,`https://www.paypal.com/checkoutnow?token=${orderId}`]);
  return (await db.query('select * from commerce_paypal_orders where checkout_id=$1',[co.id])).rows[0];
 };
 const queued=async(co,binding,{eventId=crypto.randomUUID(),paymentStatus='SUCCEEDED',patch={}}={})=>{
  const n={schemaVersion:'phase-i/1',provider:co.provider,providerEventId:eventId,providerEventType:'capture.source_lookup',providerPaymentId:binding.capture_id,providerCheckoutId:binding.order_id,checkoutId:co.id,customerReference:co.customer_id,productReference:co.product_code,amountMinor:Number(co.amount_minor),currency:co.currency,paymentStatus,occurredAt:new Date(Date.now()-1000).toISOString(),verified:true,reconciliationRequired:false,periodStart:null,periodEnd:null,cancelAtPeriodEnd:false,caseType:paymentStatus==='REFUNDED'?'REFUND':paymentStatus==='REVERSED'?'REVERSAL':paymentStatus==='DISPUTED'?'DISPUTE':null,safeEvidence:{sandbox:false,source_lookup_confirmed:true,one_off:true,merchant_id:binding.merchant_id,order_id:binding.order_id,capture_id:binding.capture_id,fixed_period_days:binding.fixed_period_days},...patch};
  await db.query("insert into commerce_payment_events(provider,external_event_id,event_type,signature_verified,processing_state,payload_hash,normalized_event) values($1,$2,$3,true,'RECEIVED','fixture-hash',$4)",[co.provider,eventId,n.providerEventType,JSON.stringify(n)]);
  return {n,process:async()=>(await db.query('select process_canonical_commerce_event($1,$2) value',[co.provider,eventId])).rows[0].value};
 };
 return {db,enable,configure,account,checkout,claim,bind,queued};
}

/** Minimal Supabase transport for integration tests, backed by the actual PostgreSQL functions. */
export function postgresClient(db){
 const name=v=>{if(!/^[a-z_][a-z0-9_]*$/.test(v))throw Error('unsafe fixture identifier');return `"${v}"`};
 const value=v=>v&&typeof v==='object'&&!(v instanceof Date)?JSON.stringify(v):v;
 return {
  async rpc(fn,args){try{const keys=Object.keys(args),r=await db.query(`select public.${name(fn)}(${keys.map((k,i)=>`${name(k)}=>$${i+1}`).join(',')}) value`,keys.map(k=>value(args[k])));return {data:r.rows[0].value,error:null}}catch(error){return {data:null,error}}},
  from(table){
   let action='select',rows,conditions=[],sort='',limit='',single=false,columns='*';
   const q={select(v='*'){columns=v;return q},insert(v){action='insert';rows=v;return q},update(v){action='update';rows=v;return q},eq(k,v){conditions.push([k,'=',v]);return q},neq(k,v){conditions.push([k,'<>',v]);return q},lte(k,v){conditions.push([k,'<=',v]);return q},in(k,v){conditions.push([k,'in',v]);return q},match(v){for(const [k,x] of Object.entries(v))q.eq(k,x);return q},order(k,{ascending=true}={}){sort=` order by ${name(k)} ${ascending?'asc':'desc'}`;return q},limit(v){limit=` limit ${Number(v)}`;return q},maybeSingle(){single=true;return q},single(){single=true;return q},then(resolve,reject){return (async()=>{
    try{
     const params=[],arg=v=>{params.push(value(v));return `$${params.length}`};
     let sql;if(action==='insert'){const keys=Object.keys(rows);sql=`insert into ${name(table)}(${keys.map(name).join(',')}) values(${keys.map(k=>arg(rows[k])).join(',')})`}
     else if(action==='update')sql=`update ${name(table)} set ${Object.entries(rows).map(([k,v])=>`${name(k)}=${arg(v)}`).join(',')}`;
     else sql=`select ${columns==='*'?'*':columns.split(',').map(name).join(',')} from ${name(table)}`;
     if(conditions.length)sql+=' where '+conditions.map(([k,op,v])=>op==='in'?`${name(k)} in(${v.map(arg).join(',')})`:`${name(k)}${op}${arg(v)}`).join(' and ');
     sql+=action==='select'?sort+limit:' returning *';const r=await db.query(sql,params);return {data:single?r.rows[0]??null:r.rows,error:null};
    }catch(error){return {data:null,error}}
   })().then(resolve,reject)}};return q;
  },
 };
}
