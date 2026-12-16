import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { verifyAdminIdentity } from "../_shared/verified-admin.ts";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, Cache-Control",
  "Content-Type": "application/json",
  "Cache-Control": "no-store, max-age=0",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

// Compatibility endpoint for the restored operator report. Scheduled-worker
// secrets do not confer access to fleet-wide reporting. The gateway also keeps
// JWT verification enabled; only a verified administrator or service key enters.
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "GET" && req.method !== "POST") return reply({ success: false, error: "METHOD_NOT_ALLOWED" }, 405);
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !serviceRole) return reply({ success: false, error: "RUNTIME_REPORT_UNAVAILABLE" }, 503);

  const db = createClient(url, serviceRole, { auth: { persistSession: false } });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return reply({ success: false, error: "Unauthorized" }, 401);
  try {
    if (token !== serviceRole) {
      const auth = await verifyAdminIdentity(token, {
        async userForToken(value) {
          const { data: { user }, error } = await db.auth.getUser(value);
          return error ? null : user;
        },
        async roleForUser(id) {
          const { data, error } = await db.from("hashibot_profiles").select("role").eq("id", id).maybeSingle();
          return error ? null : data?.role ?? null;
        },
      });
      if (!auth.ok) return reply({ success: false, error: auth.error }, auth.status);
    }

    const { data, error } = await db.rpc("runtime_truth_function");
    const truth = Array.isArray(data) ? data[0] : data;
    if (error || !truth) return reply({ success: false, error: "RUNTIME_REPORT_UNAVAILABLE" }, 503);
    return reply({ success: true, truth, fetched_at: new Date().toISOString(), cache: "bypassed" });
  } catch {
    return reply({ success: false, error: "RUNTIME_REPORT_UNAVAILABLE" }, 503);
  }
});
