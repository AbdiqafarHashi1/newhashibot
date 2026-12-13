/** Retired routes cannot spend outside the authenticated, shared allowance ledger. */
export function retiredAiRoute(_req: unknown, res: {status(code: number): {json(body: unknown): unknown}}) {
  return res.status(410).json({
    error: 'USE_CANONICAL_BOUNDED_AI_PIPELINE',
    message: 'Use the authenticated Supabase editorial and intelligence workflows.',
  });
}
