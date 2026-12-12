import {useEffect,useState} from 'react';
import {hasFullSignalAccess} from './customerAccess';
import {supabase} from './supabase';
import type {CustomerSubscription} from './types';

const executionProducts=new Set(['AUTO_EXECUTION','FOUNDING_AUTO_EXECUTION','FOUNDING_PROP_EXECUTION']);
type Entitlement={product_code:string;state:string;valid_from?:string|null;valid_until:string|null;revoked_at?:string|null};
export function portalAccess(subscription:CustomerSubscription|null,entitlements:Entitlement[],now=Date.now()){
 const current=(row:Entitlement)=>['ACTIVE','TRIAL','GRACE'].includes(row.state)&&Boolean(row.valid_from)&&Date.parse(row.valid_from!)<=now&&!row.revoked_at&&row.valid_until!==null&&Date.parse(row.valid_until)>now;
 // The canonical subscription RPC has checked payment or an audited owner grant.
 // A raw VIP entitlement row alone never proves usable paid access.
 const signals=hasFullSignalAccess(subscription)&&Boolean(subscription?.expires_at)&&Date.parse(subscription!.expires_at!)>now;
 const executionRows=entitlements.filter(row=>executionProducts.has(row.product_code)&&current(row));
 return {signals,execution:executionRows.length>0,vipExpiry:signals?subscription?.expires_at??null:null,
  executionExpiry:executionRows.map(row=>row.valid_until!).sort((a,b)=>Date.parse(a)-Date.parse(b)).at(-1)??null,
  subscription,executionHistory:entitlements.some(row=>executionProducts.has(row.product_code)),executionPlans:[...new Set(executionRows.map(row=>row.product_code))]};
}

export function usePortalAccess(userId?:string){
 const [observation,setObservation]=useState<{owner:string;subscription:CustomerSubscription|null;entitlements:Entitlement[];error:boolean}|null>(null);
 const [now,setNow]=useState(Date.now);
 useEffect(()=>{
  let active=true;
  let request=0;
  if(!userId)return;
  const load=async()=>{
   const run=++request;
   const [sub,rows]=await Promise.all([
    supabase.rpc('my_release1_customer_subscription'),
    supabase.from('phase_h_entitlements').select('product_code,state,valid_from,valid_until,revoked_at').eq('customer_id',userId),
   ]);
   if(active&&run===request)setObservation({owner:userId,subscription:sub.error?null:sub.data,entitlements:rows.error?[]:rows.data??[],error:Boolean(rows.error||sub.error)});
  };
  void load();
  const reload=window.setInterval(()=>void load(),60_000);
  const clock=window.setInterval(()=>setNow(Date.now()),30_000);
  const resume=()=>{setNow(Date.now());void load();};
  window.addEventListener('focus',resume);
  return()=>{active=false;clearInterval(reload);clearInterval(clock);window.removeEventListener('focus',resume);};
 },[userId]);
 const current=observation?.owner===userId?observation:null;
 return {...portalAccess(current?.subscription??null,current?.entitlements??[],now),loading:Boolean(userId&&!current),error:Boolean(current?.error)};
}
