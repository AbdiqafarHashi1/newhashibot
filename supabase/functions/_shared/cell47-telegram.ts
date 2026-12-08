import type {planCell47Entry} from './cell47-planner.ts';

export function cell47TelegramMessage(intentId:string,telegramUser:string,entry:NonNullable<ReturnType<typeof planCell47Entry>>,stage:string) {
  if(!/^[0-9]+$/.test(telegramUser)||!/^[-a-f0-9]{36}$/i.test(intentId))throw Error('CELL47_TELEGRAM_BINDING_REQUIRED');
  return {
    chat_id:telegramUser,
    text:[
      `Breakout 1-Step · ${stage.replace('_',' ')}`,
      `${entry.symbol} ${entry.side===1?'BUY':'SELL'} · ${entry.engine}`,
      `Reference ${entry.reference.toPrecision(7)} · Stop ${entry.stop.toPrecision(7)}`,
      `Size ${entry.quantity.toPrecision(7)} units · ${(entry.risk*100).toFixed(2)}% risk`,
      entry.runner?`Take 50% at ${entry.takeProfit.toPrecision(7)}, then move the stop to entry and trail at 2.2× H4 ATR.`:`Target ${entry.takeProfit.toPrecision(7)}`,
      'Confirm placement and close below. Keep at most one Breakout position open.',
    ].join('\n'),
    reply_markup:{inline_keyboard:[[{text:'Placed',callback_data:`c47:p:${intentId}`},{text:'Closed',callback_data:`c47:c:${intentId}`}]]},
  };
}

export async function cell47TelegramCallback(db:any,token:string,update:any,request:typeof fetch=fetch){
  const q=update?.callback_query;
  const match=typeof q?.data==='string'&&/^c47:([pc]):([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.exec(q.data);
  if(!q?.data?.startsWith?.('c47:'))return false;
  if(!match||!Number.isSafeInteger(q.from?.id)||q.message?.chat?.type!=='private'||q.message.chat.id!==q.from.id||typeof q.id!=='string')return true;
  const result=await db.rpc('confirm_cell47_manual_intent',{p_intent:match[2],p_user:String(q.from.id),p_action:match[1]==='p'?'placed':'closed'});
  if(result.error)throw Error('CELL47_TELEGRAM_CONFIRMATION_FAILED');
  if(token)await request(`https://api.telegram.org/bot${token}/answerCallbackQuery`,{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({callback_query_id:q.id,text:result.data?'Confirmed':'The account state could not be updated'}),signal:AbortSignal.timeout(5000),
  }).catch(()=>null);
  return true;
}
