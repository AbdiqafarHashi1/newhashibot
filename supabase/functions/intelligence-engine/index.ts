import {dueIntelligenceKinds,settleIntelligenceMarkets,intelligenceAcquisitionTime} from "../_shared/intelligence-schedule.ts";
import {deliverIntelligenceOutput} from "../_shared/intelligence-delivery.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { generateIntelligence,generateForexIntelligence, storeIntelligenceEvent } from "../_shared/intelligence-engine.ts";
import { routeTelegramEvent } from "../_shared/telegram-router.ts";
import { authJsonResponse, authorizeInternalOrAdmin } from "../_shared/internal-auth.ts";
import { professionalSignalProgramEnabled, runScheduledEducation } from '../_shared/professional-signal-program.ts';
import {generateIntelligenceWhenAllowed} from '../_shared/telegram-content-policy.ts';
import {signalConnectionInspection} from '../_shared/signal-connection-inspection.ts';
import {runScheduledChannelProgram} from '../_shared/signal-channel-program.ts';
import {isForexWeekendClosed} from '../_shared/forex-market-session.ts';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-scanner-cron-secret, x-hashibot-cron-token",
};

type ContentKind = "morning_brief" | "news_digest" | "watchlist_pattern_update" | "market_wrap";

function isContentKind(value: unknown): value is ContentKind {
  return ["morning_brief", "news_digest", "watchlist_pattern_update", "market_wrap"].includes(String(value));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== 'POST') return new Response(JSON.stringify({error:'METHOD_NOT_ALLOWED'}), {status:405,headers:{...corsHeaders,'Content-Type':'application/json'}});
  const supabase = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");

  const auth = await authorizeInternalOrAdmin(req, supabase);
  if (auth.ok === false) return authJsonResponse(auth, corsHeaders);

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const inspection = await signalConnectionInspection(supabase, body, key=>Deno.env.get(key));
  if (inspection) return new Response(JSON.stringify(inspection), {status:inspection.success?200:503,headers:{...corsHeaders,'Content-Type':'application/json'}});
  if (body.action != null && body.action !== 'scheduled' && body.action !== 'generate' && body.action !== 'channel_program_launch')
    return new Response(JSON.stringify({error:'UNKNOWN_ACTION'}),{status:400,headers:{...corsHeaders,'Content-Type':'application/json'}});
  try {
    const now = Date.now();
    if(body.action==='channel_program_launch')return new Response(JSON.stringify({success:true,...await runScheduledChannelProgram(supabase,new Date(now),true)}),{headers:{...corsHeaders,'Content-Type':'application/json'}});
    if (body.action === "scheduled") {
      if (!await professionalSignalProgramEnabled(supabase)) return new Response(JSON.stringify({success:true,state:'EDITORIAL_PROGRAM_PAUSED',results:[]}),{headers:{...corsHeaders,'Content-Type':'application/json'}});
      const education = await runScheduledEducation(supabase, new Date(now));
      const channelProgram = await runScheduledChannelProgram(supabase, new Date(now));
      const results=[];
      for(const kind of dueIntelligenceKinds(new Date(now))) {
        // Both markets share the pass clock; a source failure in one cannot erase the other's receipt.
        const markets = await settleIntelligenceMarkets(now,async (market,time) => {
          if(isForexWeekendClosed(market,now))return {kind,market,state:'MARKET_CLOSED',reason:'FOREX_WEEKEND_MARKET_CLOSED'};
          const output = await generateIntelligenceWhenAllowed(supabase,{market,kind,at:new Date(now)},()=>{
            const acquired=intelligenceAcquisitionTime(time.requestAt);
            return market === 'forex' ? generateForexIntelligence(supabase,kind,acquired.now,{requestAt:acquired.requestAt})
              : generateIntelligence(supabase,kind,acquired);
          });
          if(!output)return {kind,market,state:'SUPPRESSED',reason:'TELEGRAM_CONTENT_MUTED'};
          await storeIntelligenceEvent(supabase,output);
          return {kind,market,analysis:output.metadata.analysis,...await deliverIntelligenceOutput(output,{route:event=>routeTelegramEvent(supabase,event)})};
        });
        for (const [index, result] of markets.entries()) {
          if (result.status === 'fulfilled') results.push(result.value);
          else {
            const market = index === 0 ? 'crypto' : 'forex';
            const reason = result.reason instanceof Error && /^[A-Z0-9_]+$/.test(result.reason.message)
              ? result.reason.message : 'INTELLIGENCE_GENERATION_UNAVAILABLE';
            await routeTelegramEvent(supabase,{event_id:`intelligence-held:${market}:${kind}:${Math.floor(now/3600000)}`,
              event_type:'admin_intelligence_engine_failure',text:`HashiBot AI analysis held · ${market} · ${kind}\n${reason}`,
              channels:['admin'],source:'intelligence-engine',dedupe:true});
            results.push({kind,market,state:'HELD',reason});
          }
        }
      }
      return new Response(JSON.stringify({success:true,timezone:"Africa/Nairobi",education,channelProgram,results}),{headers:{...corsHeaders,"Content-Type":"application/json"}});
    }
    const kind = isContentKind(body.kind) ? body.kind : "morning_brief";
    if(body.market==='forex'&&isForexWeekendClosed('forex',now))return new Response(JSON.stringify({success:true,state:'MARKET_CLOSED',reason:'FOREX_WEEKEND_MARKET_CLOSED'}),{headers:{...corsHeaders,'Content-Type':'application/json'}});
    const output = await generateIntelligenceWhenAllowed(supabase,{market:body.market==='forex'?'forex':'crypto',kind,at:new Date(now)},()=>body.market==='forex'?generateForexIntelligence(supabase,kind,now):generateIntelligence(supabase,kind,{now}));
    if(!output)return new Response(JSON.stringify({success:true,state:'SUPPRESSED',reason:'TELEGRAM_CONTENT_MUTED'}),{headers:{...corsHeaders,'Content-Type':'application/json'}});
    await storeIntelligenceEvent(supabase, output);
    const delivery = await deliverIntelligenceOutput(output,{route:event=>routeTelegramEvent(supabase,event)});
    return new Response(JSON.stringify({ success: true, output, ...delivery }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e) {
    const error = e instanceof Error ? e.message : "unknown";
    await routeTelegramEvent(supabase, {
      event_id: `intelligence-engine-failure:${Date.now()}`,
      event_type: "admin_intelligence_engine_failure",
      text: `HashiBot Intelligence Engine failure\nData source: unavailable\nFreshness: ${new Date().toISOString()}\nError: ${error}`,
      source: "intelligence-engine",
      channels: ["admin"],
      dedupe: false,
    });
    return new Response(JSON.stringify({ success: false, error }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
