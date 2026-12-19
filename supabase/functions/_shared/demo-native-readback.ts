import type {AiNativeRequest} from './ai-crypto-native-venue.ts';
import type {AiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';

/** Adapt only an approved Binance testnet lookup. The immediate execution
 * adapter carries the exchange code as a property, unlike the periodic
 * monitor. A missing protection lookup is expected before first placement. */
export function demoProtectionReads(request:AiNativeRequest,scope:AiDemoSignalMirrorScope|undefined,
 accountId:string,customerId:string,environment:string):AiNativeRequest{
 if(scope?.schema!=='ai-demo-signal-mirror/v1'||scope.mode!=='SAMPLE_ALL_PUBLISHED'||
   scope.provider!=='BINANCE'||environment!=='TESTNET'||scope.environment!==environment||
   scope.accountId!==accountId||scope.customerId!==customerId||scope.approvedBy!==customerId)return request;
 return async(method,path,params)=>{
  const read=method==='GET'&&path==='/fapi/v1/algoOrder'&&Boolean(params.algoId||params.clientAlgoId);
  if(!read)return request(method,path,params);
  for(let i=0;;i++){
   try{return await request(method,path,params);}
   catch(e){
    if(!(e instanceof Error)||e.name!=='BinanceApiError'||!('code' in e)||e.code!==-2013||
      !('path' in e)||e.path!==path||!('status' in e)||e.status!==400)throw e;
    // Only an identified, acknowledged order gets bounded visibility retries.
    // The venue's exact absence handling then leaves the journal intact.
    if(!params.algoId||i>=2)throw Error('BINANCE_ORDER_ABSENT -2013');
    await new Promise(resolve=>setTimeout(resolve,100*(i+1)));
   }
  }
 };
}
