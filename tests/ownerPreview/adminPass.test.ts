import assert from 'node:assert/strict';
import { test } from 'node:test';

test('retired Admin workspace entry requires login and storage flags never grant authority', async () => {
  const values = new Map<string, string>();
  const redirects: string[] = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    sessionStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) },
    location: { assign: (p: string) => redirects.push(p), replace: (p: string) => redirects.push(p), reload() {} },
  } });
  try {
    const state = await import('../../src/lib/ownerPreview/state');
    state.enterOwnerPreview();
    assert.equal(state.isAdminPass(), false);
    values.set(state.PREVIEW_FLAG, 'active');
    assert.equal(state.isOwnerPreview(), false);
    values.set(state.PREVIEW_FLAG, 'admin-shell');
    assert.equal(state.isAdminPass(), false);
    assert.equal(state.isOwnerPreview(), false);
    assert.equal(redirects[0], '/login?returnTo=%2Fadmin%2Flaunch');
    state.exitOwnerPreview();
    assert.equal(state.isAdminPass(), false);
    assert.equal(redirects[1], '/');
  } finally { Reflect.deleteProperty(globalThis, 'window'); }
});
