import {collectBybitPages} from './bybit-managed-protection.ts';

type Fields=Record<string,any>;
type Read=(cursor?:string)=>Promise<Fields>;
export type ManagedDemoFill={side:'BUY'|'SELL';quantity:number;price:number};
type Options={demo?:boolean;managedDemoFill?:ManagedDemoFill;symbol?:string;oneWay?:boolean;now?:()=>number;maxPages?:number};
function requireTruth(value:unknown,reason:string):asserts value {if(!value)throw Error(reason);}
const number=(value:unknown):number|null=>(typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&Number.isFinite(Number(value))?Number(value):null;
const positive=(value:unknown)=>{const n=number(value);return n!==null&&n>0;};
const absentProtection=(value:unknown)=>value===undefined||value===null||value===''||number(value)===0;
const sameProtection=(a:unknown,b:unknown)=>absentProtection(a)&&absentProtection(b)||positive(a)&&number(a)===number(b);

/** Read a complete signed Bybit position snapshot. Cursor-boundary overlap is
 * not a second position. Flat overlap uses explicit mode/size/leverage; active
 * overlap also requires stable side, quantity, entry and protective settings.
 * Changing mark/valuation/history is allowed only after these facts agree.
 * Same-page duplicates and non-boundary repeats never certify uniqueness. */
export async function readBybitPositionPages(read:Read,options:Options={}){
 const now=options.now??Date.now,seen=new Map<string,{row:Fields;at:number}>();
 let lastBoundary:string|null=null,pageCount=0,oldest=Infinity,latest=0;
 const fresh=(at:unknown)=>{
  const current=now();requireTruth(Number.isSafeInteger(at)&&Number(at)>=current-15000&&Number(at)<=current+1000,'BYBIT_POSITION_RESPONSE_STALE');
  oldest=Math.min(oldest,Number(at));latest=Math.max(latest,Number(at));
 };
 const list=await collectBybitPages(async cursor=>{
  const page=await read(cursor);pageCount++;fresh(page?._bybit_response_time);
  requireTruth(Array.isArray(page.list),'PROVIDER_SNAPSHOT_MALFORMED');
  const inPage=new Set<string>(),admitted:Fields[]=[];let finalKey:string|null=null;
  for(let index=0;index<page.list.length;index++){
   const raw=page.list[index];
   requireTruth(raw&&typeof raw==='object'&&!Array.isArray(raw)&&typeof raw.symbol==='string'&&/^[A-Z0-9_-]{1,64}$/.test(raw.symbol),'BYBIT_POSITION_SCOPE_INVALID');
   const slot=number(raw.positionIdx),size=number(raw.size);
   requireTruth(slot!==null&&[0,1,2].includes(slot)&&size!==null&&size>=0,'BYBIT_POSITION_FIELDS_INVALID');
   requireTruth(!options.symbol||raw.symbol===options.symbol,'BYBIT_POSITION_SYMBOL_MISMATCH');
   requireTruth(!options.oneWay||slot===0,'AI_NATIVE_ONE_WAY_POSITION_REQUIRED');
   if(size>0)requireTruth(['Buy','Sell'].includes(raw.side)&&positive(raw.avgPrice)&&positive(raw.markPrice),'BYBIT_ACTIVE_POSITION_FIELDS_INVALID');
   const key=raw.symbol+':'+slot;finalKey=key;
   requireTruth(!inPage.has(key),'BYBIT_POSITION_DUPLICATE_IN_PAGE');inPage.add(key);
   const observed=seen.get(key),prior=observed?.row;
   if(prior&&observed){
    requireTruth(!!cursor&&index===0&&lastBoundary===key,'BYBIT_POSITION_NON_BOUNDARY_DUPLICATE');
    const priorSize=number(prior.size),flat=priorSize===0&&size===0;
    // Bybit Demo can append an uninitialized, empty default slot after
    // a real position. For management only, require the prior active row
    // to match the already verified native fill. Never discard an active
    // row, a timestamped change, or any attached protection.
    const fill=options.managedDemoFill;
    const managed=fill && priorSize!==null && priorSize>0 && priorSize<=fill.quantity &&
       Number.isSafeInteger(prior.seq) && prior.seq>=0 && prior.side.toUpperCase()===fill.side &&
       number(prior.avgPrice)===fill.price && positive(fill.price) && positive(fill.quantity);
    if(options.demo && options.symbol===raw.symbol && options.oneWay && size===0 &&
       (flat&&prior.side===''||managed) &&
       page.list.length===1 && page.nextPageCursor==='' && raw.seq===-1 &&
       raw.createdTime==='' && raw.updatedTime==='' && raw.positionStatus==='' &&
       raw.markPrice==='' && raw.avgPrice==='' && raw.side==='' &&
       prior.positionStatus==='Normal' && positive(prior.createdTime) && positive(prior.updatedTime) &&
       positive(prior.markPrice) && positive(prior.leverage) && positive(raw.leverage) &&
       prior.riskId===raw.riskId && positive(raw.riskLimitValue) && raw.riskLimitValue===prior.riskLimitValue &&
       [prior,raw].every(r=>r.isReduceOnly===false && ['stopLoss','takeProfit','trailingStop','activePrice'].every(k=>absentProtection(r[k]))))continue;
    requireTruth(slot===0&&positive(prior.leverage)&&positive(raw.leverage)&&number(prior.leverage)===number(raw.leverage),'BYBIT_POSITION_BOUNDARY_CONFLICT');
    if(!flat)requireTruth(priorSize!==null&&priorSize>0&&size>0&&priorSize===size&&prior.side===raw.side
     &&number(prior.avgPrice)===number(raw.avgPrice)&&prior.tpslMode===raw.tpslMode
     &&sameProtection(prior.stopLoss,raw.stopLoss)&&sameProtection(prior.takeProfit,raw.takeProfit)&&sameProtection(prior.trailingStop,raw.trailingStop)&&sameProtection(prior.activePrice,raw.activePrice),
     'BYBIT_POSITION_BOUNDARY_CONFLICT');
    // The admitted object is already in the collected array. Replace all of
    // its fields so consumers receive one complete latest native row, not a
    // mixture of old and new evidence. The latest fresh mark is authoritative.
    if(Number(page._bybit_response_time)>=observed.at){
     for(const key of Object.keys(prior))delete prior[key];Object.assign(prior,raw);observed.at=Number(page._bybit_response_time);
    }
   }else{
    const row={...raw};seen.set(key,{row,at:Number(page._bybit_response_time)});admitted.push(row);
   }
  }
  lastBoundary=finalKey;return {...page,list:admitted};
 },options.maxPages??5);
 // A slow multi-page read cannot renew the freshness of an earlier page.
 requireTruth(oldest>=now()-15000&&latest<=now()+1000,'BYBIT_POSITION_RESPONSE_STALE');
 return {list,nextPageCursor:'',_bybit_response_time:oldest,pageCount};
}
