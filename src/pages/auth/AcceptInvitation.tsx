import {useEffect,useState,useSyncExternalStore,type FormEvent} from 'react';
import {Link,useLocation,useNavigate} from 'react-router-dom';
import {acceptCustomerInvitation,hasCustomerInvitation,subscribeCustomerInvitation} from '../../lib/customerInvitation';
import {isSupabaseClientEnabled,supabase} from '../../lib/supabase';

const field='mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2.5 text-sm text-white';
export default function AcceptInvitation() {
  const invitation=useSyncExternalStore(subscribeCustomerInvitation,hasCustomerInvitation,()=>false);
  const {pathname,search,hash}=useLocation(),navigate=useNavigate();
  const [checking,setChecking]=useState(true),[password,setPassword]=useState(''),[confirmation,setConfirmation]=useState(''),[busy,setBusy]=useState(false),[done,setDone]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    let alive=true;
    void(async()=>{
      try{if(isSupabaseClientEnabled)await supabase.auth.getSession();}catch{/* Invalid links remain blocked. */}
      await new Promise(resolve=>setTimeout(resolve,0));
      if(!alive)return;
      if(search||hash)navigate({pathname,search:'',hash:''},{replace:true});
      setChecking(false);
    })();
    return()=>{alive=false;};
  },[pathname,search,hash,navigate]);
  async function submit(event:FormEvent){
    event.preventDefault();setError('');
    if(password.length<8){setError('Use at least 8 characters for your password.');return;}
    if(password!==confirmation){setError('Your passwords do not match.');return;}
    setBusy(true);const result=await acceptCustomerInvitation(password);setBusy(false);
    if(result==='updated'){setPassword('');setConfirmation('');setDone(true);}
    else if(result==='unavailable')setError('Your password could not be saved. Try a different password, or contact support if the link has expired.');
  }
  return <main className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 py-8"><section className="w-full max-w-md space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
    <Link to="/" className="inline-block font-bold text-blue-300">HashiBot</Link><h1 className="text-xl font-bold">Complete your customer invitation</h1>
    {error&&<p role="alert" className="text-sm text-amber-200">{error}</p>}
    {done?<div role="status" className="space-y-3 text-sm"><h2 className="font-semibold">Your password is ready</h2><p>Sign in to your customer account. Payment approval and Telegram linking are separate onboarding steps.</p><Link to="/login?returnTo=%2Fapp%2Fbilling" className="inline-block rounded-lg bg-blue-600 px-4 py-2">Sign in to your account</Link></div>:checking?<p role="status">Checking your invitation…</p>:!invitation?<div role="alert" className="space-y-3 text-sm text-zinc-300"><p>This invitation is missing, invalid or expired. Open the latest invitation email. If you already accepted it, sign in or use password recovery.</p><Link to="/forgot-password" className="inline-block text-blue-300 underline">Recover your account</Link></div>:<>
      <p className="text-sm leading-6 text-zinc-400">Your email link confirms this customer account. Choose your own password; do not share it with the owner or support. This invitation does not grant paid access or an administrator role.</p>
      <form onSubmit={event=>void submit(event)} className="space-y-4"><label className="block text-sm">Choose your password<input type="password" autoComplete="new-password" required minLength={8} value={password} onChange={event=>setPassword(event.target.value)} className={field}/></label><label className="block text-sm">Confirm your password<input type="password" autoComplete="new-password" required minLength={8} value={confirmation} onChange={event=>setConfirmation(event.target.value)} className={field}/></label><button disabled={busy} className="w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold disabled:opacity-50">{busy?'Saving password…':'Set my password'}</button></form>
    </>}
    <Link to="/login" className="inline-block text-sm text-zinc-400">Back to sign in</Link>
  </section></main>;
}
