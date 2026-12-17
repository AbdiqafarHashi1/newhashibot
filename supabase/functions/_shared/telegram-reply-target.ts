export async function canonicalTelegramReply(db: any, identity: string, destination: string, chatId: string): Promise<{message_id: number; allow_sending_without_reply: false} | null> {
  if (!['free','vip','vip_crypto','vip_forex_gold'].includes(destination)) return null;
  const {data, error} = await db.rpc('canonical_telegram_reply_target', {p_identity: identity, p_destination: destination, p_chat_id: chatId});
  if (error || !data || typeof data.required !== 'boolean') throw Error('TELEGRAM_REPLY_PROOF_UNAVAILABLE');
  if (data.reply_message_id != null) {
    if (data.reply_chat_id !== chatId || !/^[1-9][0-9]{0,15}$/.test(String(data.reply_message_id)) || !Number.isSafeInteger(Number(data.reply_message_id)))
      throw Error('TELEGRAM_REPLY_PROOF_UNAVAILABLE');
    return {message_id: Number(data.reply_message_id), allow_sending_without_reply: false};
  }
  if (data.required) throw Error('ORIGINAL_MESSAGE_REQUIRED_REVIEW_QUEUE');
  return null;
}

export async function canonicalTelegramEditAllowed(db: any, identity: string, destination: string, chatId: string, messageId: string): Promise<void> {
  const {data, error} = await db.rpc('canonical_telegram_edit_allowed', {p_identity: identity, p_destination: destination, p_chat_id: chatId, p_message_id: messageId});
  if (error || data !== true) throw Error('ORIGINAL_MESSAGE_ROOM_PROOF_REQUIRED');
}
