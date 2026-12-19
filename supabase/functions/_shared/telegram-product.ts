import {assertVipStrategy,CRYPTO_VIP_SOURCE_POLICY} from './vip-signal-policy.ts';
import { containsAccountResult } from './subscriber-delivery.ts';
import type { TelegramChannelKey } from "./telegram-registry.ts";
import { formatEastAfricaTime, formatInstrumentPrice } from "./telegram-templates.ts";
import {escapeSubscriberHtml as html,compactSubscriberText,subscriberSymbol,subscriberSourceLabel,subscriberSourceLink} from './subscriber-copy.ts';
import {VIP_UPGRADE_LINK,EXECUTION_UPGRADE_LINK} from './telegram-incentive-engine.ts';
import {fourHourInvitationSlot,INVITATION_SOURCE} from './invitation-schedule.ts';

export type ProductAudience = "admin" | "free" | "vip";
export type EvidenceClass = "LIVE" | "FORWARD" | "RESEARCH";
export type EditorialAuthor = "SYSTEM" | "ADMIN" | "EDITORIAL_AGENT" | "NEWS_AGENT" | "GROWTH_AGENT";
export type EditorialContentType = "MORNING_BRIEF" | "NEWS_DIGEST" | "MARKET_WRAP" | "WATCHLIST_UPDATE" | "SESSION_BRIEF" | "EDUCATION" | "PRODUCT_UPDATE" | "FEATURE_ANNOUNCEMENT" | "VIP_INVITATION" | "EXECUTION_INVITATION" | "VERIFIED_RECAP" | "DAILY_RECAP" | "WEEKLY_RECAP" | "OPERATIONS_DIGEST" | "INCIDENT_SUMMARY";

export interface EditorialPublication {
  content_id: string;
  content_type: EditorialContentType;
  audience: ProductAudience;
  title: string;
  sections: ReadonlyArray<{ heading?: string; body: string }>;
  source_type: "CANONICAL_RUNTIME" | "APPROVED_INTELLIGENCE" | "HUMAN_APPROVED" | "OPPORTUNITY_SCOUT";
  source_ids: readonly string[];
  generated_at: string;
  expires_at?: string;
  market_scope?: readonly string[];
  evidence_class: EvidenceClass;
  author_type: EditorialAuthor;
  agent_id?: string;
  requires_approval: boolean;
  approval_state: "NOT_REQUIRED" | "PENDING" | "APPROVED" | "REJECTED";
  compliance_state: "PENDING" | "APPROVED" | "REJECTED";
  dedupe_key: string;
  includes_invitation?: boolean;
}

const PROHIBITED_TRADING_FIELDS = /(^|[\s_*])(entry|stop(?: loss)?|sl|tp\d*|take profit|leverage|risk override|qualification result|execution command)([\s_*:]|$)/i;
const ADMIN_CONTENT = new Set<EditorialContentType>(["OPERATIONS_DIGEST", "INCIDENT_SUMMARY"]);
const PROMOTIONAL_CONTENT = new Set<EditorialContentType>(["VIP_INVITATION", "PRODUCT_UPDATE", "FEATURE_ANNOUNCEMENT"]);

/** Market-specific editorial must not leak into the other paid market channel. */
export function editorialDestinations(publication: EditorialPublication): string[] {
  if(publication.audience!=='vip')return [publication.audience];
  if(!publication.market_scope?.length)return ['vip_crypto','vip_forex_gold']; // Existing explicitly general editorials.
  const values=new Set(publication.market_scope.map(x=>x.toLowerCase()));
  if([...values].some(x=>!['crypto','forex','gold','metals','all'].includes(x)))throw Error('EDITORIAL_MARKET_SCOPE_INVALID');
  return [...(values.has('crypto')||values.has('all')?['vip_crypto']:[]),
    ...(values.has('forex')||values.has('gold')||values.has('metals')||values.has('all')?['vip_forex_gold']:[])];
}

export function validateEditorialPublication(publication: EditorialPublication, now = new Date()): { valid: boolean; reason?: string; stale?: boolean } {
  if (!publication.content_id || !publication.dedupe_key || publication.source_ids.length === 0) return { valid: false, reason: "SOURCE_EVIDENCE_REQUIRED" };
  try{editorialDestinations(publication)}catch{return {valid:false,reason:'EDITORIAL_MARKET_SCOPE_INVALID'}}
  if (publication.audience !== 'admin' && containsAccountResult([publication.title, ...publication.sections.map(s => s.body)].join(' '))) return { valid: false, reason: 'SUBSCRIBER_ACCOUNT_RESULT_BLOCKED' };
  if (publication.compliance_state !== "APPROVED") return { valid: false, reason: "COMPLIANCE_NOT_APPROVED" };
  if (publication.requires_approval && publication.approval_state !== "APPROVED") return { valid: false, reason: "EDITORIAL_APPROVAL_REQUIRED" };
  if (publication.audience === "admin" && !ADMIN_CONTENT.has(publication.content_type)) return { valid: false, reason: "ADMIN_OPERATIONS_ONLY" };
  if (publication.audience === "vip" && PROMOTIONAL_CONTENT.has(publication.content_type)) return { valid: false, reason: "VIP_SALES_CONTENT_BLOCKED" };
  const fourHourInvitation=publication.content_id.startsWith(INVITATION_SOURCE+':');
  if(fourHourInvitation){
    const slot=fourHourInvitationSlot(now),execution=publication.audience==='vip';
    if(!['free','vip'].includes(publication.audience)||publication.content_id!==`${INVITATION_SOURCE}:${slot.key}:${publication.audience}`
      ||publication.dedupe_key!==publication.content_id||publication.content_type!==(execution?'EXECUTION_INVITATION':'VIP_INVITATION')
      ||publication.generated_at!==slot.generatedAt||publication.expires_at!==slot.expiresAt
      ||publication.source_type!=='HUMAN_APPROVED'||publication.author_type!=='ADMIN'||publication.requires_approval!==true
      ||publication.includes_invitation!==true||publication.market_scope?.length!==1||publication.market_scope[0]!=='all'
      ||publication.source_ids.length!==2||publication.source_ids[0]!==INVITATION_SOURCE||!/^signal-program:\d+$/.test(publication.source_ids[1]))
      return {valid:false,reason:'FOUR_HOUR_INVITATION_INVALID_OR_EXPIRED'};
  }
  if(publication.content_type==='EXECUTION_INVITATION'&&!fourHourInvitation&&(publication.audience!=='vip'||!publication.content_id.startsWith('channel-program:v1:invitation:')
    ||publication.source_type!=='HUMAN_APPROVED'||publication.requires_approval!==true||publication.includes_invitation!==true
    ||!publication.source_ids.includes('channel-program:v1:invitation')||!publication.source_ids.some(id=>/^signal-program:\d+$/.test(id))))
    return {valid:false,reason:'EXECUTION_INVITATION_PROGRAM_REQUIRED'};
  if (publication.author_type.endsWith("AGENT") && publication.sections.some((s) => PROHIBITED_TRADING_FIELDS.test(`${s.heading ?? ""} ${s.body}`))) {
    return { valid: false, reason: "EDITORIAL_TRADING_AUTHORITY_VIOLATION" };
  }
  if (!Number.isFinite(Date.parse(publication.generated_at)) || publication.expires_at && !Number.isFinite(Date.parse(publication.expires_at))) return { valid: false, reason: "INVALID_CONTENT_TIMESTAMP" };
  if (publication.expires_at && new Date(publication.expires_at).getTime() <= now.getTime()) return { valid: false, reason: "CONTENT_STALE", stale: true };
  if (!publication.expires_at && !["EDUCATION", "PRODUCT_UPDATE", "FEATURE_ANNOUNCEMENT", "VIP_INVITATION"].includes(publication.content_type)) return { valid: false, reason: "CONTENT_EXPIRY_REQUIRED" };
  if (new Date(publication.generated_at).getTime() > now.getTime() + 60_000) return { valid: false, reason: "INVALID_GENERATED_AT" };
  return { valid: true };
}

export function renderEditorialPublication(publication: EditorialPublication,now=new Date()): string {
  const validation = validateEditorialPublication(publication,now);
  if (!validation.valid) throw new Error(validation.reason);
  if(publication.audience==='admin')return [`<b>${html(publication.title)}</b>`,...publication.sections.flatMap(s=>[s.heading?`<b>${html(s.heading)}</b>`:'',html(s.body)]),`🕒 ${formatEastAfricaTime(publication.generated_at,true)}`].filter(Boolean).join('\n');
  if(publication.content_type==='SESSION_BRIEF'&&publication.content_id.startsWith('channel-program:v1:weekend:'))
    return [`<b>${publication.content_id.endsWith(':FRIDAY_CLOSE')?'🌙':'📚'} ${html(publication.title)}</b>`,'',
      ...publication.sections.slice(0,3).map(section=>html(compactSubscriberText(section.body,40,300))),
      '',`🕒 ${formatEastAfricaTime(publication.generated_at,true)}`].join('\n');
  if(publication.content_type==='VIP_INVITATION'||publication.content_type==='EXECUTION_INVITATION'){
    const execution=publication.content_type==='EXECUTION_INVITATION';
    return [`<b>${execution?'🤖':'💎'} ${html(compactSubscriberText(publication.title,8,75))}</b>`,'',
      ...publication.sections.slice(0,3).map(section=>html(compactSubscriberText(section.body,32,260))), '',
      `<a href="${execution?EXECUTION_UPGRADE_LINK:VIP_UPGRADE_LINK}">${execution?'Explore execution &amp; set up your bot':'View VIP plans &amp; join'}</a>`,
      `🕒 ${formatEastAfricaTime(publication.generated_at,false)}`].join('\n');
  }
  // Grounded intelligence already selected complete, fact-bound claims. Keep their
  // conditions, negations and exact numeric values intact, including legacy claims.
  const intelligenceHeadings=new Set(['Observation','Interpretation','Watch next','Uncertainty']);
  if(publication.source_type==='APPROVED_INTELLIGENCE'&&publication.sections.some(s=>intelligenceHeadings.has(s.heading??''))){
    const rows=[`<b>🗞 ${html(compactSubscriberText(publication.title,8,75))}</b>`,''];
    for(const section of publication.sections){
      if(!intelligenceHeadings.has(section.heading??''))continue;
      if(section.heading==='Observation')rows.push(`• ${html(section.body)}`);
      else rows.push('',`${section.heading==='Interpretation'?'💡':section.heading==='Watch next'?'👀':'⚠️'} <b>${html(section.heading)}</b>`,html(section.body));
    }
    const source=subscriberSourceLink([...publication.source_ids,...publication.sections.filter(s=>s.heading==='Sources').map(s=>s.body)]);
    const evidence=publication.evidence_class==='RESEARCH'?'Historical research':publication.evidence_class==='FORWARD'?'Forward observations':'';
    rows.push('',[evidence,source,formatEastAfricaTime(publication.generated_at,false)].filter(Boolean).join(' · '),'Analysis only · no entry signal.');
    return rows.join('\n');
  }
  const icons:Partial<Record<EditorialContentType,string>>={MORNING_BRIEF:'🌅',NEWS_DIGEST:'📰',MARKET_WRAP:'🌙',EDUCATION:'📚',VIP_INVITATION:'💎',VERIFIED_RECAP:'🧾',DAILY_RECAP:'🧾',WEEKLY_RECAP:'🧾'};
  const takeaway=publication.sections.find(s=>/takeaway|what to watch|next step/i.test(s.heading??''));
  const observations=publication.sections.filter(s=>s!==takeaway&&compactSubscriberText(s.body)).slice(0,3);
  const source=subscriberSourceLink([...publication.source_ids,...publication.sections.map(s=>s.body)]);
  const evidence={LIVE:'Current recorded sources',FORWARD:'Forward observations',RESEARCH:'Historical research'}[publication.evidence_class];
  return [
    `<b>${icons[publication.content_type]??'🗞'} ${html(compactSubscriberText(publication.title,8,75))}</b>`,
    ...observations.map(s=>`• ${s.heading?html(compactSubscriberText(s.heading,3,35))+': ':''}${html(compactSubscriberText(s.body,16,155))}`),
    takeaway?`💡 ${html(compactSubscriberText(takeaway.body,17,170))}`:'',
    `${evidence}${source?' · '+source:''}`,
    `🕒 ${formatEastAfricaTime(publication.generated_at,false)}`,
  ].filter(Boolean).join('\n');
}

export interface CanonicalSignalPresentation {
  signal_id: string; market: string; symbol: string; direction: string; occurred_at: string;
  paper_policy?: typeof CRYPTO_VIP_SOURCE_POLICY; management_policy?: typeof CRYPTO_VIP_SOURCE_POLICY; expires_at?: string; entry_low?: number; entry_high?: number; stop_loss?: number; targets?: readonly number[];
  risk_reward?: number; strategy?: string; grade?: string; confidence?: number; session?: string; exchange?: string; track?: string; timeframe?: string;
}

export function marketLabel(market: string, symbol = ""): string {
  const value = market.toLowerCase();
  if (value === "metals" || /^(XAU|XAG)/i.test(symbol)) return "GOLD / METALS";
  if (value === "forex" || value === "fx") return "FOREX";
  if (value === "crypto") return "CRYPTO";
  return market.toUpperCase();
}

export function renderCanonicalVipSignal(signal: CanonicalSignalPresentation): string {
  assertVipStrategy(signal.strategy);
  const buy=/^(buy|long)$/i.test(signal.direction);
  const entry=buy?signal.entry_high??signal.entry_low:signal.entry_low??signal.entry_high;
  const stop=signal.stop_loss,targets=signal.targets??[];
  if(entry==null||stop==null||!targets.length||![entry,stop,...targets].every(Number.isFinite))throw Error('VIP_PLAN_GEOMETRY_REQUIRED');
  const risk=(entry-stop)*(buy?1:-1);
  if(risk<=0||targets.some(t=>(t-entry)*(buy?1:-1)<=0))throw Error('VIP_PLAN_GEOMETRY_REQUIRED');
  const price=(n:number)=>`<b>${formatInstrumentPrice(n,signal.market,signal.symbol)}</b>`;
  const levels=[...new Set(targets)];
  if (levels.some((v,i)=>i>0&&(v-levels[i-1])*(buy?1:-1)<=0)) throw Error('VIP_PLAN_GEOMETRY_REQUIRED');
  const paperPreview=signal.paper_policy===CRYPTO_VIP_SOURCE_POLICY;
  if(paperPreview && signal.market!=='crypto')throw Error('VIP_PLAN_GEOMETRY_REQUIRED');
  const low=signal.entry_low??entry,high=signal.entry_high??entry;
  if(!/^(buy|long|sell|short)$/i.test(signal.direction)||![low,high].every(v=>Number.isFinite(v)&&v>0)||low>high)throw Error('VIP_PLAN_GEOMETRY_REQUIRED');
  const rows=[`<b>${paperPreview?'🧪':buy?'🟢':'🔴'} ${html(subscriberSymbol(signal.symbol))} — ${buy?'BUY':'SELL'}</b>`,
    paperPreview?'PAPER PREVIEW · no execution confirmed':`✅ CONFIRMED${signal.track?' · '+html(signal.track):''}${signal.timeframe?' · '+html(signal.timeframe):''}`,'',
    `📍 Entry: ${price(low)}${low!==high?' – '+price(high):''}`,
    `🛑 SL: ${price(stop)}`,
    ...levels.slice(0,2).map((v,i)=>`🎯 ${levels.length===1?'Target':`TP${i+1}`}: ${price(v)}${levels.length===1?' · full target':''}`),
    '',...(signal.expires_at?[`⏳ Entry until ${formatEastAfricaTime(signal.expires_at,true)}`]:[]),
    ...((signal.management_policy===CRYPTO_VIP_SOURCE_POLICY||paperPreview) && levels.length>1?['Plan: 50% at TP1; runner stop to entry after TP1.']:[]),
    `<i>${signal.exchange?html(subscriberSourceLabel(signal.exchange))+' · ':''}${formatEastAfricaTime(signal.occurred_at,false)}</i>`,
    paperPreview?'Price reference only.':'Skip a missed entry.'
  ];
  return rows.join('\n');
}

export interface AuthoritativeOutcome { signal_id: string; market: string; strategy?: string; status: "OPEN" | "WIN" | "LOSS" | "BREAK_EVEN" | "CANCELLED"; realized_r?: number; evidence_class: EvidenceClass; symbol?: string; }
export interface Recap { evidence_class: EvidenceClass; signals: number; closed: number; open: number; wins: number; losses: number; break_even: number; net_closed_r: number; market_breakdown: Record<string, number>; strategy_breakdown: Record<string, number>; best?: AuthoritativeOutcome; worst?: AuthoritativeOutcome; profit_factor?: number; }

export function calculateRecap(records: readonly AuthoritativeOutcome[], evidenceClass: EvidenceClass): Recap {
  const scoped = records.filter((r) => r.evidence_class === evidenceClass);
  const closed = scoped.filter((r) => r.status === "WIN" || r.status === "LOSS" || r.status === "BREAK_EVEN");
  const withR = closed.filter((r) => Number.isFinite(r.realized_r));
  const sum = (xs: AuthoritativeOutcome[]) => xs.reduce((n, r) => n + (r.realized_r ?? 0), 0);
  const gains = sum(withR.filter((r) => (r.realized_r ?? 0) > 0)); const lossesR = Math.abs(sum(withR.filter((r) => (r.realized_r ?? 0) < 0)));
  const breakdown = (key: "market" | "strategy") => Object.fromEntries([...new Set(scoped.map((r) => r[key] || "Unclassified"))].map((v) => [v, sum(withR.filter((r) => (r[key] || "Unclassified") === v))]));
  const ordered = [...withR].sort((a, b) => (a.realized_r ?? 0) - (b.realized_r ?? 0));
  return { evidence_class: evidenceClass, signals: scoped.length, closed: closed.length, open: scoped.filter((r) => r.status === "OPEN").length, wins: scoped.filter((r) => r.status === "WIN").length, losses: scoped.filter((r) => r.status === "LOSS").length, break_even: scoped.filter((r) => r.status === "BREAK_EVEN").length, net_closed_r: sum(withR), market_breakdown: breakdown("market"), strategy_breakdown: breakdown("strategy"), best: ordered.at(-1), worst: ordered.at(0), profit_factor: lossesR > 0 ? gains / lossesR : undefined };
}

export function isAudienceChannel(channel: TelegramChannelKey): channel is ProductAudience { return channel === "admin" || channel === "free" || channel === "vip"; }
