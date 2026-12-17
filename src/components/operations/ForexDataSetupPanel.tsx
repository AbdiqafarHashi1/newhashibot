import {useCallback, useEffect, useState} from 'react';
import {phaseOAction} from '../../lib/phaseOAgents';

type Connection = {source: string; revision: number; provider: string; environment: string | null; feed_id: string;
  configured: boolean; state: string; verified_at: string | null; last_error: string | null;
  available_symbols: string[]; missing_symbols: string[]; token_present: boolean; account_present: boolean};
type Overview = {connection: Connection; owner_feeds: string[]; owner_feeds_unavailable: boolean};
const field = 'mt-2 block w-full rounded-lg border border-zinc-700 bg-zinc-950 p-3 text-sm';
const button = 'rounded-lg border border-zinc-700 px-4 py-2.5 text-sm disabled:opacity-40';
const messages: Record<string, string> = {
  SIGNAL_FOREX_CHANGED_RELOAD_REQUIRED: 'Someone changed this connection. Refresh its saved status before trying again.',
  SIGNAL_FOREX_FIELDS_INVALID: 'Check the token, numeric account ID, environment and feed selection. Blank credential fields retain saved values.',
  SIGNAL_FOREX_CREDENTIALS_REQUIRED: 'Enter the OANDA token and account ID, or select an existing owner MT5 analysis feed.',
  OANDA_SIGNAL_CREDENTIALS_REQUIRED: 'Enter the OANDA token and account ID, then save and verify.',
  SIGNAL_FOREX_FEED_ID_REQUIRED: 'Choose a feed and save it before checking access.',
  SIGNAL_FOREX_KEY_REJECTED: 'OANDA rejected access. Check that the token matches the selected practice or live environment.',
  SIGNAL_FOREX_ACCOUNT_NOT_AUTHORIZED: 'This token cannot access the supplied account ID. Use an account listed under the same OANDA login and environment.',
  SIGNAL_FOREX_INSTRUMENTS_UNAVAILABLE: 'This account does not provide all six required instruments. Check the missing symbols below; availability varies by OANDA division.',
  SIGNAL_FOREX_CHECK_FAILED: 'The provider check did not finish successfully. Refresh and retry; no trading action was made.',
  SIGNAL_FOREX_MT5_FEED_UNAVAILABLE: 'Select an enabled, independent owner MT5 analysis feed. A customer execution account cannot be used here.',
  SIGNAL_FOREX_SETTINGS_UNAVAILABLE: 'Secure Forex settings are unavailable. Check the matching server deployment before saving.',
  SIGNAL_FOREX_PAUSE_SCANNING_FIRST: 'Pause Forex discovery before replacing its data connection.',
  SIGNAL_FOREX_SCANNER_RUN_IN_PROGRESS: 'A scanner pass is still in progress. Wait for it to finish, then save again.',
  SIGNAL_FOREX_SOURCE_RUN_IN_PROGRESS: 'A Forex analysis request is still in progress. Wait for its result before changing the feed.',
  SIGNAL_FOREX_OPEN_SIGNALS_MUST_FINISH: 'Open Forex plans must reach their outcomes before changing the feed. Their original price source must stay consistent.',
  SIGNAL_FOREX_STATE_INSPECTION_REQUIRED: 'An existing signal state needs review before its source can change.',
  CONFIRMED_HASHIBOT_ADMIN_REQUIRED: 'Sign in with the confirmed HashiBot administrator account.',
};
const errorMessage = (error: unknown) => messages[error instanceof Error ? error.message : ''] ?? 'The change was not confirmed. Refresh the saved connection before trying again.';

export default function ForexDataSetupPanel() {
  const [data, setData] = useState<Overview | null>(null), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const [provider, setProvider] = useState('oanda'), [environment, setEnvironment] = useState('practice');
  const [ownerFeed, setOwnerFeed] = useState(''), [token, setToken] = useState(''), [account, setAccount] = useState('');
  const setSaved=useCallback((result: Overview) => {
    if (!result?.connection || !Number.isSafeInteger(result.connection.revision) || !Array.isArray(result.owner_feeds)) throw Error('SIGNAL_FOREX_SETTINGS_UNAVAILABLE');
    setData(result); setProvider(result.connection.source === 'UNCONFIGURED' ? 'oanda' : result.connection.provider);
    setEnvironment(result.connection.environment ?? 'practice');
    setOwnerFeed(result.connection.provider === 'mt5' ? result.connection.feed_id : result.owner_feeds[0] ?? '');
    setToken(''); setAccount('');
  }, []);
  const load=useCallback(async() => {
    setBusy(true); setNotice('');
    try {setSaved(await phaseOAction('SIGNAL_FOREX_OVERVIEW'));}
    catch (error) {setData(null); setNotice(errorMessage(error));}
    finally {setBusy(false);}
  }, [setSaved]);
  useEffect(() => {void load();}, [load]);
  const saved = data?.connection;
  const dirty = !!token.trim() || !!account.trim() || provider !== saved?.provider
    || provider === 'oanda' && environment !== saved?.environment || provider === 'mt5' && ownerFeed !== saved?.feed_id;
  async function act(action: 'SAVE_SIGNAL_FOREX_CONNECTION' | 'VERIFY_SIGNAL_FOREX_CONNECTION') {
    if (!data) return;
    setBusy(true); setNotice('');
    try {
      const result = await phaseOAction(action, {expected_revision: data.connection.revision,
        ...(action === 'SAVE_SIGNAL_FOREX_CONNECTION' ? {values: provider === 'oanda'
          ? {SIGNAL_FOREX_PROVIDER: 'oanda', OANDA_SIGNAL_ENVIRONMENT: environment,
            OANDA_SIGNAL_FEED_ID: saved?.provider === 'oanda' && saved.feed_id ? saved.feed_id : 'hashibot-owner-oanda',
            OANDA_SIGNAL_TOKEN: token, OANDA_SIGNAL_ACCOUNT_ID: account}
          : {SIGNAL_FOREX_PROVIDER: 'mt5', MT5_MARKET_DATA_FEED_ID: ownerFeed}} : {})});
      setSaved({...data, connection: result.connection});
      setNotice(action === 'SAVE_SIGNAL_FOREX_CONNECTION'
        ? 'Connection saved securely. Verify access next. Forex discovery and trading were not started.'
        : result.state === 'VERIFIED'
          ? provider === 'oanda' ? 'OANDA access and Gold plus the five required currency pairs are verified. Fresh market data, room permissions and starting Forex remain separate checks.'
            : 'The independent owner MT5 feed is registered and enabled. Fresh candles and quotes are checked when analysis runs.'
          : messages[result.connection?.last_error] ?? 'The access check did not pass. Review the saved connection and try again.');
    } catch (error) {setNotice(errorMessage(error));}
    finally {setBusy(false);}
  }
  return <details id="signal-forex-data-setup" className="space-y-4 rounded-xl border border-zinc-800 p-5">
    <summary className="cursor-pointer text-lg font-semibold">Forex &amp; Gold data connection</summary>
    <p className="text-sm leading-6 text-zinc-400">Add your OANDA v20 token and account ID here. This connection supplies analysis prices; it does not submit trades. Practice accounts are supported when the required instruments are available. Crypto setup can continue independently.</p>
    {notice && <p role="status" className="rounded-lg border border-amber-500/30 p-3 text-sm leading-6 text-amber-100">{notice}</p>}
    {saved && <div className="rounded-lg bg-zinc-900 p-4 text-sm leading-6">
      <p>{saved.state === 'VERIFIED' ? 'Access verified' : saved.configured ? 'Saved access needs verification' : 'Connection incomplete'} · {saved.source === 'VAULT' ? 'Saved securely' : saved.source === 'EDGE_ENVIRONMENT' ? 'Existing server connection' : 'No connection saved'}</p>
      {saved.verified_at && <p className="text-xs text-zinc-400">Checked {new Date(saved.verified_at).toLocaleString('en-GB', {timeZone: 'Africa/Nairobi'})} EAT</p>}
      {!!saved.missing_symbols.length && <p className="mt-2 text-amber-200">Missing instruments: {saved.missing_symbols.join(', ')}</p>}
      {saved.last_error && messages[saved.last_error] && <p className="mt-2 text-amber-200">{messages[saved.last_error]}</p>}
    </div>}
    <div className="grid gap-4 md:grid-cols-2">
      <label className="text-sm">Analysis price provider<select className={field} value={provider} disabled={busy || !data} onChange={event => setProvider(event.target.value)}><option value="oanda">OANDA v20</option><option value="mt5">Existing owner MT5 feed</option></select></label>
      {provider === 'oanda' ? <label className="text-sm">OANDA environment<select className={field} value={environment} disabled={busy || !data} onChange={event => setEnvironment(event.target.value)}><option value="practice">Practice / demo</option><option value="live">Live account data</option></select></label>
        : <label className="text-sm">Independent owner feed<select className={field} value={ownerFeed} disabled={busy || !data} onChange={event => setOwnerFeed(event.target.value)}><option value="">Select a registered feed</option>{data?.owner_feeds.map(id => <option key={id} value={id}>{id}</option>)}</select></label>}
    </div>
    {provider === 'oanda' && <>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="text-sm">OANDA personal access token<input type="password" autoComplete="new-password" spellCheck={false} className={field} disabled={busy || !data} value={token} onChange={event => setToken(event.target.value)} placeholder={saved?.token_present ? 'Stored securely. Blank keeps it.' : 'Enter the token securely'}/></label>
        <label className="text-sm">OANDA account ID<input type="password" autoComplete="new-password" spellCheck={false} className={field} disabled={busy || !data} value={account} onChange={event => setAccount(event.target.value)} placeholder={saved?.account_present ? 'Stored securely. Blank keeps it.' : 'For example, 101-001-1234567-001'}/></label>
      </div>
      <p className="text-xs leading-6 text-zinc-400">Create a personal access token in your OANDA account under Manage API Access. Required instruments: XAU/USD, EUR/USD, GBP/USD, USD/JPY, AUD/USD and USD/CAD. The verification reads account authorization and instrument availability only.</p>
      <a href="https://developer.oanda.com/rest-live-v20/authentication/" target="_blank" rel="noreferrer" className="inline-block text-sm text-blue-300 underline">OANDA token instructions</a>
    </>}
    {provider === 'mt5' && <p className="text-sm text-zinc-400">{data?.owner_feeds_unavailable ? 'The registered feed list is unavailable.' : data?.owner_feeds.length ? 'Only independent owner analysis feeds are listed.' : 'No independent owner feed is registered. Use OANDA, or finish registering an owner analysis feed.'}</p>}
    <div className="flex flex-wrap gap-3">
      <button className={button} disabled={busy || !saved || provider === 'mt5' && !ownerFeed || !dirty && saved.source === 'VAULT'} onClick={() => void act('SAVE_SIGNAL_FOREX_CONNECTION')}>Save Forex connection securely</button>
      <button className={button} disabled={busy || !saved?.configured || dirty} onClick={() => void act('VERIFY_SIGNAL_FOREX_CONNECTION')}>Verify feed access</button>
      <button className={button} disabled={busy} onClick={() => void load()}>Refresh Forex status</button>
    </div>
    <p className="text-xs leading-6 text-zinc-500">Saved credentials are never displayed again. Pause Forex discovery before making changes. An expired OANDA token can be replaced while plans remain open if the account, environment and feed stay identical; verify the new token before tracking resumes. Changing the price source requires no open Forex plans. Saving does not start scanning or change payment or execution settings.</p>
  </details>;
}
