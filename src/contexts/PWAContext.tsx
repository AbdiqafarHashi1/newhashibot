import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly userChoice: Promise<{outcome: 'accepted' | 'dismissed'}>;
  prompt(): Promise<void>;
}
interface InstallNavigator extends Navigator {
  standalone?: boolean;
  getInstalledRelatedApps?: () => Promise<Array<{platform: string; url?: string; id?: string}>>;
}

interface PWAContextType {
  isInstallable: boolean;
  canInstall: boolean;
  isInstalled: boolean;
  standalone: boolean;
  mirror: boolean;
  canRestore: boolean;
  isSafari: boolean;
  showIOSGuide: boolean;
  promptInstall: () => Promise<void>;
  dismissPrompt: () => void;
  rememberInstall: () => void;
  restoreOffer: () => void;
}

const PWAContext = createContext<PWAContextType | undefined>(undefined);
const DISMISS = 'hashibot_pwa_install_dismissed_until';
const INSTALLED = 'hashibot.pwa.installed.v1';
const read = (key: string) => {
  try { return localStorage.getItem(key); } catch { return null; }
};
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* Private browsing can restrict storage. Keep in-memory state. */ }
}

export function PWAProvider({ children }: { children: ReactNode }) {
  const nav = navigator as InstallNavigator;
  const isIOS = /iphone|ipad|ipod/i.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const isSafari = /safari/i.test(nav.userAgent) && !/chrome|crios|fxios|edgios|opt|instagram|fbav/i.test(nav.userAgent);
  const standalone = nav.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  // Direct offers on the two alternate hosts would create separate apps.
  const mirror = ['www.hashibot.app', 'hashibot.netlify.app'].includes(location.hostname);
  const prompt = useRef<BeforeInstallPromptEvent | null>(null);
  const prompting = useRef(false);
  const [hasPrompt, setHasPrompt] = useState(false);
  const [remembered, setRemembered] = useState(() => read(INSTALLED) === '1');
  const [detected, setDetected] = useState(standalone);
  const [checking, setChecking] = useState(!!nav.getInstalledRelatedApps && !standalone);
  const [dismissed, setDismissed] = useState(() => Number(read(DISMISS)) > Date.now());
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const rememberInstall = useCallback(() => {
    write(INSTALLED, '1');
    setRemembered(true);
    setShowIOSGuide(false);
  }, []);

  useEffect(() => {
    let disposed = false;
    const installed = () => {
      prompt.current = null;
      setHasPrompt(false);
      setDetected(true);
      rememberInstall();
    };
    const offer = (event: Event) => {
      event.preventDefault();
      if (standalone || mirror || prompting.current) return;
      prompt.current = event as BeforeInstallPromptEvent;
      setHasPrompt(true);
    };
    const sync = (event: StorageEvent) => {
      if (event.key === INSTALLED) {
        setRemembered(event.newValue === '1');
        if (event.newValue === '1') setShowIOSGuide(false);
      }
      if (event.key === DISMISS) setDismissed(Number(event.newValue) > Date.now());
    };
    const inspect = async () => {
      if (standalone) return installed();
      if (!nav.getInstalledRelatedApps || document.hidden) return;
      try {
        const apps = await nav.getInstalledRelatedApps();
        const matches = apps.some(app => app.platform === 'webapp' &&
          (app.url === location.origin + '/manifest.json' || app.url === '/manifest.json' ||
           app.id === location.origin + '/'));
        if (!disposed && matches) installed();
      } catch { /* Older browsers can expose an unavailable API. */ }
      finally { if (!disposed) setChecking(false); }
    };
    window.addEventListener('beforeinstallprompt', offer);
    window.addEventListener('appinstalled', installed);
    window.addEventListener('storage', sync);
    document.addEventListener('visibilitychange', inspect);
    void inspect();
    return () => {
      disposed = true;
      window.removeEventListener('beforeinstallprompt', offer);
      window.removeEventListener('appinstalled', installed);
      window.removeEventListener('storage', sync);
      document.removeEventListener('visibilitychange', inspect);
    };
  }, [mirror, nav, rememberInstall, standalone]);

  const isInstalled = standalone || detected || remembered;
  const available = !mirror && !checking && (isIOS || hasPrompt);
  const canInstall = available && !isInstalled;
  const dismissPrompt = () => {
    setDismissed(true);
    setShowIOSGuide(false);
    write(DISMISS, String(Date.now() + 5 * 86400000));
  };
  const restoreOffer = () => {
    // The OS may keep site data when the icon is removed.
    if (!available || detected || standalone) return;
    write(INSTALLED, null);
    setRemembered(false);
  };
  const promptInstall = async () => {
    if (!canInstall || prompting.current || read(INSTALLED) === '1') return;
    if (isIOS) return setShowIOSGuide(true);
    const event = prompt.current;
    if (!event) return;
    // The browser's prompt is single-use. Consume it before the first await.
    prompt.current = null;
    prompting.current = true;
    setHasPrompt(false);
    try {
      await event.prompt();
      if ((await event.userChoice).outcome === 'accepted') rememberInstall();
      else dismissPrompt();
    } catch { dismissPrompt(); }
    finally { prompting.current = false; }
  };

  return (
    <PWAContext.Provider value={{
      isInstallable: canInstall && !dismissed && !showIOSGuide,
      canInstall, isInstalled, standalone, mirror, isSafari, showIOSGuide,
      canRestore: available && remembered && !detected && !standalone,
      promptInstall, dismissPrompt, rememberInstall, restoreOffer,
    }}>
      {children}
    </PWAContext.Provider>
  );
}

export function usePWA() {
  const context = useContext(PWAContext);
  if (!context) throw new Error('PWAProvider required');
  return context;
}
