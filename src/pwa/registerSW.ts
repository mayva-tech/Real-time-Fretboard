import { createStore, useStore } from '../store/createStore';

/**
 * Service-worker registration and update prompt (Phase 12, §42).
 * Production builds only; `?nosw` skips registration (debugging).
 */
export interface PwaState {
  supported: boolean;
  /** shown once: the app was just cached and now works offline */
  offlineReady: boolean;
  /** a service worker controls this page (the app shell is cached) */
  installed: boolean;
  /** a new version is installed and waiting */
  updateReady: boolean;
  version: string | null;
  /** the browser offered installation (beforeinstallprompt) */
  canInstall: boolean;
}

export const pwaStore = createStore<PwaState>({ supported: false, offlineReady: false, installed: false, updateReady: false, version: null, canInstall: false });
export const usePwa = <S,>(sel: (s: PwaState) => S) => useStore(pwaStore, sel);

let waiting: ServiceWorker | null = null;
let installEvent: (Event & { prompt: () => Promise<void> }) | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e as typeof installEvent;
    pwaStore.set({ canInstall: true });
  });
  window.addEventListener('appinstalled', () => { installEvent = null; pwaStore.set({ canInstall: false }); });
}

/** Show the browser's install dialog (only after it offered one). */
export async function promptInstall(): Promise<void> {
  if (!installEvent) return;
  await installEvent.prompt();
  installEvent = null;
  pwaStore.set({ canInstall: false });
}

export function registerServiceWorker(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD || new URLSearchParams(location.search).has('nosw')) return;
  pwaStore.set({ supported: true });
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // a waiting version took over because the player pressed "Update": load it
    if (hadController && waiting && !reloading) { reloading = true; location.reload(); }
  });
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'VERSION') pwaStore.set({ version: e.data.version }); });
  const swUrl = new URL('sw.js', document.baseURI).href;
  navigator.serviceWorker.register(swUrl, { scope: './' }).then((reg) => {
    const track = (w: ServiceWorker | null) => {
      if (!w) return;
      w.addEventListener('statechange', () => {
        if (w.state === 'installed') {
          if (navigator.serviceWorker.controller) { waiting = w; pwaStore.set({ updateReady: true }); }
          else pwaStore.set({ offlineReady: true, installed: true });
        }
      });
    };
    if (reg.waiting && navigator.serviceWorker.controller) { waiting = reg.waiting; pwaStore.set({ updateReady: true }); }
    if (reg.active && navigator.serviceWorker.controller) pwaStore.set({ installed: true });
    track(reg.installing);
    reg.addEventListener('updatefound', () => track(reg.installing));
    navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: 'VERSION' }));
    // check for a new version every hour while the app stays open
    setInterval(() => void reg.update().catch(() => undefined), 3600_000);
  }).catch(() => pwaStore.set({ supported: false }));
}

/** Activate the waiting version; the page reloads when it takes control. */
export function applyUpdate(): void {
  waiting?.postMessage({ type: 'SKIP_WAITING' });
}

export function dismissOfflineReady(): void {
  pwaStore.set({ offlineReady: false });
}
