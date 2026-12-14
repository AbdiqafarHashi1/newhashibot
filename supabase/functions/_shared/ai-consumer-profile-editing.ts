import {parseAiConsumerCatalog} from './ai-consumer-catalog.ts';
import {getAiConsumerProfile,type AiConsumerCatalog,type AiConsumerProfile,type AiConsumerProfileId} from './ai-consumer-profiles.ts';

export interface AiConsumerProfileEditState {
 revision:number;
 catalog:readonly AiConsumerProfile[];
 editable:boolean;
 blockers:{code:string;count:number}[];
 state?:'SAVED'|'UNCHANGED';
}
export interface AiConsumerProfileChanges {
 maximumHoldingSeconds?:{SCALP:number|null;INTRADAY:number|null};
 preferredManagement?:AiConsumerProfile['preferredManagement'];
}
const object=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value);
export function parseAiConsumerProfileEditState(value:unknown):AiConsumerProfileEditState {
 if(!object(value)||Object.keys(value).some(k=>!['revision','catalog','editable','blockers','state'].includes(k))||
   typeof value.editable!=='boolean'||!Array.isArray(value.blockers)||value.blockers.length>20||
   value.state!==undefined&&!['SAVED','UNCHANGED'].includes(String(value.state)))throw Error('AI_CONSUMER_PROFILE_EDIT_STATE_UNAVAILABLE');
 const catalog=parseAiConsumerCatalog({revision:value.revision,profiles:value.catalog});
 const blockers=value.blockers.map((row:unknown)=>{
  if(!object(row)||Object.keys(row).sort().join(',')!=='code,count'||typeof row.code!=='string'||
    !/^[A-Z][A-Z0-9_]{2,100}$/.test(row.code)||typeof row.count!=='number'||!Number.isSafeInteger(row.count)||row.count<1)
   throw Error('AI_CONSUMER_PROFILE_EDIT_STATE_UNAVAILABLE');
  return {code:row.code,count:row.count};
 });
 if(new Set(blockers.map(b=>b.code)).size!==blockers.length||value.editable!==(blockers.length===0))throw Error('AI_CONSUMER_PROFILE_EDIT_STATE_UNAVAILABLE');
 return {revision:catalog.revision,catalog:catalog.profiles,editable:value.editable,blockers,...(value.state?{state:value.state as 'SAVED'|'UNCHANGED'}:{})};
}

/** The editor changes supported delivery terms only. Identity, quality and risk
 * are not editable; the catalog parser applies the same bounds as generation. */
export function validateAiConsumerProfileChanges(value:unknown,profileId:AiConsumerProfileId,catalog:AiConsumerCatalog):AiConsumerProfileChanges {
 const profile=getAiConsumerProfile(profileId,catalog);
 if(!profile||!object(value)||!Object.keys(value).length||
   Object.keys(value).some(key=>!['maximumHoldingSeconds','preferredManagement'].includes(key)))throw Error('AI_CONSUMER_PROFILE_CHANGES_INVALID');
 const next={...profile,...value};
 if(Object.hasOwn(value,'maximumHoldingSeconds')){
  const holds=value.maximumHoldingSeconds;
  if(!object(holds)||Object.keys(holds).sort().join(',')!=='INTRADAY,SCALP')throw Error('AI_CONSUMER_PROFILE_CHANGES_INVALID');
  next.allowedTracks=(['SCALP','INTRADAY'] as const).filter(track=>holds[track]!==null);
 }
 try{parseAiConsumerCatalog({revision:catalog.revision,profiles:catalog.profiles.map(p=>p.id===profileId?next:p)});}
 catch{throw Error('AI_CONSUMER_PROFILE_CHANGES_INVALID');}
 return structuredClone(value) as AiConsumerProfileChanges;
}

export function applyAiConsumerProfileChanges(catalog:AiConsumerCatalog,profileId:AiConsumerProfileId,changes:AiConsumerProfileChanges,revision:number):AiConsumerCatalog {
 const checked=validateAiConsumerProfileChanges(changes,profileId,catalog);
 return parseAiConsumerCatalog({revision,profiles:catalog.profiles.map(profile=>{
  const next=profile.id===profileId?{...profile,...checked}:profile;
  return {...next,revision,allowedTracks:(['SCALP','INTRADAY'] as const).filter(track=>next.maximumHoldingSeconds[track]!==null)};
 })});
}
