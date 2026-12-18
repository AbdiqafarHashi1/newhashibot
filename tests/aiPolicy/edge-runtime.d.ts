/** Compile-only Deno environment surface used by shared edge modules in Node tests. */
declare const Deno: { env: { get(name: string): string | undefined } };
/** Match Deno's npm specifier to the same installed client types in Node. */
declare module 'npm:@supabase/supabase-js@2' {
 export {createClient} from '@supabase/supabase-js';
 export type {SupabaseClient} from '@supabase/supabase-js';
}
