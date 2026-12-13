/** Subscriber images are authorized only by the canonical verified-TP1 media
 * worker. Legacy editorial artifacts remain private MANUAL_EXPORT material. */
export function editorialChannelBlockReason(platform: unknown, contentType: unknown, artifactId?: unknown): string | null {
  if (platform !== 'TELEGRAM' && platform !== 'MANUAL_EXPORT') return 'EDITORIAL_DESTINATION_UNAVAILABLE';
  if (platform === 'TELEGRAM' && (contentType !== 'TEXT' || artifactId !== undefined && artifactId !== null)) return 'TELEGRAM_EDITORIAL_TEXT_ONLY';
  return null;
}

export function assertEditorialGenerationAllowed(platform: unknown, contentType: unknown): void {
  const reason = editorialChannelBlockReason(platform, contentType);
  if (reason) throw Error(reason);
}
