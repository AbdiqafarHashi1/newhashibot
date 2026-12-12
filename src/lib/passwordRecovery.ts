import type { Session } from '@supabase/supabase-js';
import { isSupabaseClientEnabled, supabase } from './supabase';

type RecoverySession = { userId: string; accessToken: string; expiresAt: number };
let recovery: RecoverySession | null = null;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function remember(session: Session | null) {
  if (expiryTimer) clearTimeout(expiryTimer);
  const expiresAt = Number(session?.expires_at) * 1000;
  recovery = session?.user.id && session.access_token && Number.isFinite(expiresAt) && expiresAt > Date.now()
    ? { userId: session.user.id, accessToken: session.access_token, expiresAt } : null;
  if (recovery) expiryTimer = setTimeout(() => remember(null), recovery.expiresAt - Date.now());
  for (const listener of listeners) listener();
}

// Register during module initialization, before lazy routes can miss the redirect
// event. This synchronous callback makes no SDK calls while the auth lock is held.
if (isSupabaseClientEnabled) supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') remember(session);
  else if (!session || event === 'SIGNED_IN' || recovery && session.user.id !== recovery.userId) remember(null);
  else if (event === 'TOKEN_REFRESHED' && recovery) remember(session);
});

export const hasPasswordRecoverySession = () => recovery !== null;
export function subscribePasswordRecovery(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function updateRecoveredPassword(password: string): Promise<'updated' | 'invalid' | 'unavailable'> {
  const proof = recovery;
  if (!isSupabaseClientEnabled || !proof || proof.expiresAt <= Date.now()) { remember(null); return 'invalid'; }
  try {
    // An existing login or URL flag alone is never recovery authority. Validate
    // the recovered token with Auth, then ensure it is still the active session.
    const verified = await supabase.auth.getUser(proof.accessToken);
    if (verified.error) {
      if ([401, 403].includes(verified.error.status ?? 0)) { remember(null); return 'invalid'; }
      return 'unavailable';
    }
    const current = await supabase.auth.getSession();
    if (current.error || recovery !== proof || verified.data.user?.id !== proof.userId ||
        current.data.session?.user.id !== proof.userId || current.data.session.access_token !== proof.accessToken) {
      remember(null); return 'invalid';
    }
    const updated = await supabase.auth.updateUser({ password });
    if (updated.error) {
      if ([401, 403].includes(updated.error.status ?? 0)) { remember(null); return 'invalid'; }
      return 'unavailable';
    }
    if (updated.data.user?.id !== proof.userId) { remember(null); return 'invalid'; }
    remember(null);
    // End only this browser's recovery session. No account role is changed.
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
    return 'updated';
  } catch { return 'unavailable'; }
}
