/** An unscoped operator request has no authority to select a live signer. */
export function cryptoSandboxOrigin(provider:'BINANCE'|'BYBIT', environment:string, override?:string) {
  const origin=provider==='BINANCE' && environment==='testnet' ? 'https://demo-fapi.binance.com'
    : provider==='BYBIT' && environment==='demo' ? 'https://api-demo.bybit.com'
    : provider==='BYBIT' && environment==='testnet' ? 'https://api-testnet.bybit.com' : null;
  if(!origin || (override && override.replace(/\/$/,'')!==origin)) throw Error('EXACT_CRYPTO_SANDBOX_ORIGIN_REQUIRED');
  return origin;
}
