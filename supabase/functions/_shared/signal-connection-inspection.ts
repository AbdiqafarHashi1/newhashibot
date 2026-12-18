import {loadSignalRuntimeSettings} from './signal-runtime-settings.ts';
import {loadSignalConnections, resolveSignalEnvironment, signalConnectionStatus, type SignalEnv, type SignalService} from './signal-service-settings.ts';
import {inspectSignalConnection} from './signal-setup-admin.ts';
import {loadSignalForexConnection,signalForexStatus} from './signal-forex-settings.ts';

/** Called only after the endpoint's existing internal/admin authorization.
 * Handles its own failures so a diagnostic can never enter generation/error-delivery paths. */
export async function signalConnectionInspection(db: any, body: Record<string, unknown>, fallback: SignalEnv, fetcher: typeof fetch = fetch) {
  if (body.action !== 'connection_status') return null;
  try {
    const connections = await loadSignalConnections(db);
    const runtime = await loadSignalRuntimeSettings(db, fallback);
    // Presence inspection only: no pricing request, credential return, save or
    // automatic verification. Feed/account identifiers stay server-side too.
    const forex = await loadSignalForexConnection(db).then(saved => {
      const status = signalForexStatus(saved, fallback);
      return {source:status.source,state:status.state,revision:status.revision,
        provider:['mt5','oanda'].includes(status.provider)?status.provider:'unsupported',
        environment:['practice','live'].includes(status.environment??'')?status.environment:null,
        configured:status.configured,feed_present:!!status.feed_id,token_present:status.token_present,account_present:status.account_present,
        configuration_verified:status.state==='VERIFIED',live_data_verified:false,scanning_activated:false};
    }).catch(() => ({state:'UNAVAILABLE',configured:false,error:'SIGNAL_FOREX_SETTINGS_UNAVAILABLE',live_data_verified:false,scanning_activated:false}));
    const model = await db.from('phase_o_agent_configurations').select('provider,analysis_model').eq('role', 'CONTENT_PROOF').maybeSingle();
    const env = resolveSignalEnvironment(connections, fallback, true);
    const statuses = await Promise.all((['OPENAI','TELEGRAM'] as SignalService[]).map(async service => {
      const status = signalConnectionStatus(service, connections[service], fallback, model.data?.analysis_model ?? '');
      const observation = body.verify === true ? await inspectSignalConnection(service, env,
        !model.error && model.data?.provider === 'openai' ? model.data.analysis_model : '', fetcher) : null;
      return {...status, observation};
    }));
    return {success: true, state: 'OBSERVED', observed_at: new Date().toISOString(), connections: statuses,forex,
      runtime: {...runtime,signal_lane:runtime.lane,analysis_switch_on:runtime.lane!=='OFF'},
      no_generation: true, no_message: true, no_configuration_change: true};
  } catch { return {success: false, state: 'UNAVAILABLE', error: 'SIGNAL_CONNECTION_INSPECTION_UNAVAILABLE', no_generation: true, no_message: true, no_configuration_change: true}; }
}
