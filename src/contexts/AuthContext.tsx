import { createContext, useContext, useEffect, useState, useRef, ReactNode } from 'react';
import { User, Session, AuthChangeEvent } from '@supabase/supabase-js';
import { isSupabaseClientEnabled, supabase, supabaseClientConfig, supabaseConfigErrorMessage } from '../lib/supabase';
import { getSupabaseClientConfig } from '../lib/supabaseEnv';
import { Profile } from '../lib/types';
import { authPath, safeReturnTo } from '../lib/authJourney';
import '../lib/passwordRecovery';
import '../lib/customerInvitation';

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  lastKnownProfile: Profile | null;
  profileError: string | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<AuthActionResult>;
  signUp: (email: string, password: string, fullName: string, returnTo?: string) => Promise<AuthActionResult>;
  signOut: () => Promise<void>;
  isAdmin: boolean;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface SafeAuthError extends Error {
  status?: number | string;
  code?: string;
  causeMessage?: string;
}

interface AuthActionResult {
  error: SafeAuthError | null;
  profileError?: string | null;
  confirmationRequired?: boolean;
  usedSameSelectedClient?: boolean;
}

function getStringProperty(value: unknown, property: string): string | undefined {
  if (!value || typeof value !== 'object' || !(property in value)) return undefined;
  const propertyValue = (value as Record<string, unknown>)[property];
  if (typeof propertyValue === 'string') return propertyValue;
  if (typeof propertyValue === 'number') return String(propertyValue);
  return undefined;
}

function toSafeAuthError(error: unknown, fallbackMessage = 'Supabase auth failed'): SafeAuthError {
  const source = error instanceof Error ? error : new Error(error ? String(error) : fallbackMessage);
  const safeError = new Error(source.message || fallbackMessage) as SafeAuthError;
  safeError.name = source.name || 'Error';
  safeError.status = getStringProperty(error, 'status');
  safeError.code = getStringProperty(error, 'code');
  const causeValue = error instanceof Error && 'cause' in error
    ? (error as Error & { cause?: unknown }).cause
    : undefined;
  safeError.causeMessage = causeValue instanceof Error
    ? causeValue.message
    : getStringProperty(error, 'cause');
  return safeError;
}


async function fetchHashibotProfile(user: User): Promise<{ profile: Profile | null; error: string | null }> {
  if (!isSupabaseClientEnabled) return { profile:null,error:supabaseConfigErrorMessage??'Account service is unavailable.' };
  const controller=new AbortController();
  const timer=window.setTimeout(()=>controller.abort(),8000);
  try {
    const result=await supabase.from('hashibot_profiles').select('id,email,full_name,role,created_at').eq('id',user.id).abortSignal(controller.signal).maybeSingle();
    if(result.error)throw result.error;
    if(result.data){
      if(result.data.id!==user.id||typeof result.data.role!=='string')throw Error('PROFILE_IDENTITY_INVALID');
      return {profile:result.data as Profile,error:null};
    }
    // Auth belongs to a shared project. Signing in must never enroll an old or
    // unrelated identity in HashiBot or restore its previous customer access.
    return {profile:null,error:'This login does not have a HashiBot account for the new launch.'};
  } catch { return {profile:null,error:'Your account profile could not be verified. Please try again.'}; }
  finally {window.clearTimeout(timer);}
}

export function AuthProvider({children}:{children:ReactNode}) {
  const [user,setUser]=useState<User|null>(null);
  const [session,setSession]=useState<Session|null>(null);
  const [profile,setProfile]=useState<Profile|null>(null);
  const [profileError,setProfileError]=useState<string|null>(null);
  const [loading,setLoading]=useState(true);
  const generation=useRef(0);
  const currentUser=useRef<User|null>(null);

  async function loadSession(next:Session|null) {
    const run=++generation.current;
    currentUser.current=next?.user??null;
    setSession(next);setUser(next?.user??null);setProfile(null);setProfileError(null);
    if(!next?.user){setLoading(false);return;}
    setLoading(true);
    const result=await fetchHashibotProfile(next.user);
    if(run!==generation.current||currentUser.current?.id!==next.user.id)return;
    setProfile(result.profile);setProfileError(result.error);setLoading(false);
  }
  async function refreshProfile() {
    const owner=currentUser.current;
    if(!owner)return;
    const run=++generation.current;
    setProfile(null);setProfileError(null);setLoading(true);
    const result=await fetchHashibotProfile(owner);
    if(run!==generation.current||currentUser.current?.id!==owner.id)return;
    setProfile(result.profile);setProfileError(result.error);setLoading(false);
  }
  useEffect(()=>{
    try { localStorage.removeItem('hashibot_admin_bypass'); } catch { /* Storage does not establish authority. */ }
    try { sessionStorage.removeItem('hashibot.owner-preview.v1'); } catch { /* Email auth can still use its active session. */ }
    if(!isSupabaseClientEnabled){setProfileError(supabaseConfigErrorMessage);setLoading(false);return;}
    let alive=true;
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event:AuthChangeEvent,next:Session|null)=>{
      // Defer SDK calls outside the auth callback lock. Invalidate old role immediately.
      const run=++generation.current;currentUser.current=next?.user??null;
      setSession(next);setUser(next?.user??null);setProfile(null);setProfileError(null);setLoading(Boolean(next?.user));
      window.setTimeout(()=>{if(alive&&run===generation.current)void loadSession(next);},0);
    });
    const timer=window.setTimeout(()=>{if(alive&&!currentUser.current)setLoading(false);},8000);
    return()=>{alive=false;generation.current++;subscription.unsubscribe();window.clearTimeout(timer);};
  },[]);

  async function signIn(email:string,password:string):Promise<AuthActionResult>{
    const config=getSupabaseClientConfig();
    if(!config.hasValidConfig)return {error:toSafeAuthError(new Error(config.frontendEnvError??'Account service is unavailable.')),usedSameSelectedClient:false};
    try{
      const {data,error}=await supabase.auth.signInWithPassword({email:email.trim(),password});
      if(error)return {error:toSafeAuthError(error),usedSameSelectedClient:true};
      if(!data.session)return {error:toSafeAuthError(new Error('Sign in did not establish a session.'))};
      await loadSession(data.session);
      return {error:null,usedSameSelectedClient:supabaseClientConfig.supabaseUrl===config.supabaseUrl};
    }catch(error){return {error:toSafeAuthError(error)};}
  }
  async function signUp(email:string,password:string,fullName:string,returnTo='/pricing#pricing-plans'):Promise<AuthActionResult>{
    const config=getSupabaseClientConfig();
    if(!config.hasValidConfig)return {error:toSafeAuthError(new Error(config.frontendEnvError??'Account service is unavailable.'))};
    const safeReturn=safeReturnTo(returnTo,'/pricing#pricing-plans');
    try{
      const {data,error}=await supabase.auth.signUp({email:email.trim(),password,options:{data:{full_name:fullName.trim(),hashibot_application:'fresh-launch-v1'},emailRedirectTo:window.location.origin+authPath('login',safeReturn)}});
      if(error)return {error:toSafeAuthError(error)};
      if(data.session)await loadSession(data.session);
      return {error:null,confirmationRequired:!data.session};
    }catch(error){return {error:toSafeAuthError(error)};}
  }
  async function signOut(){
    generation.current++;currentUser.current=null;
    setUser(null);setSession(null);setProfile(null);setProfileError(null);setLoading(false);
    if(isSupabaseClientEnabled)await supabase.auth.signOut({scope:'local'});
  }
  return <AuthContext.Provider value={{user,session,profile,lastKnownProfile:null,profileError,loading,signIn,signUp,signOut,refreshProfile,isAdmin:Boolean(user&&profile?.id===user.id&&profile.role==='admin'&&!profileError)}}>{children}</AuthContext.Provider>;
}
export function useAuth(){const context=useContext(AuthContext);if(!context)throw Error('useAuth must be used within AuthProvider');return context;}
