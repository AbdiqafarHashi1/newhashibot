import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export function PasswordField({ id, value, onChange, isNew = false }: { id: string; value: string; onChange: (value: string) => void; isNew?: boolean }) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return <div>
    <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-zinc-300">Password</label>
    <div className="relative">
      <input id={id} name="password" autoComplete={isNew ? 'new-password' : 'current-password'} type={visible ? 'text' : 'password'} minLength={isNew ? 8 : undefined} value={value} onChange={event => onChange(event.target.value)} required aria-describedby={isNew ? `${id}-hint` : undefined} className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-3 pr-12 text-sm text-white outline-none transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"/>
      <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} onClick={() => setVisible(current => !current)} className="absolute inset-y-0 right-0 px-3.5 text-zinc-400 hover:text-white"><Icon size={18}/></button>
    </div>
    {isNew && <p id={`${id}-hint`} className="mt-1.5 text-xs text-zinc-500">Use at least 8 characters.</p>}
  </div>;
}
