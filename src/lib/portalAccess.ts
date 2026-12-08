import {useEffect,useState} from 'react';
import {hasFullSignalAccess} from './customerAccess';
import {supabase} from './supabase';
import type {CustomerSubscription} from './types';

const executionProducts=new Set(['AUTO_EXECUTION','FOUNDING_AUTO_EXECUTION','FOUNDING_PROP_EXECUTION']);
type Entitlement={product_code:string;state:string;valid_until:string|null};
export function portalAccess(subscription:CustomerSubscription|null,entitlements:Entitlement[],now=Date.now()){
 const current=(row:Entitlement)=>['ACTIVE','TRIAL','GRACE'].includes(row.state)&&row.valid_until!==null&&Date.parse(row.valid_until)>now;
 const vipExpiry=entitlements.filter(row=>row.product_code==='VIP_SIGNALS'&&current(row))
  .map(row=>row.valid_until!).sort((a,b)=>Date.parse(a)-Date.parse(b)).at(-1);
 const projected=hasFullSignalAccess(subscription);
 return {signals:projected||Boolean(vipExpiry),execution:entitlements.some(row=>executionProducts.has(row.product_code)&&current(row)),
  vipExpiry:vipExpiry??subscription?.expires_at??null};
}

export function usePortalAccess(userId?:string){
 const [observation,setObservation]=useState<{owner:string;subscription:CustomerSubscription|null;entitlements:Entitlement[];error:boolean}|null>(null);
 const [now,setNow]=useState(Date.now);
 useEffect(()=>{
  let active=true;
  if(!userId)return;
  const load=async()=>{
   const [sub,rows]=await Promise.all([
    supabase.rpc('my_release1_customer_subscription'),
    supabase.from('phase_h_entitlements').select('product_code,state,valid_until').eq('customer_id',userId),
   ]);
   if(active)setObservation({owner:userId,subscription:sub.error?null:sub.data,entitlements:rows.error?[]:rows.data??[],error:Boolean(rows.error||sub.error)});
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
