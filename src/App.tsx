import { TopNav } from './components/TopNav';
import { useSettings } from './store/AppStore';
import { LivePage } from './pages/LivePage';
import { PerformancePage } from './pages/PerformancePage';
import { AnalysisPage } from './pages/AnalysisPage';
import { lazy, Suspense } from 'react';
import { ScaleExplorer } from './pages/ScaleExplorer';
import { ChordExplorer } from './pages/ChordExplorer';
import { CirclePage } from './pages/CirclePage';
import { PracticeDashboard } from './components/PracticeDashboard';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { useLive, liveStore, settingsStore } from './store/AppStore';
import { controller } from './store/LiveController';
import { visionStore } from './vision/VisionController';
import { PwaToast } from './components/PwaToast';
import { pwaStore } from './pwa/registerSW';
import type { Page } from './store/AppStore';

// the AI Song Studio is loaded on first use (keeps the start-up bundle unchanged)
const SongStudioPage = lazy(() => import('./pages/SongStudioPage').then((m) => ({ default: m.SongStudioPage })));

// app shortcuts (manifest) and links can open a page: ?page=practice
const PAGES: Page[] = ['perform', 'live', 'studio', 'analyze', 'scales', 'chords', 'circle', 'practice', 'history', 'settings'];
const startPage = new URLSearchParams(location.search).get('page') as Page | null;
if (startPage && PAGES.includes(startPage)) settingsStore.set({ page: startPage });

// Read-only debugging / automated-test handle, enabled with ?debug in the URL.
if (new URLSearchParams(location.search).has('debug')) {
  (window as unknown as Record<string, unknown>).fretboardLive = { controller, liveStore, settingsStore, visionStore, pwaStore };
}

export default function App() {
  const page = useSettings((s) => s.page);
  const sim = useLive((l) => l.listening && l.source === 'simulation');
  return (
    <div className="min-h-full">
      <TopNav />
      {sim && (
        <div className="border-b border-violet-400/20 bg-violet-500/10 px-4 py-1 text-center text-xs text-violet-200" data-testid="sim-banner">
          SIMULATION MODE — notes come from built-in test tones, not your instrument.
        </div>
      )}
      <main className="mx-auto max-w-[1800px] p-3 sm:p-4">
        {page === 'perform' && <PerformancePage />}
        {page === 'live' && <LivePage />}
        {page === 'studio' && <Suspense fallback={<div className="p-6 text-sm text-zinc-500">Loading AI Song Studio…</div>}><SongStudioPage /></Suspense>}
        {page === 'analyze' && <AnalysisPage />}
        {page === 'scales' && <ScaleExplorer />}
        {page === 'chords' && <ChordExplorer />}
        {page === 'circle' && <CirclePage />}
        {page === 'practice' && <PracticeDashboard />}
        {page === 'history' && <HistoryPage />}
        {page === 'settings' && <SettingsPage />}
      </main>
      <footer className="px-4 pb-6 text-center text-[11px] text-zinc-600">
        Fretboard Live · all audio processed locally · positions derived from audio are estimates unless confirmed by a per-string MIDI guitar.
      </footer>
      <PwaToast />
    </div>
  );
}
