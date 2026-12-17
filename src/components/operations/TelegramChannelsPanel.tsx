import {useEffect,useState} from 'react';
import {phaseOAction} from '../../lib/phaseOAgents';

type Channel={audience:string;chat_id:string;enabled:boolean;verified_at:string|null;source:string;legacy_hint:string};
type Snapshot={channels:Channel[];secrets:Record<string,boolean>;health:{name:string;state:string;rows:Record<string,unknown>[]}[];observedAt:string};
const audiences=['VIP_CRYPTO','VIP_FOREX_GOLD','FREE','ADMIN'] as const;
const names:Record<string,string>={FREE:'Free Signals',VIP_CRYPTO:'Crypto VIP',VIP_FOREX_GOLD:'Forex & Gold VIP',ADMIN:'Admin operations'};
const suggested:Record<string,string>={VIP_CRYPTO:'@hashibotcrypto',VIP_FOREX_GOLD:'@hashibotforex'};
const control='rounded-lg border border-zinc-700 px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-40';
function normalizeChat(text:string){
 const input=text.trim();
 const url=input.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{5,32})\/?(?:\?.*)?$/i);
 return url?'@'+url[1]:input;
}
function validChat(chat:string,audience:string){
 return /^(-[0-9]+|@[A-Za-z0-9_]{5,32})$/.test(chat) || (audience==='ADMIN'&&/^[0-9]+$/.test(chat));
}
function initialEdits(channels:Channel[]){
 return Object.fromEntries(audiences.map(audience=>{
  const c=channels.find(item=>item.audience===audience);
  return [audience,c?.chat_id||c?.legacy_hint||suggested[audience]||''];
 }));
}
export function TelegramChannelsPanel(){
 const [data,setData]=useState<Snapshot|null>(null);
 const [edits,setEdits]=useState<Record<string,string>>({});
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState('');
 const [results,setResults]=useState<Record<string,string>>({});
 const [webhook,setWebhook]=useState<Record<string,unknown>|null>(null);
 async function load(preserveEdits=false){
  setBusy(true);
  try{
   const r=await phaseOAction('TELEGRAM_OVERVIEW');
   const snapshot=r.data as Snapshot;
   setData(snapshot);
   if(!preserveEdits)setEdits(initialEdits(snapshot.channels));
  }catch(e){setData(null);setNotice(e instanceof Error?e.message:'Channel configuration unavailable.');}
  finally{setBusy(false);}
 }
 useEffect(()=>{void load();},[]);
 async function saveAll(){
  if(!data||busy)return;
  const rooms=audiences.map(audience=>({
   audience,
   channel:data.channels.find(c=>c.audience===audience),
   chat:normalizeChat(edits[audience]??''),
  }));
  const invalid=rooms.filter(r=>!validChat(r.chat,r.audience)||!r.channel);
  if(invalid.length){
   setNotice('Complete all four channels with their @username, t.me link, or numeric chat ID before saving. Fix: '+invalid.map(r=>names[r.audience]).join(', ')+'.');
   return;
  }
  if(new Set(rooms.map(r=>r.chat.toLowerCase())).size!==4){
   setNotice('Each audience needs a different Telegram channel. Duplicate addresses were not saved.');
   return;
  }
  setBusy(true);setNotice('Saving channel mappings with posting paused…');setResults({});
  const status:Record<string,string>={};
  let failed=false;
  // Existing owner-protected API accepts one room per call; report any partial success explicitly.
  for(const room of rooms){
   try{
    await phaseOAction('SAVE_CHANNEL',{
     audience:room.audience,chat_id:room.chat,expected_chat_id:room.channel!.chat_id||null,enabled:false,
    });
    status[room.audience]='Saved · posting paused';
   }catch(e){
    status[room.audience]='Not saved: '+(e instanceof Error?e.message:'Unknown error');
    failed=true;
   }
   setResults({...status});
  }
  setBusy(false);
  setNotice(failed?'Some rooms could not be saved. Review each result before retrying. No posting was enabled.':'All four mappings saved with posting paused. Select Verify all permissions next.');
  await load(true);
 }
 async function verifyAll(){
  if(!data||busy)return;
  setBusy(true);setNotice('Checking the bot in each saved channel. No messages will be posted.');
  const status:Record<string,string>={};
  let failed=false;
  for(const audience of audiences){
   const c=data.channels.find(x=>x.audience===audience);
   if(!c?.chat_id){status[audience]='Not verified · save a channel first';failed=true;}
   else if(normalizeChat(edits[audience]??'')!==c.chat_id){status[audience]='Not verified · save this edited channel first';failed=true;}
   else if(audience==='ADMIN'&&/^[0-9]+$/.test(c.chat_id)){
    status[audience]='Admin DM cannot be verified without an explicit test. Use a channel @username or negative chat ID instead.';
    failed=true;
   }else{
    try{
     await phaseOAction('VERIFY_CHANNEL',{audience});
     status[audience]='Verified · posting paused';
    }catch(e){status[audience]='Not verified: '+(e instanceof Error?e.message:'Unknown error');failed=true;}
   }
   setResults({...status});
  }
  setBusy(false);
  setNotice(failed?'Some channels need attention. See their individual verification results. Nothing was published.':'All four channel permissions verified. Posting remains paused.');
  // getChat resolves @usernames to permanent numeric chat IDs; reflect the saved mapping in the inputs.
  await load(false);
 }
 async function act(action:string,c?:Channel){
  setBusy(true);setNotice('');
  try{
   const r=await phaseOAction(action,c?{audience:c.audience,chat_id:c.chat_id,expected_chat_id:c.chat_id||null,enabled:action==='PAUSE_CHANNEL'?false:c.enabled}:{});
   if(action==='TELEGRAM_WEBHOOK')setWebhook(r.data);
   else await load(true);
   setNotice(action==='TEST_CHANNEL'?'Test sent: message '+r.data.messageId:action==='PAUSE_CHANNEL'?'Channel paused.':r.state);
  }catch(e){setNotice(e instanceof Error?e.message:'Action was not confirmed.');}
  finally{setBusy(false);}
 }
 return <section className="space-y-5">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div><h2 className="text-xl font-semibold">Telegram channels · one-time setup</h2><p className="mt-1 text-sm text-zinc-400">Enter all four channels here. Save and verify together, without starting posting, scanning, AI analysis or trades.</p></div>
   <button className={control} disabled={busy} onClick={()=>void load()}>Refresh saved status</button>
  </div>
  {notice&&<p role="status" aria-live="polite" className="break-words rounded-lg border border-zinc-700 p-3 text-sm text-amber-100">{notice}</p>}
  {!data?<p>Configuration unavailable. Sign in as HashiBot administrator, then refresh.</p>:<>
   <div className="rounded-xl border border-blue-500/40 bg-zinc-900 p-4 sm:p-5">
    <h3 className="font-semibold">Connect all four channels</h3>
    <p className="mt-2 text-xs leading-6 text-zinc-400">Crypto and Forex usernames are prefilled from your confirmed links. For Free and Admin, paste their Telegram public username or numeric channel ID. Private channels require a negative numeric chat ID. Channel links such as https://t.me/hashibotcrypto are also accepted. On Free and VIP channels give the bot Post Messages, Invite Users, and Restrict Members; Admin needs Post Messages. Edit Messages is optional.</p>
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
     {audiences.map(audience=>{
      const c=data.channels.find(x=>x.audience===audience);
      const current=edits[audience]??'';
      return <div key={audience} className="rounded-lg border border-zinc-700 bg-zinc-950 p-3">
       <label className="block text-sm font-medium" htmlFor={'room-'+audience}>{names[audience]}</label>
       <input id={'room-'+audience} aria-label={names[audience]+' channel ID or username'} autoComplete="off" spellCheck={false} className="mt-2 w-full rounded-lg border border-zinc-600 bg-zinc-900 p-3 text-sm" placeholder="@username or -100…"
        disabled={busy} value={current} onChange={e=>setEdits(prev=>({...prev,[audience]:e.target.value}))}/>
       <p className="mt-2 text-xs text-zinc-400">{c?.verified_at?'Verified previously · paused when saved':c?.chat_id?'Saved · verification required':'Not yet connected'}{c?.chat_id?' · '+c.chat_id:''}</p>
       {results[audience]&&<p role="status" className={'mt-2 break-words text-xs '+(results[audience].startsWith('Not')?'text-amber-300':'text-emerald-300')}>{results[audience]}</p>}
      </div>;
     })}
    </div>
    <div className="mt-4 flex flex-wrap gap-3">
     <button className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold disabled:opacity-40" disabled={busy} onClick={()=>void saveAll()}>{busy?'Working…':'Save all four · keep paused'}</button>
     <button className={control} disabled={busy||audiences.some(audience=>{const c=data.channels.find(c=>c.audience===audience);return !c?.chat_id||normalizeChat(edits[audience]??'')!==c.chat_id;})} onClick={()=>void verifyAll()}>Verify all permissions</button>
    </div>
    <p className="mt-3 text-xs leading-6 text-zinc-400">Save All uses the existing authenticated one-channel-at-a-time API internally. Each result is shown separately; if one fails, any successful saves are kept paused. Verify All checks Telegram without sending test messages. Neither button enables publishing.</p>
   </div>
   <details className="rounded-xl border border-zinc-800 p-4">
    <summary className="cursor-pointer font-semibold">Advanced channel controls and optional test messages</summary>
    <p className="mt-2 text-xs text-amber-200">These controls may enable sending real messages. Use them only when you intentionally decide to start delivery.</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">{data.channels.filter(c=>audiences.includes(c.audience as typeof audiences[number])).map(c=><article className="rounded-lg bg-zinc-900 p-3" key={c.audience}>
     <div className="font-medium">{names[c.audience]} · {c.enabled?'Posting enabled':'Posting paused'}</div>
     <p className="mt-1 break-words text-xs text-zinc-400">{c.chat_id||'No saved channel ID'} · {c.verified_at?'Verified':'Unverified'}</p>
     <div className="mt-3 flex flex-wrap gap-2">
      <button className={control} disabled={busy||c.enabled||!c.verified_at||!c.chat_id} onClick={async()=>{setBusy(true);try{await phaseOAction('SAVE_CHANNEL',{audience:c.audience,chat_id:c.chat_id,expected_chat_id:c.chat_id,enabled:true});setNotice('Posting enabled for '+names[c.audience]);await load(true);}catch(e){setNotice(e instanceof Error?e.message:'Activation failed');}finally{setBusy(false);}}}>Enable posting</button>
      <button className={control} disabled={busy||!c.enabled} onClick={async()=>{setBusy(true);try{await phaseOAction('SAVE_CHANNEL',{audience:c.audience,chat_id:c.chat_id,expected_chat_id:c.chat_id,enabled:false});setNotice('Paused '+names[c.audience]);await load(true);}catch(e){setNotice(e instanceof Error?e.message:'Pause failed');}finally{setBusy(false);}}}>Pause</button>
      <button className={control} disabled={busy||!c.chat_id||(!c.enabled&&!(c.audience==='ADMIN'&&/^[0-9]+$/.test(c.chat_id)))} onClick={()=>void act('TEST_CHANNEL',c)}>Send actual test</button>
     </div>
    </article>)}</div>
   </details>
   <details className="rounded-xl border border-zinc-800 p-4">
    <summary className="cursor-pointer font-semibold">Server connections and webhook</summary>
    <div className="mt-3 grid gap-2 sm:grid-cols-3">{Object.entries(data.secrets).map(([name,present])=><p key={name} className="text-sm">{name}: <span className={present?'text-emerald-400':'text-amber-300'}>{present?'Configured':'Missing'}</span></p>)}</div>
    <div className="mt-3 flex flex-wrap gap-2"><button className={control} disabled={busy||!data.secrets.bot||!data.secrets.webhook} onClick={()=>void act('REGISTER_TELEGRAM_WEBHOOK')}>Register membership webhook</button><button className={control} disabled={busy} onClick={()=>void act('TELEGRAM_WEBHOOK')}>Inspect webhook</button></div>
    {webhook&&<dl className="mt-3 text-sm">{Object.entries(webhook).map(([k,v])=><div key={k}>{k}: {String(v??'—')}</div>)}</dl>}
   </details>
   <div className="grid gap-3 md:grid-cols-3">{data.health.map(h=><details key={h.name} className="rounded border border-zinc-800 p-3"><summary>{h.name} · {h.state}</summary><pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(h.rows,null,2)}</pre></details>)}</div>
  </>}
 </section>;
}
