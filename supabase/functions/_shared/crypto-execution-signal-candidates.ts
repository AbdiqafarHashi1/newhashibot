/** Reuse Signal Mode strategy outputs as proposals, not publication or order authority.
 * Invoke with freshly evaluated closed-market events before Telegram transport.
 * The four execution modes own their own allowlists and risk/exit policies.
 * No subscriber receipt, VIP publication flag, or A++ grade grants execution release.
 */
import { customerSignalSymbols,SIGNAL_VERSION } from './vip-engine/release-catalog.ts';
import { nativeSignalCatalog } from './vip-engine/native-catalog.ts';
import type { LifecycleEvent } from './vip-engine/types.ts';
import type { NativeEvent } from './vip-engine/native-reference.ts';
import type { SpotEvent } from './vip-engine/spot-trend.ts';
export type CryptoExecutionMode='PERSONAL_SMART'|'PERSONAL_TURBO'|'EVALUATION'|'FUNDED'|'INSTANT';
export type CryptoVenue='SPOT'|'USDT_PERPETUAL';
type Scope={strategy:string;symbols:readonly string[];venue:CryptoVenue};
const spotDaily='crypto.daily-ema-trend';
export const CRYPTO_SIGNAL_EXECUTION_POOL:readonly Scope[]=Object.freeze([
 ...Object.entries(customerSignalSymbols).filter(([id])=>!id.startsWith('FX-')).map(([strategy,symbols]):Scope=>({strategy,symbols,venue:strategy===spotDaily?'SPOT':'USDT_PERPETUAL'})),
 ...Object.entries(nativeSignalCatalog).filter(([,s])=>s.venue==='SPOT').map(([strategy,s]):Scope=>({strategy,symbols:s.symbols,venue:'SPOT'})),
]);
export type ExecutionCandidateScope={mode:CryptoExecutionMode;venue:CryptoVenue;strategy:string;version:string;symbols:readonly string[]};
export type CryptoExecutionProposal={sourceId:string;strategy:string;version:string;symbol:string;venue:CryptoVenue;mode:CryptoExecutionMode;
 direction:'LONG'|'SHORT';observedAt:number;expiresAt:number;entry:number;stop:number;sourceTarget:number|null;sourceManagement:string;sourceExitAt:number|null};
type Event=LifecycleEvent|NativeEvent|SpotEvent;
export function cryptoExecutionProposals(events:readonly Event[],mode:CryptoExecutionMode,venue:CryptoVenue,scopes:readonly ExecutionCandidateScope[],now:number):CryptoExecutionProposal[]{
 if(!Number.isSafeInteger(now))return [];
 const out:CryptoExecutionProposal[]=[];
 for(const e of events){
  if(e.signal_status!=='CONFIRMED'||e.channel!=='vip_crypto'||e.strategy_version!==SIGNAL_VERSION)continue;
  const spec=CRYPTO_SIGNAL_EXECUTION_POOL.find(s=>s.strategy===e.strategy_id&&s.venue===venue&&s.symbols.includes(e.symbol));
  if(!spec||!scopes.some(s=>s.mode===mode&&s.venue===venue&&s.strategy===e.strategy_id&&s.version===SIGNAL_VERSION&&s.symbols.includes(e.symbol)))continue;
  const at=Date.parse(e.timestamp_utc),expires=Date.parse(e.entry_expires_at??'');
  if(!Number.isFinite(at)||!Number.isFinite(expires)||at>now||now>=expires||expires-at>20*60_000)continue;
  if(!e.parent_conditional_id||!e.parent_conditional_id.startsWith('vip-v1:'+e.strategy_id+':'+e.symbol+':'+e.direction+':'))continue;
  if(!['LONG','SHORT'].includes(e.direction)||venue==='SPOT'&&e.direction!=='LONG')continue;
  const entry=e.entry_price,stop=e.sl,side=e.direction==='LONG'?1:-1;
  if(typeof entry!=='number'||!Number.isFinite(entry)||!Number.isFinite(stop)||entry<=0||stop<=0||side*(entry-stop)<=0)continue;
  const target='tp1' in e?e.tp1:undefined;
  if(target!==undefined&&(!Number.isFinite(target)||target<=0||side*(target-entry)<=0))continue;
  const exit='exit_by' in e&&e.exit_by?Date.parse(e.exit_by):'entry_window' in e&&e.entry_window?e.entry_window.exit_ms:null;
  if(exit!==null&&(!Number.isFinite(exit)||exit<=now))continue;
  const management=('management' in e&&e.management)||'FIXED_REFERENCE';
  const native=nativeSignalCatalog[e.strategy_id];
  if(venue==='SPOT'){
   if(!('instrument' in e)||e.instrument!=='SPOT')continue;
   if(native ? management!=='NATIVE_REFERENCE' : e.strategy_id!==spotDaily||management!=='DAILY_SPOT_TRAIL')continue;
  }else if(management!=='FULL_TARGET'||target===undefined||exit===null||('instrument' in e&&e.instrument!=='USDT_PERPETUAL'))continue;
  if('entry_low' in e&&e.entry_low!==undefined&&(!Number.isFinite(e.entry_low)||entry<e.entry_low))continue;
  if('entry_high' in e&&e.entry_high!==undefined&&(!Number.isFinite(e.entry_high)||entry>e.entry_high))continue;
  // Source geometry is retained as evidence. Product-specific order sizing and
  // lifecycle contracts must be built and independently authorized downstream.
  out.push({sourceId:e.parent_conditional_id,strategy:e.strategy_id,version:SIGNAL_VERSION,symbol:e.symbol,venue,mode,
    direction:e.direction,observedAt:at,expiresAt:expires,entry,stop,sourceTarget:target??null,sourceManagement:management,sourceExitAt:exit});
 }
 return [...new Map(out.map(p=>[p.sourceId,p])).values()];
}
