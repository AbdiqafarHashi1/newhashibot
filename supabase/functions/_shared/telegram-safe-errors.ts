/** Telegram authenticates in the URL. Fetch exception text must not cross an API/log boundary. */
export function safeTelegramError(error: unknown, fallback = 'TELEGRAM_REQUEST_UNAVAILABLE'): string {
  const message = error instanceof Error ? error.message : '';
  if (!message || /https?:\/\/|(?:bot)?[0-9]{5,20}:[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{12,}/i.test(message)) return fallback;
  return message.slice(0, 240);
}
