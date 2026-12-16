import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir} from 'node:fs/promises';
import {build} from 'esbuild';

// The browser Supabase client sends x-client-info with every invocation. These
// public handlers must answer its preflight before any authenticated work runs.
const endpoints = ['customer-provisioning', 'growth-pipeline', 'phase-p-workers', 'execution-account-onboarding'];

for (const endpoint of endpoints) {
  test(`${endpoint} accepts the browser SDK preflight without touching credentials or account state`, async () => {
    const runtime = globalThis as any;
    const previous = {Deno: runtime.Deno, fetch: runtime.fetch};
    let handler: (request: Request) => Promise<Response> | Response;
    let environmentReads = 0;
    runtime.Deno = {
      env: {get() {environmentReads++; return undefined;}},
      serve(value: typeof handler) {handler = value;},
    };
    runtime.fetch = async () => {throw Error('PREFLIGHT_MUST_NOT_CALL_A_PROVIDER');};
    try {
      const outfile = `.tmp/browser-edge-cors/${endpoint}.mjs`;
      await mkdir('.tmp/browser-edge-cors', {recursive: true});
      await build({
        entryPoints: [`supabase/functions/${endpoint}/index.ts`], outfile,
        bundle: true, platform: 'node', format: 'esm', logLevel: 'silent',
        plugins: [{name: 'offline-platform', setup(builder) {
          builder.onResolve({filter: /^(npm:|jsr:)/}, args => ({path: args.path, namespace: 'offline-platform'}));
          builder.onLoad({filter: /.*/, namespace: 'offline-platform'}, args => ({
            contents: args.path.startsWith('npm:')
              ? 'export const createClient = () => {throw Error("PREFLIGHT_MUST_NOT_CREATE_DATABASE_CLIENT");};'
              : '', loader: 'js',
          }));
        }}],
      });
      await import(`../../${outfile}`);
      environmentReads = 0;
      const response = await handler!(new Request(`https://fixture.supabase.co/functions/v1/${endpoint}`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://hashibot.app',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'apikey,authorization,content-type,x-client-info',
        },
      }));
      assert.ok(response.status >= 200 && response.status < 300);
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
      const allowed = (response.headers.get('Access-Control-Allow-Headers') ?? '').toLowerCase().split(',').map(value => value.trim());
      for (const required of ['apikey', 'authorization', 'content-type', 'x-client-info']) {
        assert.ok(allowed.includes(required), `${endpoint} preflight must permit ${required}`);
      }
      assert.ok((response.headers.get('Access-Control-Allow-Methods') ?? '').split(',').map(value => value.trim()).includes('POST'));
      assert.equal(environmentReads, 0);
      assert.equal(await response.text(), '');
    } finally {
      runtime.Deno = previous.Deno;
      runtime.fetch = previous.fetch;
    }
  });
}
