export type AiOpportunityDiagnosticKind = 'ENTRY_HOLD' | 'MARKET_DATA' | 'SESSION' | 'OTHER';
const entryDetails:Record<string,string>={
 AI_BYBIT_FRESH_BOOK_REQUIRED:'A fresh executable quote was unavailable.',
 AI_BYBIT_SPREAD_LIMIT:'The spread exceeded the plan’s limit.',
 AI_BYBIT_ENTRY_DEPTH_LIMIT:'Order-book size was below the trade minimum.',
 AI_BYBIT_FUNDING_COST_LIMIT:'Funding during the holding window exceeded the plan’s limit.',
 AI_BYBIT_ENTRY_BRACKET_INVALID:'Price moved beyond the valid entry and protection levels.',
 AI_BYBIT_ENTRY_CHASE_LIMIT:'Price moved beyond the planned entry range.',
 AI_BYBIT_NET_REWARD_COST_LIMIT:'Remaining reward was too small after trading costs.',
 AI_BYBIT_MARK_PRICE_DIVERGENCE:'The executable price was too far from the mark price.',
 AI_BYBIT_CONFIRMATION_RETRACE:'Price retraced through the confirmation level.',
 AI_SWING_WEEKEND_RISK:'The holding window crossed the Forex/Gold weekend pause.',
 AI_FOREX_WEEKEND_CLOSED:'Forex and Gold new entries are paused for the weekend.',
};
/** Classify the recorded cause, not the legacy DATA_GAP event envelope. */
export function aiOpportunityDiagnostic(reason:string|null|undefined):{kind:AiOpportunityDiagnosticKind;title:string;detail:string}{
 if(reason==='AI_BYBIT_ENTRY_HELD'||reason?.startsWith('AI_BYBIT_ENTRY_HELD:'))return {
  kind:'ENTRY_HOLD',title:'Entry held',detail:entryDetails[reason.split(':')[1]]??'An entry check did not pass the plan’s limits.'};
 if(reason==='AI_FOREX_WEEKEND_CLOSED')return {kind:'SESSION',title:'Weekend pause',detail:entryDetails[reason]};
 if(reason==='AI_OPPORTUNITY_SOURCE_UNAVAILABLE')return {kind:'MARKET_DATA',title:'Source data unavailable',detail:'Fresh source data was unavailable at this check.'};
 if(reason==='AI_OPPORTUNITY_DATA_GAP')return {kind:'MARKET_DATA',title:'Missing source candles',detail:'A required completed candle was missing from the source history.'};
 if(reason==='AI_OPPORTUNITY_BARS_INVALID')return {kind:'MARKET_DATA',title:'Invalid source candles',detail:'Received candles failed timestamp or price validation.'};
 return {kind:'OTHER',title:'Source diagnostic',detail:reason||'No current hold reported.'};
}
export interface AiOpportunityDiagnosticRecord {
 id:string;opportunity_id:string;symbol:string;reason:string;occurred_at:string;
 current_status:string;current_hold_reason:string|null;
}
export function aiOpportunityDiagnosticState(row:AiOpportunityDiagnosticRecord):{current:boolean;label:string}{
 const open=['WATCH','ARMED','ACTIVE'].includes(row.current_status);
 if(open&&row.current_hold_reason===row.reason)return {current:true,label:'Current hold'};
 if(open&&!row.current_hold_reason)return {current:false,label:'Recovered'};
 return {current:false,label:open?'Past diagnostic · another hold is current':`Past diagnostic · ${row.current_status.toLowerCase()}`};
}
