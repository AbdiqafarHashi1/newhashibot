/** Unauthenticated reads only. The venue owns its queue, weight and cooldown.
 * Failed reads never consume a trading credential or change source identity. */
export type Venue='BYBIT'|'BINANCE';
export type MarketReceipt={calls:Record<string,number>;weight:number;blockedUntil:number;failures:number;reason:string|null;lastGood:number};
const delay=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
export class PublicMarketQueue{
 readonly receipt:MarketReceipt;
 private tokens=16;
 private updated:number;
 private active=0;
 private waiting:(()=>void)[]=[];
 private probe:Promise<void>|null=null;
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
  const root=this.venue==='BYBIT'?'https://api.bybit.com/v5/market/':'https://fapi.binance.com/fapi/v1/';
  if(this.active>=4)await new Promise<void>(resolve=>this.waiting.push(resolve));else this.active++;
  let releaseProbe:(()=>void)|undefined;
  try{
   // A half-open provider gets one read at a time. Other frames wait for
   // its result and recheck the cooldown before touching the network.
   while(this.probe)await this.probe;
   if(this.receipt.failures>=3)this.probe=new Promise<void>(resolve=>{releaseProbe=resolve;});
   for(let attempt=0;attempt<3;attempt++){
    await this.token(weight);
    const r=this.receipt;r.calls[path]=(r.calls[path]??0)+1;r.weight+=weight;
    let reason='MARKET_TIMEOUT';
    try{
     const res=await this.fetcher(root+path+'?'+params,{method:'GET',redirect:'error',signal:AbortSignal.timeout(6000)});
     const body=res.ok?await res.json():null;
     if([403,418,429].includes(res.status)||body?.retCode===10006){
      const after=res.headers.get('Retry-After')??'';
      const until=/^\d+$/.test(after)?this.clock()+Number(after)*1000:Date.parse(after);
      const denied=[403,418].includes(res.status);
      this.failed(denied?'MARKET_ACCESS_DENIED':'MARKET_RATE_LIMIT',Math.max(this.clock()+(denied?600000:60000),Number.isFinite(until)?until:0));
      throw Error('MARKET_PUBLIC_RESPONSE_UNAVAILABLE');
     }
     if(res.ok)return body;
     reason='MARKET_HTTP_'+res.status;
     if(res.status<500)throw Error('MARKET_REQUEST_INVALID');
    }catch(e){
     if(e instanceof Error&&['MARKET_PUBLIC_RESPONSE_UNAVAILABLE','MARKET_REQUEST_INVALID'].includes(e.message))throw e;
    }
    this.failed(reason);
    if(this.receipt.blockedUntil>this.clock())break;
    if(attempt<2)await this.wait(200*2**attempt+Math.floor(Math.random()*100));
   }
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
  if(age===0){validate(entry.rows);return entry.rows;}
  if(age<0)throw Error('MARKET_WINDOW_CLOCK_SKEW');
  const id=key+':'+open;
  const existing=this.pending.get(id);if(existing)return existing;
  const load=(async()=>{
   const limit=age<60?age+1:61;
   const fresh=await get(limit);
   if(!Array.isArray(fresh)||fresh.length<limit||Number(fresh[0]?.[0])!==open)throw Error('MARKET_CANDLE_DELAY_OR_GAP');
   const rows=fresh.slice(0,limit).concat(limit===61?[]:entry.rows.slice(1,62-limit));
   validate(rows);
   if(Object.keys(this.windows).length>=200&&!this.windows[key])delete this.windows[Object.keys(this.windows)[0]];
   this.windows[key]=this.changed[key]={open,rows};
   return rows;
  })();
  this.pending.set(id,load);
  try{return await load;}finally{this.pending.delete(id);}
 }
}
