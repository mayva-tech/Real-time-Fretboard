import { RefreshCw, WifiOff, X } from 'lucide-react';
import { applyUpdate, dismissOfflineReady, pwaStore, usePwa } from '../pwa/registerSW';

/** Update prompt and the one-time "works offline" notice (Phase 12). */
export function PwaToast() {
  const update = usePwa((s) => s.updateReady);
  const offline = usePwa((s) => s.offlineReady);
  if (!update && !offline) return null;
  return (
    <div role="status" data-testid="pwa-toast" className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-white/10 bg-ink-800 px-4 py-2 text-sm text-zinc-200 shadow-2xl">
      {update ? (
        <>
          <RefreshCw size={15} className="text-emerald-300" />
          <span>A new version is ready.</span>
          <button data-testid="pwa-update" className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-semibold text-ink-900 hover:bg-emerald-400" onClick={applyUpdate}>Reload to update</button>
          <button aria-label="Later" className="text-zinc-400 hover:text-zinc-100" onClick={() => pwaStore.set({ updateReady: false })}><X size={14} /></button>
        </>
      ) : (
        <>
          <WifiOff size={15} className="text-sky-300" />
          <span>Fretboard Live now works offline.</span>
          <button aria-label="Dismiss" className="text-zinc-400 hover:text-zinc-100" onClick={dismissOfflineReady}><X size={14} /></button>
        </>
      )}
    </div>
  );
}
