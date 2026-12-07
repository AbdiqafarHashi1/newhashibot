import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';

export const phases = ['PHASE_1','PHASE_2','FUNDED_MONTHLY'] as const;
export type PropPhase = typeof phases[number];
type Env = Record<string, string | undefined>;

function flag(value: string | undefined, defaultValue: boolean, name: string) {
  if (value === undefined || value === '') return defaultValue;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} requires true or false`);
}

export function readPropConfig(env: Env) {
  const dryRun=flag(env.DRY_RUN,true,'DRY_RUN');
  const demo=flag(env.BYBIT_PROP_DEMO,true,'BYBIT_PROP_DEMO');
  const apiKey=env.BYBIT_PROP_API_KEY?.trim();
  const apiSecret=env.BYBIT_PROP_API_SECRET?.trim();
  if (!dryRun && (!apiKey || !apiSecret)) {
    throw new Error('BYBIT_PROP_API_KEY and BYBIT_PROP_API_SECRET are required for venue trading');
  }
  const phase=env.ACCOUNT_PHASE || 'PHASE_1';
  if (!phases.includes(phase as PropPhase)) throw new Error('Invalid ACCOUNT_PHASE');
  const capital=Number(env.INITIAL_BALANCE || 25000);
  if (!Number.isFinite(capital) || capital<=0) throw new Error('INITIAL_BALANCE must be positive');
  if (dryRun && capital!==25000) throw new Error('The bundled paper replay uses $25,000 INITIAL_BALANCE');
  const symbols=(env.BYBIT_PROP_SYMBOLS || 'BTCUSDT,ETHUSDT,SOLUSDT').split(',').map(s=>s.trim());
  if (new Set(symbols).size!==symbols.length || symbols.length>10 || symbols.some(s=>!/^[A-Z0-9]+USDT$/.test(s))) {
    throw new Error('Invalid BYBIT_PROP_SYMBOLS');
  }
  const mode=dryRun?'dry-run':demo?'demo':'live';
  const environment=demo?'demo' as const:'live' as const;
  const binding=createHash('sha256').update(`${mode}:${dryRun?'paper':apiKey}`).digest('hex').slice(0,24);
  const root=resolve(env.BYBIT_PROP_STATE_DIR || '.tmp/bybit-prop');
  const port=Number(env.BYBIT_PROP_PORT || 8713);
  if (!Number.isInteger(port) || port<1 || port>65535) throw new Error('Invalid BYBIT_PROP_PORT');
  const token=env.BYBIT_PROP_TELEGRAM_TOKEN;
  const webhookSecret=env.BYBIT_PROP_TELEGRAM_WEBHOOK_SECRET;
  const owner=env.BYBIT_PROP_TELEGRAM_OWNER_ID, chat=env.BYBIT_PROP_TELEGRAM_CHAT_ID;
  if ([token,webhookSecret,owner,chat].some(Boolean) &&
      (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token) || !webhookSecret ||
       !owner || !/^\d+$/.test(owner) || !chat || !/^-?\d+$/.test(chat))) {
    throw new Error('Incomplete dedicated prop Telegram configuration');
  }
  return {dryRun,mode,environment,apiKey,apiSecret,phase:phase as PropPhase,capital,symbols,binding,
          stateDir:join(root,`${mode}-${binding}`),port,wakeSecret:env.BYBIT_PROP_WAKE_SECRET || '',
          paperSnapshot:env.BYBIT_PROP_PAPER_SNAPSHOT,telegram:token && webhookSecret && owner && chat ?
            {token,webhookSecret,owner,chat} : undefined};
}
export type PropConfig = ReturnType<typeof readPropConfig>;
