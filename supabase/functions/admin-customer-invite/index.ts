import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {handleAdminCustomerInvite, type InviteDatabase} from '../_shared/admin-customer-invite.ts';

Deno.serve((req: Request) => {
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', {
    auth: {persistSession: false, autoRefreshToken: false},
    global: {fetch: (input, init) => fetch(input, {...init, signal: AbortSignal.timeout(20_000)})},
  });
  return handleAdminCustomerInvite(req, db as unknown as InviteDatabase, Deno.env.get('PUBLIC_APP_ORIGIN'));
});
