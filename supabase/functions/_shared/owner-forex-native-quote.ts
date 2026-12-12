import {assertOwnerForexQuoteGeometry} from './owner-forex-phase3-trial.ts';

/** The research feed confirms the setup; the execution terminal supplies the
 * actual bid/ask and account-currency contract used for the order. */
export function assertOwnerForexExecutionQuote(x:any,now=Date.now()){
 const a=x.account,s=x.signal,c=x.capabilities,p=x.owner_trial_profile??a?.policy_overrides?.owner_forex_phase3_trial;
 const frozen=p?.strategies?.find((v:any)=>v.id===s?.strategy_id),observed=Date.parse(x.observed_at),quoted=Date.parse(c?.quote_observed_at);
 if(!frozen||s?.source!=='owner_trial'||!a||c?.provider!==a.provider||x.contract?.provider!==a.provider||
  x.contract?.symbol!==s.symbol||c.provider_symbol!==x.contract?.broker_symbol||
  x.context?.account_id!==a.id||x.context?.user_id!==a.customer_id||x.context?.updated_at!==x.observed_at||
  !Number.isFinite(observed)||observed>now||now-observed>30000||!Number.isFinite(quoted)||quoted>now||now-quoted>30000)throw Error('OWNER_FOREX_CURRENT_EXECUTION_QUOTE_REQUIRED');
 assertOwnerForexQuoteGeometry(s,{bid:c.current_bid,ask:c.current_ask,price:s.direction==='buy'?c.current_ask:c.current_bid},frozen.minRiskReward);
}
