import {useState} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from '../../contexts/AuthContext';
import {supabase} from '../../lib/supabase';
import {ShieldCheck} from 'lucide-react';

export default function AdminSetup(){
 const {user,isAdmin,loading,refreshProfile}=useAuth();
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 async function activate(){
  if(busy||!user)return;
  setBusy(true);setNotice('');
  try{
   const {data,error}=await supabase.functions.invoke('admin-bootstrap',{body:{}});
   if(error||!['OWNER_ACTIVATED','ALREADY_ADMIN'].includes(data?.state))throw Error('Owner access is not approved for this account. Ask the owner to confirm your administrator setup.');
   await refreshProfile();setNotice('Owner access was confirmed. You can open the Command Center.');
  }catch(e){setNotice(e instanceof Error?e.message:'Owner access could not be confirmed.');}
  finally{setBusy(false);}
 }
 return <main className="flex min-h-screen items-center justify-center bg-zinc-950 p-6"><section className="w-full max-w-lg space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:p-8">
  <ShieldCheck className="text-blue-300" size={32}/><h1 className="text-2xl font-bold">Administrator access</h1>
  <p className="text-sm leading-6 text-zinc-400">Create and verify your HashiBot account first. Administrator access is assigned to the approved owner account. Customer signup does not grant an administrator role.</p>
  {loading?<p role="status">Checking your account…</p>:!user?<div className="flex flex-wrap gap-3"><Link className="rounded-lg bg-blue-600 px-4 py-2" to="/login?returnTo=%2Fadmin%2Fsetup">Sign in</Link><Link className="rounded-lg border border-zinc-700 px-4 py-2" to="/register?returnTo=%2Fadmin%2Fsetup">Create account</Link></div>:isAdmin?<Link className="inline-flex rounded-lg bg-blue-600 px-4 py-2" to="/admin/launch">Open Command Center</Link>:<><p className="text-sm text-zinc-300">Signed in as {user.email}</p><button disabled={busy} onClick={()=>void activate()} className="rounded-lg bg-blue-600 px-4 py-2 disabled:opacity-40">{busy?'Checking owner approval…':'Activate approved owner access'}</button><p className="text-xs text-zinc-400">This works only after the owner identity is configured securely during service setup. Existing administrator accounts sign in normally.</p></>}
  {notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}<Link className="block text-sm text-blue-300" to="/">Return to HashiBot</Link>
 </section></main>;
}
