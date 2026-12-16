import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

const Spinner = () => <div className="min-h-screen bg-zinc-950 flex items-center justify-center"><div aria-label="Checking your account" className="h-6 w-6 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" /></div>;

export function RequireAuth({children}:{children:JSX.Element}) {
  const {user,profile,profileError,loading,refreshProfile,signOut}=useAuth();
  const location=useLocation();
  if(loading)return <Spinner/>;
  if(!user)return <Navigate to="/login" state={{from:location}} replace/>;
  if(profileError||!profile||profile.id!==user.id)return <main className="min-h-screen bg-zinc-950 flex items-center justify-center p-6"><section role="alert" className="max-w-md space-y-4 text-center"><h1 className="text-xl font-semibold">HashiBot account required</h1><p className="text-sm text-zinc-400">{profileError||'We could not verify your HashiBot account.'}</p><button onClick={()=>void refreshProfile()} className="rounded-lg bg-blue-600 px-4 py-2">Check account again</button><button onClick={()=>void signOut()} className="block w-full text-sm text-blue-300">Use another account</button><a className="block text-sm text-blue-300" href="/">Back to HashiBot</a></section></main>;
  return children;
}

export function RequireAdmin({children}:{children:JSX.Element}) {
  const {user,profile,profileError,loading,refreshProfile}=useAuth();
  const location=useLocation();
  if(loading)return <Spinner/>;
  if(!user)return <Navigate to="/login" state={{from:location}} replace/>;
  // Only a fresh, authenticated profile read for this exact user establishes UI authority.
  // Browser storage, user metadata and a previous profile never grant administrator access.
  if(profileError||!profile||profile.id!==user.id)return <main className="min-h-screen bg-zinc-950 flex items-center justify-center p-6"><section role="alert" className="max-w-md space-y-4 text-center"><h1 className="text-xl font-semibold">Administrator access could not be verified</h1><p className="text-sm text-zinc-400">We could not confirm your current account role. Try again when the account service is available.</p><button onClick={()=>void refreshProfile()} className="rounded-lg bg-blue-600 px-4 py-2">Check access again</button><a className="block text-sm text-blue-300" href="/app/dashboard">Open my dashboard</a></section></main>;
  if(profile.role!=='admin')return <Navigate to="/app/dashboard" replace/>;
  return children;
}
