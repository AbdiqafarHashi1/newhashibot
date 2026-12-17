import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {phaseOAction} from '../../lib/phaseOAgents';

type Status={state:string;observed_at:string;connection_revision:number;connection_verified:boolean;worker_configured:boolean;webhook_configured:boolean;webhook_verified:boolean;webhook_checked_at:string|null;
 job:{installed:boolean;duplicate:boolean;active:boolean;cadence:string|null;authorization_current:boolean};audiences:{audience:string;configured:boolean;ready:boolean}[]};
const names:Record<string,string>={FREE:'Free community',VIP_CRYPTO:'Crypto VIP',VIP_FOREX_GOLD:'Forex & Gold VIP'};
const errors:Record<string,string>={
 SIGNAL_CONNECTION_CHANGED_RELOAD_REQUIRED:'The Telegram connection changed. Refresh and check the saved bot before continuing.',
 VERIFIED_TELEGRAM_CONNECTION_REQUIRED:'Save and verify the Telegram bot in Signal setup first. Existing server credentials can be kept in secure settings.',
 SIGNAL_MEMBERSHIP_SECRETS_REQUIRED:'Save the Telegram connection again to prepare its internal access settings.',
 VERIFIED_ENABLED_CUSTOMER_CHANNEL_REQUIRED:'Verify and enable at least one Free or VIP channel before starting customer access.',
 ONE_MEMBERSHIP_JOB_REQUIRED:'The membership schedule could not be identified uniquely. Preparation is required before activation.',
 MEMBERSHIP_WEBHOOK_REQUEST_UNCONFIRMED:'Telegram did not confirm the access connection. Refresh its saved state before trying again.',
 MEMBERSHIP_WEBHOOK_ENDPOINT_MISMATCH:'Telegram is pointing to another access connection. Use Start customer access to register HashiBot.',
 MEMBERSHIP_WEBHOOK_UPDATES_UNCONFIRMED:'Telegram has not confirmed all customer access and trade button updates. Use Start customer access to restore the complete connection.',
 MEMBERSHIP_START_READBACK_UNCONFIRMED:'Some access settings were saved, but the current state could not confirm the full start. Refresh before continuing.',
 MEMBERSHIP_PAUSE_READBACK_UNCONFIRMED:'The worker pause could not be confirmed by its current saved state. Refresh before continuing.',
 MEMBERSHIP_PREPARATION_READBACK_UNCONFIRMED:'The saved access worker did not match the prepared settings. Refresh before starting it.',
 SIGNAL_MEMBERSHIP_SETTINGS_UNAVAILABLE:'Customer access settings are unavailable. Refresh after the matching backend is deployed.',
};
const button='min-h-11 rounded-lg border border-zinc-700 px-4 py-2 text-sm disabled:opacity-40';
function read(value:unknown):Status{const data=value as Status;if(!data||!Number.isSafeInteger(data.connection_revision)||!data.job||!Array.isArray(data.audiences))throw Error('SIGNAL_MEMBERSHIP_SETTINGS_UNAVAILABLE');return data;}

export function SignalMembershipSetupPanel({refreshKey}:{refreshKey?:string}){
 const [status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 async function load(){setBusy(true);try{setStatus(read(await phaseOAction('SIGNAL_MEMBERSHIP_OVERVIEW')));}catch(error){setStatus(null);setNotice(errors[error instanceof Error?error.message:'']??'Customer access could not be checked.');}finally{setBusy(false);}}
 useEffect(()=>{void load()},[refreshKey]);
 async function act(action:string){if(!status)return;setBusy(true);setNotice('');try{
  const result=read(await phaseOAction(action,{expected_revision:status.connection_revision}));
  const observed=read(await phaseOAction('SIGNAL_MEMBERSHIP_OVERVIEW'));
  if(observed.connection_revision!==result.connection_revision||action==='START_SIGNAL_MEMBERSHIP'&&(!observed.webhook_verified||!observed.job.active||!observed.job.authorization_current)
   ||['PAUSE_SIGNAL_MEMBERSHIP','PREPARE_SIGNAL_MEMBERSHIP'].includes(action)&&observed.job.active)throw Error('MEMBERSHIP_START_READBACK_UNCONFIRMED');
  setStatus(observed);
  setNotice(action==='START_SIGNAL_MEMBERSHIP'?'Customer access is scheduled. Telegram confirmed the bot connection, and the membership worker will check invitations and expired access each minute. Inspect each customer’s membership receipt separately.'
   :action==='PAUSE_SIGNAL_MEMBERSHIP'?'Automatic membership processing paused. Existing memberships and the registered Telegram connection remain in place.'
   :action==='PREPARE_SIGNAL_MEMBERSHIP'?'Prepared the customer access worker paused. No invitation was sent. Start customer access when the channels are ready.'
   :'Telegram confirmed the registered HashiBot access connection. No invitation was sent.');
 }catch(error){setNotice((errors[error instanceof Error?error.message:'']??'The access change was not confirmed.')+' Refresh the saved state before another action.');}finally{setBusy(false);}}
 const readyRooms=status?.audiences.filter(room=>room.ready)??[];
 const canStart=!!status?.connection_verified&&status.worker_configured&&status.webhook_configured&&readyRooms.length>0&&!status.job.duplicate;
 const running=!!status?.connection_verified&&status.webhook_verified&&status.job.active&&status.job.authorization_current&&status.job.cadence==='* * * * *';
 const paidRoomsReady=['VIP_CRYPTO','VIP_FOREX_GOLD'].every(audience=>readyRooms.some(room=>room.audience===audience));
 return <section id="signal-customer-access" aria-label="Customer channel access" className="space-y-4 rounded-xl border border-zinc-800 p-5">
  <header className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-semibold">Customer access to Free and VIP channels</h3><p className="mt-2 text-sm leading-6 text-zinc-400">After the bot and channels are verified, start the service that sends personal invitations, checks joins and removes expired VIP access. Signal analysis and payments have separate controls.</p></div><button className={button} disabled={busy} onClick={()=>void load()}>Refresh customer access</button></header>
  {notice&&<p role="status" className="rounded-lg border border-amber-700/40 p-3 text-sm leading-6 text-amber-100">{notice}</p>}
  {status?<><div className="grid gap-3 sm:grid-cols-3"><p className="rounded-lg bg-zinc-900 p-3 text-sm">Bot access connection: <strong>{status.webhook_verified?'Registration verified':'Registration required'}</strong></p><p className="rounded-lg bg-zinc-900 p-3 text-sm">Invitations and expiry checks: <strong>{running?'Scheduled each minute':status.job.active?'Active schedule needs verification':'Paused'}</strong></p><p className="rounded-lg bg-zinc-900 p-3 text-sm">Customer rooms ready: <strong>{readyRooms.map(room=>names[room.audience]??room.audience).join(', ')||'None yet'}</strong></p></div>
   {!status.connection_verified&&<p className="text-sm text-amber-200">Save and check the Telegram bot above before preparing customer access.</p>}
   {!readyRooms.length&&<p className="text-sm text-amber-200">Verify and enable a customer channel in Channels &amp; health. Start Signal Mode also enables its selected, verified VIP channels.</p>}
   {!paidRoomsReady&&<p className="text-sm text-amber-200">The paid VIP plan includes both Crypto and Forex &amp; Gold. Prepare and enable both VIP rooms before offering the complete two-channel membership. Access may currently cover fewer rooms.</p>}
   {status.job.duplicate&&<p className="text-sm text-amber-200">More than one membership job was found. Activation is held until that configuration is repaired.</p>}
   <div className="flex flex-wrap gap-3"><button className="min-h-11 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold disabled:opacity-40" disabled={busy||!canStart||running} onClick={()=>void act('START_SIGNAL_MEMBERSHIP')}>Start customer access</button><button className={button} disabled={busy||!status.connection_verified} onClick={()=>void act('VERIFY_SIGNAL_MEMBERSHIP_WEBHOOK')}>Check registered bot connection</button><button className={button} disabled={busy||!status.job.installed||!status.job.active} onClick={()=>void act('PAUSE_SIGNAL_MEMBERSHIP')}>Pause membership worker</button></div>
   <p className="text-xs leading-6 text-zinc-400">Start registers HashiBot with Telegram and enables only the membership worker. Its scheduled work can send invitations, restore eligible access or remove expired VIP access. Secret values stay on the server. Other schedules are unchanged.</p>
   <details className="rounded-lg border border-zinc-800 p-3"><summary className="cursor-pointer text-sm">Prepare access without starting</summary><p className="mt-2 text-xs leading-6 text-zinc-400">Refreshes only the membership worker’s secure connection and leaves that worker paused. It does not register the bot or send messages.</p><button className={button+' mt-2'} disabled={busy||!status.connection_verified||status.job.active||status.job.duplicate} onClick={()=>void act('PREPARE_SIGNAL_MEMBERSHIP')}>Prepare customer access paused</button></details>
  </>:<p className="text-sm text-amber-200">Customer access readiness is unavailable. It has not been marked ready.</p>}
  <p className="text-xs leading-6 text-zinc-400">To add Free delivery, enable the verified Free room and its master sending policy in content controls. Choose its message categories there. Briefings and education keep their separate content approval.</p>
  <nav aria-label="Complete owner setup" className="flex flex-wrap gap-4 border-t border-zinc-800 pt-4 text-sm text-blue-300"><Link to="/admin/telegram?tab=channels">Room IDs and permissions →</Link><Link to="/admin/telegram?tab=content">Free and VIP content →</Link><Link to="/admin/telegram?tab=setup#signal-forex-data-setup">Optional Forex feed →</Link><Link to="/admin/telegram?tab=members">Membership receipts →</Link><Link to="/admin/commerce">Payment connections and prices →</Link><Link to="/admin/providers">Trading account connections →</Link><Link to="/admin/customer-fleet">Account modes and rules →</Link></nav>
 </section>;
}
