import {nativeMarket} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
const now=1800000000000;
export const instrument=(symbol:string)=>({symbol,contractType:'LinearPerpetual',status:'Trading',quoteCoin:'USDT',settleCoin:'USDT',isPreListing:false,
 symbolType:symbol==='XAUUSDT'?'commodity':nativeMarket(symbol)==='forex'?'forex':'',unifiedMarginTrade:true,priceFilter:{tickSize:'0.01'},
 leverageFilter:{maxLeverage:'20'},lotSizeFilter:{minOrderQty:'0.01',qtyStep:'0.01',maxMktOrderQty:'100',minNotionalValue:'5'},fundingInterval:480});
export const ticker=(symbol:string,at=now)=>({symbol,bid1Price:'100',ask1Price:'100.01',bid1Size:'20',ask1Size:'10',markPrice:'100',nextFundingTime:String(at+3600000),fundingRate:'0.0001',turnover24h:'10000000',openInterest:'1000'});
