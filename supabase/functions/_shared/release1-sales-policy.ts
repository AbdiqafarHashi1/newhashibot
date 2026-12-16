/**
 * The caller must load an active, configured server price and reject client-price
 * mismatches before calling this policy. amountMinor and termDays describe that
 * selected price; this function checks product shape and operating readiness.
 */
export function release1SaleDecision(input: {product:string;provider:string;currency:string;termDays?:number;amountMinor:number;salesEnabled:boolean;promotedStrategies:number;release2Enabled?:boolean;analysisServiceReady?:boolean}) {
 const positiveMinor=Number.isSafeInteger(input.amountMinor)&&input.amountMinor>0;
 const fixedTermPrice=input.provider==='MPESA'
  ?input.currency==='KES'&&positiveMinor&&input.amountMinor%100===0
  :input.provider==='PAYPAL'&&input.currency==='USD'&&positiveMinor;
 if(input.product==='FOUNDING_AUTO_EXECUTION'){
  if(!input.release2Enabled)return 'RELEASE2_NOT_AVAILABLE';
  if(['MPESA','PAYPAL'].includes(input.provider)&&(!fixedTermPrice||input.termDays!==30))return 'APPROVED_EXECUTION_PRICE_REQUIRED';
  return ['WHOP','MPESA','PAYPAL'].includes(input.provider)?null:'UNSUPPORTED_PROVIDER';
 }
 if(input.product!=='VIP_SIGNALS')return 'UNSUPPORTED_PRODUCT';
 if(!input.salesEnabled)return 'RELEASE1_SALES_PAUSED';
 if(!input.analysisServiceReady&&input.promotedStrategies<1)return 'STRATEGY_CERTIFICATION_REQUIRED';
 if(['MPESA','PAYPAL'].includes(input.provider)&&(!fixedTermPrice||![7,30].includes(input.termDays??0)))return 'OFFICIAL_VIP_PRICE_REQUIRED';
 if(input.provider==='WHOP'&&(input.currency!=='USD'||input.amountMinor!==2900))return 'OFFICIAL_VIP_PRICE_REQUIRED';
 return ['MPESA','WHOP','PAYPAL'].includes(input.provider)?null:'UNSUPPORTED_PROVIDER';
}
