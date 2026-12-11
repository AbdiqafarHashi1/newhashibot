/** Operator-run private transport rehearsal. It reads only the isolated shadow journal. */
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import {renderSpotTrend,type SpotEvent} from '../../../supabase/functions/_shared/vip-engine/spot-trend.ts';
import { renderVipLifecycle } from '../../../supabase/functions/_shared/vip-engine/narration.ts';
import type { LifecycleEvent } from '../../../supabase/functions/_shared/vip-engine/types.ts';

type Batch = {version:number;observed_at?:string;events:(LifecycleEvent|SpotEvent)[];reference_results:{setupId:string;outcome:'STOP'|'TP1'|'TIME_EXIT'|'TRAIL_STOP'|'REGIME_EXIT'|'TRAIL_UPDATE';exitPrice?:number;closedAt:number}[]};
type Card = {key:string;at:number;text:string;parent?:string;expires?:number};
type Ack = {messageId:string;providerTime:number};
type Sender = (text:string)=>Promise<Ack>;
const quarter = 900_000;

export function openReceipts(file: string) {
  if (file !== ':memory:') mkdirSync(dirname(resolve(file)),{recursive:true,mode:0o700});
  const db = new DatabaseSync(file);
  if (file !== ':memory:') chmodSync(file,0o600);
  db.exec(`pragma busy_timeout=5000;
    create table if not exists progress(scope text primary key,version integer not null);
    create table if not exists workers(scope text primary key,owner text,expires integer);
    create table if not exists shadow_batches(scope text,version integer,decision_at integer,processed_at integer,
      events text not null,reference_results text not null,primary key(scope,version));
    create table if not exists receipts(scope text,key text,at integer,state text,reason text,
      message_id text,provider_time integer,acknowledged_at integer,primary key(scope,key));`);
  return db;
}

function cards(batch: Batch): Card[] {
  const events: Card[]=[];
  const terminal = new Set(batch.events.filter(e=>e.signal_status!=='CONDITIONAL').map(e=>e.parent_conditional_id));
  for (const e of batch.events) {
    if (!/^[A-Z0-9]+USDT$/.test(e.symbol)) continue;
    const id=e.signal_status==='CONDITIONAL'?e.conditional_id:e.parent_conditional_id;
    if (e.signal_status==='CONDITIONAL'&&terminal.has(id)) continue;
    const at=Date.parse(e.timestamp_utc);
    if (!Number.isSafeInteger(at)) throw Error('Invalid shadow event time');
    events.push({key:id+':'+e.signal_status,at,text:'management' in e && e.management==='DAILY_SPOT_TRAIL'?renderSpotTrend(e):renderVipLifecycle(e as LifecycleEvent),
      ...(e.signal_status==='CANCELLED'?{parent:id+':CONDITIONAL'}:{expires:e.signal_status==='CONFIRMED'&&e.entry_expires_at ? Date.parse(e.entry_expires_at) : at+quarter})});
  }
  for (const r of batch.reference_results) {
    if (!/^vip-v1:[\w.-]+:[A-Z0-9]+USDT:(LONG|SHORT):\d+$/.test(r.setupId)) continue;
    if(['TRAIL_UPDATE','TRAIL_STOP','REGIME_EXIT'].includes(r.outcome)){
      if(!(Number.isFinite(r.exitPrice)&&r.exitPrice!>0&&Number.isSafeInteger(r.closedAt)))throw Error('Invalid spot observation');
      events.push({key:r.setupId+(r.outcome==='TRAIL_UPDATE'?':TRAIL:'+r.closedAt:':PRIMARY_RESULT'),at:r.closedAt,parent:r.setupId+':CONFIRMED',
        text:(r.outcome==='TRAIL_UPDATE'?'Raise the protective stop':r.outcome==='TRAIL_STOP'?'Trailing stop reached':'Daily trend exit')+' · '+r.exitPrice+'\nRef '+r.setupId});
      continue;
    }
    if (!['STOP','TP1','TIME_EXIT'].includes(r.outcome)||!Number.isSafeInteger(r.closedAt)) throw Error('Invalid shadow outcome');
    events.push({key:r.setupId+':PRIMARY_RESULT',at:r.closedAt,parent:r.setupId+':CONFIRMED',
      text:`Reference outcome · ${r.outcome==='TIME_EXIT'?'Closed at the published time limit':r.outcome==='STOP'?'Stop reached':'Primary target reached'}\nFrom closed market candles.\nRef ${r.setupId}`});
  }
  return events;
}

class TelegramRejection extends Error {
  constructor(readonly retryable:boolean,readonly seconds:number) { super('Telegram rejected the private message'); }
}

export async function deliverBatch(db:DatabaseSync,scope:string,batch:Batch,send:Sender,clock=Date.now) {
  if (!Number.isSafeInteger(batch.version)||batch.version<1) throw Error('Invalid shadow version');
  const boundary=batch.observed_at===undefined?null:Date.parse(batch.observed_at);
  if (boundary!==null&&(!Number.isSafeInteger(boundary)||boundary%300000!==0)) throw Error('Invalid journal boundary');
  const owner=randomUUID();
  const lease=db.prepare(`insert into workers values(?,?,?) on conflict(scope) do update
    set owner=excluded.owner,expires=excluded.expires where workers.expires<=?`);
  const now=clock();
  if (!lease.run(scope,owner,now+60_000,now).changes) throw Error('Private shadow receiver already processing');
  try {
    db.prepare('insert or ignore into progress values(?,?)').run(scope,batch.version-1);
    const version=Number(db.prepare('select version from progress where scope=?').get(scope)!.version);
    if (version>=batch.version) return;
    if (version+1!==batch.version) throw Error('Gap in private shadow journal');
    await sendCards(db,scope,owner,batch,send,clock);
    db.exec('begin immediate');
    try {
      db.prepare('insert into shadow_batches values(?,?,?,?,?,?)').run(scope,batch.version,boundary,clock(),
        JSON.stringify(batch.events),JSON.stringify(batch.reference_results));
      db.prepare('update progress set version=? where scope=? and version=?').run(batch.version,scope,version);
      db.exec('commit');
    } catch (error) { db.exec('rollback'); throw error; }
  } finally {
    db.prepare('delete from workers where scope=? and owner=?').run(scope,owner);
  }
}

async function sendCards(db:DatabaseSync,scope:string,owner:string,batch:Batch,send:Sender,clock:()=>number) {
  const receipt=db.prepare('select state from receipts where scope=? and key=?');
  const reserve=db.prepare('insert or ignore into receipts(scope,key,at,state,reason) values(?,?,?,?,?)');
  // Reservation and terminal receipt keys survive retries. After an ambiguous transport
  // failure a reservation needs reconciliation before another attempt could be safe.
  for (const card of cards(batch)) {
    if (!db.prepare('update workers set expires=? where scope=? and owner=?').run(clock()+60_000,scope,owner).changes)
      throw Error('Private receiver lease lost');
    if (receipt.get(scope,card.key)) continue;
    const now=clock();
    const parent=card.parent?receipt.get(scope,card.parent):undefined;
    const reason=card.at>now?'future':card.expires!==undefined && now>=card.expires?'expired':
      card.parent&&parent?.state!=='delivered'?'parent_without_receipt':undefined;
    if (reason) {
      reserve.run(scope,card.key,card.at,'suppressed',reason);
      continue;
    }
    if (!reserve.run(scope,card.key,card.at,'reserved',null).changes) continue;
    try {
      const ack=await send('PRIVATE SHADOW · PAPER SIGNAL\n'+card.text);
      if (!/^\d+$/.test(ack.messageId)||!Number.isSafeInteger(ack.providerTime)) throw Error('Missing provider acknowledgement');
      db.prepare("update receipts set state='delivered',message_id=?,provider_time=?,acknowledged_at=? where scope=? and key=?")
        .run(ack.messageId,ack.providerTime,clock(),scope,card.key);
    } catch (error) {
      if (error instanceof TelegramRejection && error.retryable) {
        db.prepare("delete from receipts where scope=? and key=? and state='reserved'").run(scope,card.key);
        throw error;
      }
      db.prepare('update receipts set state=?,reason=? where scope=? and key=?')
        .run(error instanceof TelegramRejection?'rejected':'uncertain',
          error instanceof TelegramRejection?'provider_rejected':'transport_or_ack_unknown',scope,card.key);
    }
  }
}

async function main() {
  const {values}=parseArgs({options:{
    'deliver-private':{type:'boolean'},follow:{type:'boolean'},receipts:{type:'string'},
  }});
  if (!values['deliver-private']||!values.receipts) throw Error('Private shadow requires --deliver-private --receipts PATH');
  const url=process.env.VIP_SHADOW_SUPABASE_URL,key=process.env.VIP_SHADOW_READ_KEY;
  const token=process.env.VIP_SHADOW_TELEGRAM_TOKEN,chat=process.env.VIP_SHADOW_OPERATOR_CHAT_ID;
  if (!url||new URL(url).protocol!=='https:'||!key||!token||!chat||!/^\d+$/.test(chat)) {
    throw Error('Supply shadow read credentials, a dedicated bot and a private operator user ID');
  }
  const call=async(method:string,body:Record<string,unknown>)=>{
    let res:Response;
    try {
      res=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
    } catch { throw Error('Private transport response unknown'); }
    const response=await res.json() as {ok:boolean;result?:any;parameters?:{retry_after?:number}};
    if (!res.ok||response.ok!==true) {
      if (res.status>=500) throw Error('Private transport response unknown');
      throw new TelegramRejection(res.status===429,Math.max(1,response.parameters?.retry_after??30));
    }
    return response.result;
  };
  const bot=await call('getMe',{}),target=await call('getChat',{chat_id:chat});
  if (bot?.is_bot!==true||!Number.isSafeInteger(bot.id)||target?.type!=='private'||String(target.id)!==chat)
    throw Error('A verified private operator chat and bot are required');
  const scope=`${new URL(url).origin}/${bot.id}/${chat}`;
  const db=openReceipts(values.receipts);
  const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  try {
    do {
      const cursor=db.prepare('select version from progress where scope=?').get(scope);
      let q=client.from('vip_engine_shadow_batches').select('version,observed_at,events,reference_results');
      if (cursor) q=q.gt('version',Number(cursor.version)).order('version').limit(64);
      else q=q.order('version',{ascending:false}).limit(1);
      const {data,error}=await q;
      if (error) throw Error('Shadow journal read failed');
      let pause=15;
      try{
        for (const batch of data??[]) {
          await deliverBatch(db,scope,batch as Batch,async text=>{
            const message=await call('sendMessage',{chat_id:chat,text,disable_notification:true,protect_content:true});
            if (String(message?.chat?.id)!==chat||!Number.isSafeInteger(message?.message_id)||
                !Number.isSafeInteger(message?.date)) throw Error('Private receipt mismatch');
            return {messageId:String(message.message_id),providerTime:message.date*1000};
          });
        }
      }catch(e){
        if (!(e instanceof TelegramRejection&&e.retryable&&values.follow)) throw e;
        pause=e.seconds;
      }
      if (values.follow) await new Promise(resolve=>setTimeout(resolve,pause*1000));
    }while(values.follow);
    console.log(db.prepare('select state,count(*) as events from receipts where scope=? group by state').all(scope));
  }finally{db.close();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(e=>{console.error(e instanceof Error?e.message:'Private shadow failed');process.exitCode=1;});
}
