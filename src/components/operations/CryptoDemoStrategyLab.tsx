import {useState} from 'react';
import {cryptoDemoChoices} from '../../../supabase/functions/_shared/crypto-custom-demo-preview';
import type {CustomCryptoMode} from '../../../supabase/functions/_shared/crypto-custom-strategies';
import {supabase} from '../../lib/supabase';
import {adminRequestError} from '../../lib/adminRequestError';

type Account={id:string;customer_id:string;provider:string;environment?:string;account_mode?:string};
export function CryptoDemoStrategyLab({account,mode}:{account:Account;mode:CustomCryptoMode}){
 const choices=cryptoDemoChoices(mode);
 const [selected,setSelected]=useState(choices[0]?.id??''),[symbol,setSymbol]=useState(choices[0]?.symbols[0]??'');
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[result,setResult]=useState<{decision:string;symbol:string;timeframe:string;reason:string;entry?:number;stop?:number;target?:number;reward_r?:number;first_target?:number;partial_fraction?:number;illustrative_risk_ceiling_pct?:number;reference_source:string;observed_at:string}|null>(null);
 const choice=choices.find(c=>c.id===selected)??choices[0];
 const sandbox=['demo','testnet'].includes(account.environment??'');
 async function preview(){
  if(!sandbox||!choice||!choice.symbols.includes(symbol))return;
  setBusy(true);setNotice('');setResult(null);
  try{
   const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{action:'admin_crypto_demo_preview',customer_id:account.customer_id,execution_account_id:account.id,mode,strategy_id:choice.id,symbol}});
   if(error||data?.state!=='PREVIEW'||data.data?.dispatch_allowed!==false)throw Error(await adminRequestError(data,error));
   setResult(data.data);
  }catch(e){setNotice(e instanceof Error?e.message:'Reference setup unavailable');}
  finally{setBusy(false);}
 }
 return <section className="mt-3 space-y-2 rounded-lg border border-cyan-800 p-3 text-sm">
  <h4 className="font-semibold">Strategy lab · {mode==='PERSONAL'?'Personal':mode==='PROP_EVALUATION'?'Two-Step':mode==='PROP_FUNDED'?'Funded':'Instant'}</h4>
  <p className="text-xs text-zinc-400">Select a new or retained strategy and inspect a current, closed-bar reference setup on a demo account. This does not save a trading authorization or send an order. New strategies are unmeasured. Provider quotes, sizing, spreads and permissions are separate.</p>
  <label className="block">Strategy<select disabled={busy} value={choice?.id??''} className="mt-1 block w-full rounded border border-zinc-700 bg-zinc-900 p-2" onChange={e=>{const x=choices.find(c=>c.id===e.target.value);if(x){setSelected(x.id);setSymbol(x.symbols[0]);setResult(null);setNotice('')}}}>{choices.map(c=><option key={c.id} value={c.id}>{c.label} · {c.tf} · {c.status==='UNMEASURED'?'new':'retained'}</option>)}</select></label>
  <label className="block">Asset<select disabled={busy} value={symbol} className="mt-1 block w-full rounded border border-zinc-700 bg-zinc-900 p-2" onChange={e=>{setSymbol(e.target.value);setResult(null);setNotice('')}}>{choice?.symbols.map(s=><option key={s}>{s}</option>)}</select></label>
  <button type="button" disabled={busy||!sandbox||!choice} className="rounded border border-cyan-700 px-3 py-2 disabled:opacity-40" onClick={()=>void preview()}>{busy?'Checking closed candles…':'Preview latest setup'}</button>
  {!sandbox&&<p className="text-xs text-amber-200">Demo/testnet only. Live accounts cannot use this lab.</p>}
  {notice&&<p role="status" className="text-xs text-amber-200">{notice}</p>}
  {result&&<div className="rounded bg-zinc-900 p-3 text-xs leading-6"><p className="font-medium">{result.decision} · {result.symbol} · {result.timeframe}</p><p>{result.reason}</p>{result.decision!=='NO_TRADE'&&<p>Reference entry {result.entry} · stop {result.stop} · {result.first_target&&result.first_target!==result.target?('TP1 '+result.first_target+' / TP2 '):'target '}{result.target}{result.reward_r?(' · '+result.reward_r+'R'):''}</p>}<p>Illustrative risk ceiling {result.illustrative_risk_ceiling_pct}% per setup; account limits take precedence.{(result.partial_fraction??0)>0?' Partial target is a planning reference, not a confirmed provider fill.':''}</p><p className="text-zinc-400">Reference only · {result.reference_source} · {result.observed_at} · no order submitted.</p></div>}
 </section>;
}
