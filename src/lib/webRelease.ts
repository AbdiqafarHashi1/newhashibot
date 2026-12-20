// Compare the loaded document with the deployed build, including installed PWAs.
// Never retain form values or send any account data to the version endpoint.
export function watchWebRelease() {
  if (document.documentElement.hasAttribute('data-owner-preview')) return;
  const current = document.querySelector<HTMLMetaElement>('meta[name="hashibot-web-release"]')?.content;
  if (!current || !/^[a-f0-9]{24}$/.test(current)) return;
  const dirty = new Set<Element>();
  let lastInput = Date.now(), lastPoll = 0, checking = false, reloading = false;
  let pending = '', lastCommit = '';
  const edit = (event: Event) => {
    lastInput = Date.now();
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target instanceof HTMLInputElement && ['checkbox','radio'].includes(target.type)) {
      if (target.checked === target.defaultChecked) {dirty.delete(target); return;}
    } else if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
               !target.value && !target.defaultValue) {dirty.delete(target); return;}
    dirty.add(target);
  };
  const interact = () => {lastInput = Date.now();};
  function safe() {
    for (const el of dirty) {
      if (!el.isConnected || ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
          && !['radio','checkbox'].includes(el.type) && !el.value && !el.defaultValue)) dirty.delete(el);
    }
    return !dirty.size && !document.activeElement?.matches('input,textarea,select,[contenteditable]') &&
      !document.querySelector('dialog[open],[role="dialog"],[aria-busy="true"]') &&
      !Array.from(document.querySelectorAll<HTMLInputElement>('input[type=password]')).some(el=>el.value.length>0) &&
      Date.now()-lastInput >= 8000;
  }
  const refresh = () => {
    if (!pending || reloading || Date.now()-lastPoll > 70000 || document.hidden || !navigator.onLine || !safe()) return;
    try {
      const key = 'hashibot.web.reload';
      const recent = Number(sessionStorage.getItem(key));
      if (recent > Date.now()-120000) return; // stale CDN or offline shell
      sessionStorage.setItem(key, String(Date.now()));
    } catch { return; }
    reloading = true;
    window.location.reload();
  };
  async function check(force = false) {
    if (checking || reloading || document.hidden || !navigator.onLine || (!force && Date.now()-lastPoll < 10000)) return;
    checking = true;
    pending = '';
    lastPoll = Date.now();
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch('/web-release.json', {cache:'no-store', credentials:'omit', redirect:'error',signal:controller.signal});
      if (!res.ok) return;
      const data = await res.json();
      if (data?.schema !== 'hashibot-web/v1' || typeof data.build !== 'string' || !/^[a-f0-9]{24}$/.test(data.build)) return;
      pending = data.build === current ? '' : data.build;
      // Bolt publishes a commit receipt even when a backend-only change
      // leaves the JS filenames unchanged. Other hosts use the web build.
      if (!pending && ['hashibot.app','www.hashibot.app'].includes(location.hostname)) {
        const receipt=await fetch('/hashibot-release.json',{cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal});
        if (receipt.ok) {
          const marker=await receipt.json();
          if (marker?.schema==='hashibot-bolt-deployment/v1' && typeof marker.sourceCommit==='string' &&
              /^[a-f0-9]{40}$/.test(marker.sourceCommit)) {
            if (!lastCommit) lastCommit=marker.sourceCommit;
            if (lastCommit!==marker.sourceCommit) pending=marker.sourceCommit;
          }
        }
      }
      refresh();
    } catch { /* Retry only when online and visible. */ }
    finally { clearTimeout(deadline); checking = false; }
  }
  for (const type of ['input','change']) document.addEventListener(type,edit,true);
  for (const type of ['keydown','pointerdown','submit']) document.addEventListener(type,interact,true);
  // A suspended home-screen app may resume without a navigation. Mobile
  // browsers pause its timers, so verify again on return and worker changes.
  const resume = () => void check(true);
  window.addEventListener('focus', () => void check());
  window.addEventListener('pageshow', event => void check(event.persisted));
  window.addEventListener('online', resume);
  document.addEventListener('visibilitychange', resume);
  navigator.serviceWorker?.addEventListener('controllerchange', resume);
  window.setInterval(check,60000);
  window.setInterval(refresh,3000);
  void check();
}
