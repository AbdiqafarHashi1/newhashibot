import type {AiCryptoVenue} from './ai-crypto-position-manager.ts';
import type {AiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';

type Pause = (ms:number)=>Promise<void>;
const pause:Pause = ms => new Promise(resolve=>setTimeout(resolve,ms));

export function approvedDemoFollowup(grant:AiDemoSignalMirrorScope|undefined,provider:string,
 environment:string,accountId:string,customerId:string) {
 return !!grant && grant.schema==='ai-demo-signal-mirror/v1' && grant.mode==='SAMPLE_ALL_PUBLISHED' &&
   ((provider==='BYBIT'&&environment==='DEMO')||(provider==='BINANCE'&&environment==='TESTNET')) &&
   grant.provider===provider && grant.environment===environment && grant.accountId===accountId &&
   grant.customerId===customerId && grant.approvedBy===customerId && !!accountId && !!customerId;
}

/** A scheduled pass may hold the lease when a new order arrives. Never
 * steal a lease, retry an uncertain RPC, or retry the adoption itself. */
export async function acquireDemoFollowup(acquire:()=>Promise<boolean>, wait:Pause=pause) {
 for(const delay of [0,100,250,500,1000,1500]){
   if(delay)await wait(delay);
   if(await acquire())return true;
 }
 return false;
}

/** Only for the first pass after adoption. Exchanges can publish their
 * acknowledgements before order and position reads converge. Repeat only
 * exact GETs. A partial fill goes straight to the existing safety path. */
export function immediateDemoVenue(venue:AiCryptoVenue,wait:Pause=pause):AiCryptoVenue{
 let filledSymbol:string|undefined;
 let firstPosition=true;
 return {
  ...venue,
  cancel:order=>venue.cancel(order),
  place:order=>venue.place(order),
  priceTick:symbol=>venue.priceTick(symbol),
  async lookup(symbol,client,kind,id){
   let order=await venue.lookup(symbol,client,kind,id);
   if(kind==='ENTRY'){
    for(const delay of [80,160,320,640]){
     if(order && (order.status!=='OPEN'||order.filledQuantity!==0))break;
     await wait(delay);
     const current=await venue.lookup(symbol,client,kind,id);
     if(current && order && current.id!==order.id)throw Error('AI_NATIVE_ORDER_IDENTITY_MISMATCH');
     order=current??order;
    }
    if(order?.status==='FILLED'&&order.filledQuantity>0)filledSymbol=symbol;
   }
   // Bybit's newly acknowledged conditional can take a moment to appear.
   // An absent pre-placement query has no id and is never polled.
   if((kind==='STOP'||kind==='TARGET')&&id&&!order){
    for(const delay of [80,160]){
     await wait(delay);
     order=await venue.lookup(symbol,client,kind,id);
     if(order)break;
    }
   }
   return order;
  },
  async position(symbol,fill){
   const retry=firstPosition&&filledSymbol===symbol;
   firstPosition=false;
   let position=await venue.position(symbol,fill);
   if(retry)for(const delay of [80,160,320,640]){
    if(position)break;
    await wait(delay);
    position=await venue.position(symbol,fill);
   }
   return position;
  }
 };
}

const states=new Set(['LEASE_HELD','RECONCILING','PROTECTION_PENDING','PROTECTED','TP1_PROTECTED','BREAKEVEN',
 'ENTRY_PENDING','CLOSED','SAFETY_CLOSING','CLEANUP_PENDING']);
/** Diagnostic only. Never copy a raw provider exception, signed URL, account
 * identifier, or unrelated fields through to an authorization receipt. */
export function demoManagementReceipt(value:unknown){
 const v=value as Record<string,unknown>|null;
 if(!v||v.schema!=='demo-immediate-management/v1'||typeof v.state!=='string'||!states.has(v.state))return {};
 const code=typeof v.code==='string'&&/^(AI_NATIVE_|AI_MONITOR_|BYBIT_POSITION_|DEMO_)[A-Z_]{1,64}$/.test(v.code)
  ? v.code : undefined;
 return {management:{schema:v.schema,state:v.state,protection_verified:v.protection_verified===true&&
   ['PROTECTED','TP1_PROTECTED','BREAKEVEN'].includes(v.state),...(code?{code}:{})}};
}
