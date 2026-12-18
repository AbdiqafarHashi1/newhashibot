import type { MediaSnapshot } from '../../supabase/functions/_shared/subscriber-media-card.ts';
import type { MediaJob } from '../../supabase/functions/_shared/subscriber-media-runtime.ts';

export function mediaSnapshot(at = Date.parse('2026-12-13T09:00:00.000Z')): MediaSnapshot {
  const setup=`vip-v1:CR-1:BTCUSDT:LONG:${at-3600_000}`;
  return{
    parent:{id:'11111111-1111-4111-8111-111111111111',event_key:setup+':CONFIRMED',event_type:'VIP_CONDITIONAL',event_version:1,occurred_at:new Date(at-3600_000).toISOString(),payload:{channel:'vip_crypto',setup_id:setup,lifecycle:{signal_status:'CONFIRMED',parent_conditional_id:setup,channel:'vip_crypto',symbol:'BTCUSDT',strategy_id:'CR-1',strategy_version:'legacy',direction:'LONG',entry_price:100,sl:90,tp1:110,tp2:120,price_basis:'Binance spot reference',setup_frame:'15m'}}},
    event:{id:'22222222-2222-4222-8222-222222222222',event_key:setup+':PRIMARY_RESULT',event_type:'VIP_CRYPTO_REFERENCE_OUTCOME',event_version:1,occurred_at:new Date(at).toISOString(),payload:{channel:'vip_crypto',setup_id:setup,symbol:'BTCUSDT',strategy_id:'CR-1',direction:'LONG',outcome:'TP1',level:110,price_basis:'Binance spot reference',observed_bar:{at,open:108,high:111,low:106,close:110},net_r:3.7,customer_profit:'NEVER SHARE 999999'}},
  };
}
export function freeMediaSnapshot(at = Date.parse('2026-12-13T09:00:00.000Z')): MediaSnapshot {
  const s=mediaSnapshot(at),prefix=s.parent.event_key.replace(':CONFIRMED',''),reference=s.parent.id.slice(0,12);
  return{
    qualification:s,
    parent:{...s.parent,event_key:prefix+':FREE_PREVIEW',event_type:'VIP_FREE_SAMPLE',payload:{kind:'PREVIEW',symbol:'BTCUSDT',reference,direction:'LONG'}},
    event:{...s.event,event_key:prefix+':FREE_RESULT',event_type:'VIP_FREE_SAMPLE',payload:{kind:'RESULT',symbol:'BTCUSDT',reference,outcome:'TP1'}},
  };
}
export function mediaJob(source=mediaSnapshot()):MediaJob {
  return{id:'33333333-3333-4333-8333-333333333333',lease_token:'44444444-4444-4444-8444-444444444444',destination:source.event.event_type==='VIP_FREE_SAMPLE'?'free':'vip_crypto',telegram_chat_id:'-1001234567890',parent_message_id:'700',text_message_id:'701',source_snapshot:source};
}
export function adminStopSnapshot(source:MediaSnapshot):MediaSnapshot {
  const snapshot=structuredClone(source),market=(snapshot.ai_origin as any)?.plan?.market;
  snapshot.admin_stop_delivery={schema:'admin-stop-delivery/v1',publication_work_id:'55555555-5555-4555-8555-555555555555',text_delivery_id:'66666666-6666-4666-8666-666666666666',chat_id:'-1009876543210',message_id:'701'};
  snapshot.source_signal_receipt={destination:market?market==='crypto'?'vip_crypto':'vip_forex_gold':snapshot.event.payload.channel as 'vip_crypto'|'vip_forex_gold',chat_id:'-1001234567890',message_id:'700'};
  return snapshot;
}
export function adminStopJob(source:MediaSnapshot):MediaJob {
  const snapshot=adminStopSnapshot(source),proof=snapshot.admin_stop_delivery!;
  return{...mediaJob(snapshot),destination:'admin',telegram_chat_id:proof.chat_id,publication_work_id:proof.publication_work_id,
    parent_delivery_id:proof.text_delivery_id,text_delivery_id:proof.text_delivery_id,parent_message_id:proof.message_id,text_message_id:proof.message_id};
}
