import { useEffect, useRef } from 'react';
import { Activity, AudioWaveform, MonitorPlay, BookOpen, CircleDot, Guitar, Hexagon, History, ListMusic, Music2, Settings as SettingsIcon, Target } from 'lucide-react';
import { setSettings, useLive, useSettings, type Page } from '../store/AppStore';

const ITEMS: { id: Page; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
  { id: 'perform', label: 'Performance', icon: MonitorPlay },
  { id: 'live', label: 'Live Fretboard', icon: Activity },
  { id: 'analyze', label: 'Recording Analysis', icon: AudioWaveform },
  { id: 'scales', label: 'Scale Explorer', icon: BookOpen },
  { id: 'chords', label: 'Chord Explorer', icon: Music2 },
  { id: 'circle', label: 'Circle of Fifths', icon: CircleDot },
  { id: 'practice', label: 'Practice', icon: Target },
  { id: 'hexatonic', label: 'Hexatonic', icon: Hexagon },
  { id: 'chord-melody', label: 'Chord Melody', icon: ListMusic },
  { id: 'history', label: 'Progress & Analytics', icon: History },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

export function TopNav() {
  const page = useSettings((s) => s.page);
  const listening = useLive((l) => l.listening);
  const nav = useRef<HTMLElement>(null);
  // the list is wider than most screens: keep the open page's button in view
  useEffect(() => {
    const box = nav.current, on = box?.querySelector<HTMLElement>('[aria-current]');
    if (!box || !on) return;
    const b = box.getBoundingClientRect(), e = on.getBoundingClientRect();
    if (e.left < b.left) box.scrollLeft += e.left - b.left;
    else if (e.right > b.right) box.scrollLeft += e.right - b.right;
  }, [page, listening]);
  const source = useLive((l) => l.source);
  return (
    <header className="sticky top-0 z-30 border-b border-white/5 bg-ink-950/85 backdrop-blur">
      <div className="mx-auto flex max-w-[1800px] items-center gap-4 px-4 py-2">
        <div className="flex items-center gap-2 pr-2">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-amber-900 to-stone-900 ring-1 ring-white/10">
            <Guitar size={18} />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight">Fretboard <span className="text-emerald-400">Live</span></div>
            <div className="text-[10px] text-zinc-500">real-time guitar visualiser</div>
          </div>
        </div>
        <nav ref={nav} className="scrollbar-thin flex flex-1 gap-1 overflow-x-auto" aria-label="Main">
          {ITEMS.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setSettings({ page: id })} data-testid={`nav-${id}`} aria-current={page === id ? 'page' : undefined}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition ${page === id ? 'bg-ink-700 text-white ring-1 ring-white/10' : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'}`}>
              <Icon size={15} /> <span className="hidden md:inline">{label}</span>
            </button>
          ))}
        </nav>
        <div className="hidden items-center gap-2 text-xs sm:flex">
          <span className={`h-2 w-2 rounded-full ${listening ? (source === 'simulation' ? 'bg-violet-400' : 'bg-emerald-400 shadow-[0_0_8px_#34d399]') : 'bg-zinc-600'}`} />
          <span className="text-zinc-400">{listening ? (source === 'simulation' ? 'Simulation' : source === 'midi' ? 'MIDI' : 'Listening') : 'Idle'}</span>
        </div>
      </div>
    </header>
  );
}
