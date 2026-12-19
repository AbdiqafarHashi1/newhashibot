declare const Deno: {env: {get(key: string): string | undefined}};

/** Authenticate server-to-server calls explicitly. New-format Supabase secret
 * keys identify the project through apikey but functions.invoke does not use
 * them as a bearer token. Receiver authorization remains unchanged. */
export function internalFunctionHeaders(environment: (key: string) => string | undefined = key => Deno.env.get(key)): Record<string, string> {
 const secret=environment('HASHIBOT_INTERNAL_SECRET')||environment('INTERNAL_FUNCTION_SECRET');
 if(!secret)throw Error('INTERNAL_FUNCTION_AUTH_REQUIRED');
 return {'x-hashibot-internal-secret':secret};
}
