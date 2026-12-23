/** Unauthenticated reads only. The venue owns its queue, weight and cooldown.
 * Failed reads never consume a trading credential or change source identity. */
export type Venue='BYBIT'|'BINANCE';
export type MarketReceipt={calls:Record<string,number>;weight:number;blockedUntil:number;failures:number;reason:string|null;lastGood:number};
const delay=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
// Both hosts are official Bybit mainnet endpoints. This is transport failover,
// not a different venue, instrument, price basis, or credential destination.
// https://bybit-exchange.github.io/docs/v5/guide#authentication
const BYBIT_PUBLIC_ROOTS=['https://api.bybit.com/v5/market/','https://api.bytick.com/v5/market/'] as const;
export class PublicMarketQueue{
 readonly receipt:MarketReceipt;
 private tokens=16;
 private updated:number;
 private active=0;
 private waiting:(()=>void)[]=[];
 private probe:Promise<void>|null=null;
 private bybitBackup=false;
 private backupSucceeded=false;
 private candlePauseUntil=0;
 private nextCandleRead=0;
 private candleSpacing=0;
 /** On busy rollovers spread public discovery reads over the scan.
  * Quotes, order submission and protection never enter this cadence. */
 paceDiscoveryCandles(){if(this.venue==='BYBIT')this.candleSpacing=180;}
 constructor(readonly venue:Venue,readonly fetcher:typeof fetch,readonly clock:()=>number,prior?:Partial<MarketReceipt>,private wait=delay){
  this.updated=clock();
  this.receipt={blockedUntil:prior?.blockedUntil??0,failures:prior?.failures??0,reason:prior?.reason??null,lastGood:prior?.lastGood??0,calls:{},weight:0};
 }
 failed(reason:string,until=0){
  const r=this.receipt;
  r.reason=reason;r.failures++;
  r.blockedUntil=Math.max(r.blockedUntil,until,r.failures>=3?this.clock()+60000:0);
 }
 healthy(close:number){
  const r=this.receipt;r.lastGood=Math.max(r.lastGood,close);
  if(this.clock()>=r.blockedUntil){r.failures=0;r.reason=null;r.blockedUntil=0;}
 }
 /** Call only after the consumer validates native evidence. */
 healthyStatus(){return this.backupSucceeded?'FALLBACK_HEALTHY':'PRIMARY_HEALTHY';}
 private async token(weight:number){
  for(;;){
   const now=this.clock();
   if(now<this.receipt.blockedUntil)throw Error('MARKET_CIRCUIT_OPEN');
   this.tokens=Math.min(16,this.tokens+Math.max(0,now-this.updated)*0.016);this.updated=now;
   if(this.tokens>=weight){this.tokens-=weight;return;}
   await this.wait(Math.ceil((weight-this.tokens)/0.016));
   if(this.clock()<=now)throw Error('MARKET_CLOCK_STALLED');
  }
 }
 async read(path:string,params:URLSearchParams,weight=1){
  if(this.active>=4)await new Promise<void>(resolve=>this.waiting.push(resolve));else this.active++;
  let releaseProbe:(()=>void)|undefined;
  try{
   // A half-open provider gets one read at a time. Other frames wait for
   // its result and recheck the cooldown before touching the network.
   while(this.probe)await this.probe;
   if(this.receipt.failures>=3)this.probe=new Promise<void>(resolve=>{releaseProbe=resolve;});
   let transientFailures=0,lastFailure='MARKET_TIMEOUT';
   for(let attempt=0;attempt<3;attempt++){
    if(this.candleSpacing&&path==='kline'){
     const now=this.clock();
     if(now<this.receipt.blockedUntil)throw Error('MARKET_CIRCUIT_OPEN');
     const slot=Math.max(now,this.nextCandleRead);
     this.nextCandleRead=slot+this.candleSpacing;
     if(slot>now)await this.wait(slot-now);
     // Reassign already queued reads to distinct slots after a budget warning.
     // Otherwise several waiting requests would restart at the same instant.
     while(this.clock()<this.candlePauseUntil){
      const resume=Math.max(this.nextCandleRead,this.candlePauseUntil);
      this.nextCandleRead=resume+this.candleSpacing;
      const before=this.clock();
      if(resume>before){
       await this.wait(resume-before);
       if(this.clock()<=before)throw Error('MARKET_CLOCK_STALLED');
      }
     }
    }
    await this.token(weight);
    const backup=this.venue==='BYBIT'&&this.bybitBackup;
    const root=this.venue==='BYBIT'?BYBIT_PUBLIC_ROOTS[backup?1:0]:'https://fapi.binance.com/fapi/v1/';
    const endpoint=backup?'api.bytick.com/'+path:path;
    const r=this.receipt;r.calls[endpoint]=(r.calls[endpoint]??0)+1;r.weight+=weight;
    let reason='MARKET_TIMEOUT';
    try{
     const res=await this.fetcher(root+path+'?'+params,{method:'GET',redirect:'error',signal:AbortSignal.timeout(6000)});
     let body:any=null;
     if(res.ok){
      try{body=await res.json();}catch{
       this.failed('MARKET_RESPONSE_INVALID');throw Error('MARKET_REQUEST_INVALID');
      }
     }
     if([403,418,429,451].includes(res.status)||body?.retCode===10006){
      const after=res.headers.get('Retry-After')??'';
      const until=/^\d+$/.test(after)?this.clock()+Number(after)*1000:Date.parse(after);
      const reset=Number(res.headers.get('X-Bapi-Limit-Reset-Timestamp'));
      const denied=[403,418,451].includes(res.status);
      this.failed(denied?'MARKET_ACCESS_DENIED':'MARKET_RATE_LIMIT',Math.max(this.clock()+(denied?600000:60000),Number.isSafeInteger(until)?until:0,Number.isSafeInteger(reset)?reset:0));
      throw Error('MARKET_PUBLIC_RESPONSE_UNAVAILABLE');
     }
     if(res.ok&&this.candleSpacing&&path==='kline'&&body?.retCode===0){
      const remaining=res.headers.get('X-Bapi-Limit-Status'),limit=res.headers.get('X-Bapi-Limit');
      // Absent headers must not be interpreted as zero. This is additional
      // discovery pacing, never permission to ignore a venue cooldown.
      if(remaining!==null&&limit!==null&&/^\d+$/.test(remaining)&&/^[1-9]\d*$/.test(limit)&&
        Number(remaining)<=Number(limit)*.2){
       this.candleSpacing=Math.max(400,this.candleSpacing);
       this.candlePauseUntil=Math.max(this.candlePauseUntil,this.clock()+1000);
       this.nextCandleRead=Math.max(this.nextCandleRead,this.candlePauseUntil+this.candleSpacing);
      }
     }
     if(res.ok){if(backup&&body?.retCode===0)this.backupSucceeded=true;return body;}
     reason='MARKET_HTTP_'+res.status;
     if(res.status<500)throw Error('MARKET_REQUEST_INVALID');
    }catch(e){
     if(e instanceof Error&&['MARKET_PUBLIC_RESPONSE_UNAVAILABLE','MARKET_REQUEST_INVALID'].includes(e.message))throw e;
    }
    // Count exhausted logical reads against the circuit. Three concurrent
    // primary failures must not close it before any official backup can answer.
    // Every network attempt still uses the same venue token/concurrency budget.
    if(this.venue==='BYBIT'){transientFailures++;lastFailure=reason;this.bybitBackup=true;}
    else this.failed(reason);
    if(this.receipt.blockedUntil>this.clock())break;
    if(attempt<2)await this.wait(200*2**attempt+Math.floor(Math.random()*100));
   }
   if(this.receipt.blockedUntil<=this.clock())for(let i=0;i<transientFailures;i++)this.failed(lastFailure);
   throw Error('MARKET_PUBLIC_RESPONSE_UNAVAILABLE');
  }finally{
   if(releaseProbe){this.probe=null;releaseProbe();}
   const next=this.waiting.shift();if(next)next();else this.active--;
  }
 }
}

type Window={open:number;rows:string[][]};
export type Windows=Record<string,Window>;
/** Never trust the previous open bar as a completed bar. Fetch it again at
 * rollover, then append the immutable suffix. Every assembled row is revalidated. */
export class CandleWindows{
 private pending=new Map<string,Promise<string[][]>>();
 readonly changed:Windows={};
 constructor(private windows:Windows={}){}
 async read(key:string,width:number,now:number,get:(limit:number)=>Promise<string[][]>,validate:(rows:string[][])=>void){
  const open=Math.floor(now/width)*width,entry=this.windows[key],age=entry?(open-entry.open)/width:Infinity;
  let rebuild=false;
  if(age===0){try{validate(entry.rows);return entry.rows;}catch{rebuild=true;}}
  if(age<0)throw Error('MARKET_WINDOW_CLOCK_SKEW');
  const id=key+':'+open;
  const existing=this.pending.get(id);if(existing)return existing;
  const load=(async()=>{
   const limit=!rebuild&&age<60?age+1:61;
   const freshRows=async(count:number)=>{
    const fresh=await get(count);
    if(!Array.isArray(fresh)||fresh.length<count||Number(fresh[0]?.[0])!==open)throw Error('MARKET_CANDLE_DELAY_OR_GAP');
    return fresh.slice(0,count);
   };
   let rows=(await freshRows(limit)).concat(limit===61?[]:entry.rows.slice(1,62-limit));
   try{validate(rows);}catch(error){
    if(limit===61)throw error;
    // A corrupt cached suffix may be repaired once using a complete native
    // window. Never return stale rows when fresh candles are delayed or absent.
    rows=await freshRows(61);validate(rows);
   }
   if(Object.keys(this.windows).length>=200&&!this.windows[key])delete this.windows[Object.keys(this.windows)[0]];
   this.windows[key]=this.changed[key]={open,rows};
   return rows;
  })();
  this.pending.set(id,load);
  try{return await load;}finally{this.pending.delete(id);}
 }
}
