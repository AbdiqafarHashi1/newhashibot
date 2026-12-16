type Result<T> = {data: T; error: unknown};
export type InviteDatabase = {
  auth: {
    getUser(token: string): Promise<Result<{user: {id: string} | null}>>;
    admin: {inviteUserByEmail(email: string, options: {data: {full_name: string; hashibot_application: 'fresh-launch-v1'}; redirectTo: string}): Promise<Result<{user: {id: string} | null}>>};
  };
  from(table: string): {select(columns: string): {eq(column: string, value: string): {maybeSingle(): PromiseLike<Result<{id: string; role: string} | null>>}}};
  rpc(name: string, args: Record<string, unknown>): PromiseLike<Result<Record<string, unknown> | null>>;
};
const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Apikey, X-Client-Info'};
const reply = (state: string, status = 200) => new Response(JSON.stringify({state}), {status, headers: {...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store'}});

export async function handleAdminCustomerInvite(req: Request, db: InviteDatabase, appOrigin?: string): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});
  if (req.method !== 'POST') return reply('METHOD_NOT_ALLOWED', 405);
  const token = req.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return reply('SIGN_IN_REQUIRED', 401);
  try {
    const verified = await db.auth.getUser(token);
    if (verified.error || !verified.data.user) return reply('SIGN_IN_REQUIRED', 401);
    const profile = await db.from('hashibot_profiles').select('id,role').eq('id', verified.data.user.id).maybeSingle();
    if (profile.error || profile.data?.id !== verified.data.user.id || profile.data.role !== 'admin') return reply('ADMIN_REQUIRED', 403);
    let origin: URL;
    try { origin = new URL(appOrigin ?? ''); } catch { return reply('INVITATION_SETUP_REQUIRED', 503); }
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') return reply('INVITATION_SETUP_REQUIRED', 503);
    const raw = await req.text();
    if (raw.length > 2048) return reply('CUSTOMER_DETAILS_REQUIRED', 422);
    let input: Record<string, unknown>;
    try { input = JSON.parse(raw); } catch { return reply('CUSTOMER_DETAILS_REQUIRED', 422); }
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['email', 'full_name'].includes(key))) return reply('CUSTOMER_DETAILS_REQUIRED', 422);
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    const name = typeof input.full_name === 'string' ? input.full_name.trim() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 2 || name.length > 100 || /[\r\n\u0000-\u001f]/.test(name)) return reply('CUSTOMER_DETAILS_REQUIRED', 422);
    const reserved = await db.rpc('reserve_assisted_customer_invite', {p_actor: verified.data.user.id, p_email: email, p_name: name});
    if (reserved.error || !reserved.data) return reply('INVITATION_UNAVAILABLE', 409);
    if (reserved.data.state === 'LEGACY_IDENTITY_NOT_ENROLLED') return reply('LEGACY_IDENTITY_NOT_ENROLLED', 409);
    if (['ALREADY_REGISTERED', 'AWAITING_CONFIRMATION', 'INVITATION_PENDING'].includes(String(reserved.data.state))) return reply(String(reserved.data.state));
    if (reserved.data.state !== 'RESERVED' || typeof reserved.data.invitation_id !== 'string') return reply('INVITATION_UNAVAILABLE', 503);
    const id = reserved.data.invitation_id;
    // Deliberately no password, email_confirm, role, app_metadata, custom token,
    // or caller-selected redirect. Auth sends the one-time confirmation link.
    const invitation = await db.auth.admin.inviteUserByEmail(email, {data: {full_name: name, hashibot_application: 'fresh-launch-v1'}, redirectTo: new URL('/accept-invitation', origin).href});
    const success = !invitation.error && Boolean(invitation.data.user?.id);
    const receipt = await db.rpc('complete_assisted_customer_invite', {p_id: id, p_customer_id: success ? invitation.data.user!.id : null, p_success: success});
    if (receipt.error || receipt.data?.state !== (success ? 'INVITED' : 'UNAVAILABLE')) return reply('INVITATION_UNCONFIRMED', 503);
    return reply(success ? 'INVITED' : 'INVITATION_UNAVAILABLE', success ? 200 : 503);
  } catch {
    // An ambiguous send keeps its reservation. Never automatically resend.
    return reply('INVITATION_UNCONFIRMED', 503);
  }
}
