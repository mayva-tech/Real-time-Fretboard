import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, FlaskConical, Maximize2, Mic, Minimize2, Piano, SlidersHorizontal, Square, X } from 'lucide-react';
import { FretboardView } from '../components/FretboardView';
import { InputMeter } from '../components/InputMeter';
import { PlayingRegionBadge } from '../components/PlayingRegionBadge';
import { NoteInsight, useImprovTargets } from '../components/ImprovPanel';
import { BackingTrackPanel } from '../components/BackingTrackPanel';
import { WebcamPanel, WebcamVideo } from '../components/WebcamPanel';
import { stopCamera } from '../video/Webcam';
import { disposeVision } from '../vision/VisionController';
import { openOverlayWindow } from '../components/FretboardToolbar';
import { Field, Segmented, Select, Slider, Toggle } from '../components/ui';
import { controller } from '../store/LiveController';
import { COLOR_PRESETS, setSettings, useLive, useSettings, type NoteColors } from '../store/AppStore';
import { VIEW_MODES, viewModePatch } from '../store/ViewModes';
import { scaleCtxFor } from '../guitar/FretboardModel';
import { getScale, spell } from '../theory/ScaleEngine';
import { detectChords } from '../theory/ChordEngine';
import { KEY_NAMES, mod12 } from '../theory/NoteUtils';
import { midiToOctave } from '../utils/FrequencyUtils';
import { onFretboardClick } from './LivePage';

/**
 * Performance Mode (Phase 5, §21): a large fretboard and a large current note, with
 * everything else in a settings drawer. The Live page stays the advanced dashboard.
 */
export function PerformancePage() {
  const wrap = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    const h = () => setFull(document.fullscreenElement === wrap.current);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);
  const toggleFull = useCallback(() => {
    if (!document.fullscreenElement) void wrap.current?.requestFullscreen?.();
    else void document.exitFullscreen();
  }, []);
  const viewMode = useSettings((s) => s.viewMode);
  const gateDb = useSettings((s) => s.gateDb);
  const history = useSettings((s) => s.perfHistory);
  const showBacking = useSettings((s) => s.perfBacking);
  const camera = useSettings((s) => s.perfCamera);
  const camLayout = useSettings((s) => s.camera.layout);
  // release the camera when the panel closes or the page is left
  useEffect(() => { if (!camera) stopCamera(); return () => { stopCamera(); disposeVision(); }; }, [camera]);
  const { targets, chord, window: suggestWindow } = useImprovTargets();
  const patch = useMemo(() => (chord ? { chordRootPc: chord.rootPc, chordTypeId: chord.typeId, showChord: true } : undefined), [chord]);

  return (
    <div ref={wrap} data-testid="performance-page" data-view-mode={viewMode}
      className={`relative grid content-start gap-3 ${full ? 'h-screen overflow-auto bg-ink-950 p-4' : ''}`}>
      <div className="panel flex flex-wrap items-center gap-3 px-3 py-2">
        <TransportButtons />
        <div className="min-w-[140px] flex-1 sm:max-w-[260px]"><InputMeter gateDb={gateDb} /></div>
        <ContextLine />
        <div className="ml-auto flex items-center gap-1.5 text-xs">
          <button data-testid="perform-overlay" title="Open the minimal OBS / YouTube overlay window" onClick={openOverlayWindow}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-zinc-300 ring-1 ring-white/10 hover:bg-white/5">
            <ExternalLink size={14} /> <span className="hidden lg:inline">Overlay</span>
          </button>
          <button data-testid="perform-fullscreen" title={full ? 'Exit full screen' : 'Full screen'} onClick={toggleFull}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-zinc-300 ring-1 ring-white/10 hover:bg-white/5">
            {full ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button data-testid="perform-settings" aria-expanded={drawer} onClick={() => setDrawer((d) => !d)}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1.5 ring-1 ${drawer ? 'bg-ink-700 text-white ring-white/20' : 'text-zinc-300 ring-white/10 hover:bg-white/5'}`}>
            <SlidersHorizontal size={14} /> <span className="hidden sm:inline">View</span>
          </button>
        </div>
      </div>

      {camera && camLayout === 'stacked' && <WebcamPanel />}
      <div className={`grid gap-3 ${camera && camLayout === 'side' ? 'xl:grid-cols-[minmax(200px,240px)_minmax(0,3fr)_minmax(0,2fr)] lg:grid-cols-[minmax(200px,240px)_1fr]' : 'lg:grid-cols-[minmax(220px,280px)_1fr]'}`}>
        <CurrentNote />
        <div className="relative min-w-0">
          <FretboardView testId="perform-fretboard" toolbar={false} legend={false} onPositionClick={onFretboardClick} targets={targets} settingsPatch={patch} suggestWindow={suggestWindow} />
          {camera && camLayout === 'pip' && <WebcamVideo testId="webcam-pip" className="pointer-events-none absolute bottom-3 right-3 aspect-video w-[min(34%,320px)] shadow-2xl ring-1 ring-white/20" />}
        </div>
        {camera && camLayout === 'side' && <div className="min-w-0 lg:col-span-2 xl:col-span-1"><WebcamPanel /></div>}
      </div>
      {camera && camLayout === 'pip' && <WebcamPanel />}
      {history && <HistoryStrip />}
      {showBacking && <BackingTrackPanel />}
      {drawer && <SettingsDrawer onClose={() => setDrawer(false)} />}
    </div>
  );
}

function TransportButtons() {
  const listening = useLive((l) => l.listening);
  const source = useLive((l) => l.source);
  const midi = useSettings((s) => s.detectionMode === 'midi');
  const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold';
  if (listening) {
    return (
      <button data-testid="perform-stop" onClick={() => void controller.stop()} className={`${btn} bg-rose-600/90 text-white hover:bg-rose-500`}>
        <Square size={14} /> Stop {source === 'simulation' && <span className="font-normal text-rose-100/80">simulation</span>}
      </button>
    );
  }
  return (
    <div className="flex gap-1.5">
      <button data-testid="perform-start" onClick={() => void controller.start('live')} className={`${btn} bg-emerald-500 text-ink-950 hover:bg-emerald-400`}>
        {midi ? <><Piano size={15} /> Start MIDI</> : <><Mic size={15} /> Start</>}
      </button>
      <button data-testid="perform-sim" title="Built-in test tones through the real detector" onClick={() => void controller.start('simulation')}
        className={`${btn} font-normal text-zinc-300 ring-1 ring-white/10 hover:bg-white/5`}>
        <FlaskConical size={14} /> Simulation
      </button>
    </div>
  );
}

/** Key · scale, chord and playing region in one line. */
function ContextLine() {
  const keyPc = useSettings((s) => s.keyPc);
  const scaleId = useSettings((s) => s.scaleId);
  const customScale = useSettings((s) => s.customScale);
  const active = useLive((l) => l.activeNotes);
  const shape = useLive((l) => l.chordShape);
  const flats = useMemo(() => scaleCtxFor({ keyPc, scaleId, customScale }).flats, [keyPc, scaleId, customScale]);
  const key = active.map((a) => a.midi).join(',');
  const chord = useMemo(() => (active.length >= 2 ? detectChords(active.map((a) => a.midi), flats, 1)[0] ?? null : null), [key, flats]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="rounded-md px-2 py-1 text-zinc-300 ring-1 ring-white/10" data-testid="perform-key">
        <span className="text-zinc-500">Key</span> {KEY_NAMES[keyPc]} {getScale(scaleId, customScale).label}
      </span>
      <span className="rounded-md px-2 py-1 text-zinc-300 ring-1 ring-white/10" data-testid="perform-chord">
        <span className="text-zinc-500">Chord</span> <b className="text-sky-300">{chord?.symbol ?? '—'}</b>
        {shape && chord && <span className="ml-1 text-zinc-500">(shape est.)</span>}
      </span>
      <PlayingRegionBadge />
    </div>
  );
}

function CurrentNote() {
  const keyPc = useSettings((s) => s.keyPc);
  const scaleId = useSettings((s) => s.scaleId);
  const customScale = useSettings((s) => s.customScale);
  const showScale = useSettings((s) => s.showScale);
  const tuner = useSettings((s) => s.perfTuner);
  const insight = useSettings((s) => s.perfInsight);
  const strings = useSettings((s) => s.tuning.length);
  const active = useLive((l) => l.activeNotes);
  const trackerCents = useLive((l) => l.tracker.cents);
  const ctx = useMemo(() => scaleCtxFor({ keyPc, scaleId, customScale }), [keyPc, scaleId, customScale]);
  const note = active.length ? active[active.length - 1] : null;
  const pc = note ? mod12(note.midi) : null;
  const inScale = pc !== null && ctx.pcs.has(pc);
  const cents = note ? (note.source === 'midi' ? note.cents : trackerCents) : 0;
  const colour = !note ? 'text-zinc-700' : inScale || !showScale ? 'text-emerald-300' : 'text-orange-300';
  return (
    <div className="panel flex flex-col items-center justify-center gap-2 p-4" data-testid="perform-note-panel">
      <div className="flex items-baseline gap-1">
        <span data-testid="perform-note" className={`text-[clamp(4rem,9vw,8rem)] font-black leading-none tracking-tight ${colour}`}
          style={note ? { textShadow: '0 0 32px rgba(43,240,138,0.35)' } : undefined}>
          {pc !== null ? spell(ctx, pc) : '—'}
        </span>
        <span className="text-3xl font-bold text-zinc-500">{note ? midiToOctave(note.midi) : ''}</span>
      </div>
      <div className="text-xs text-zinc-500">
        {!note ? 'Play a note…' : active.length > 1 ? `${active.length} notes sounding` : note.string !== undefined && note.source === 'midi'
          ? `string ${strings - note.string} · exact (MIDI)` : 'position on the neck is an estimate'}
      </div>
      {tuner && (
        <div className="w-full max-w-[240px]" data-testid="perform-tuner">
          <div className="relative h-2 rounded-full bg-ink-950 ring-1 ring-white/10">
            <div className="absolute left-1/2 top-[-3px] h-[14px] w-px bg-white/40" />
            {note && (
              <div className="absolute top-[-3px] h-[14px] w-1.5 -translate-x-1/2 rounded-full transition-[left] duration-75"
                style={{ left: `${50 + Math.max(-50, Math.min(50, cents))}%`, background: Math.abs(cents) <= 5 ? '#2bf08a' : Math.abs(cents) < 20 ? '#facc15' : '#fb7185' }} />
            )}
          </div>
          <div className="mt-1 text-center font-mono text-[11px] text-zinc-500">{note ? `${cents >= 0 ? '+' : ''}${cents.toFixed(0)} cents` : '± cents'}</div>
        </div>
      )}
      {insight && <NoteInsight />}
    </div>
  );
}

function HistoryStrip() {
  const history = useLive((l) => l.history);
  const items = history.slice(-24).reverse();
  return (
    <div className="panel flex flex-wrap gap-1.5 px-3 py-2" data-testid="perform-history">
      {items.length === 0 ? <span className="text-xs text-zinc-500">Played notes will appear here.</span> : items.map((h, i) => (
        <span key={h.id} className={`rounded-md px-2 py-0.5 font-mono text-xs ring-1 ${i === 0 ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/40' : 'bg-ink-900 text-zinc-300 ring-white/10'}`} style={{ opacity: 1 - i / 30 }}>
          {h.name}
        </span>
      ))}
    </div>
  );
}

function presetOf(c: NoteColors): string {
  for (const [id, p] of Object.entries(COLOR_PRESETS)) if ((Object.keys(p) as (keyof NoteColors)[]).every((k) => p[k] === c[k])) return id;
  return 'custom';
}

function SettingsDrawer({ onClose }: { onClose: () => void }) {
  const s = useSettings((x) => x);
  const mode = VIEW_MODES.find((m) => m.id === s.viewMode);
  const preset = presetOf(s.colors);
  return (
    <aside data-testid="perform-drawer" className="fixed bottom-3 right-3 top-16 z-40 rounded-2xl bg-ink-900 ring-1 ring-white/10 w-[min(360px,calc(100vw-1.5rem))] overflow-y-auto p-4 shadow-2xl">
      <div className="mb-3 flex items-center">
        <h2 className="panel-title">Performance view</h2>
        <button aria-label="Close view settings" onClick={onClose} className="ml-auto rounded p-1 text-zinc-400 hover:bg-white/10"><X size={16} /></button>
      </div>
      <div className="grid gap-3">
        <Field label="View mode">
          <Select testId="perform-view-mode" ariaLabel="View mode" value={s.viewMode}
            onChange={(v) => setSettings(viewModePatch(v, s))} options={VIEW_MODES.map((m) => ({ value: m.id, label: m.label }))} />
          <span className="text-[11px] text-zinc-500">{mode?.hint}</span>
        </Field>
        {s.viewMode === 'manual-range' && (
          <Field label={`Frets ${s.viewRange[0]}–${s.viewRange[1]}`}>
            <div className="grid gap-1">
              <Slider ariaLabel="First fret" value={s.viewRange[0]} min={0} max={s.fretCount - 3} onChange={(v) => setSettings({ viewRange: [v, Math.max(v + 3, s.viewRange[1])] })} />
              <Slider ariaLabel="Last fret" value={s.viewRange[1]} min={3} max={s.fretCount} onChange={(v) => setSettings({ viewRange: [Math.min(s.viewRange[0], v - 3), v] })} />
            </div>
          </Field>
        )}
        <Toggle testId="perform-autofocus" checked={s.autoFocus} onChange={(v) => setSettings({ autoFocus: v })} label="Automatic focus on the playing region" />
        {s.autoFocus && (
          <>
            <Field label={`Visible frets while focused: ${s.focusFrets}`}><Slider ariaLabel="Visible frets" value={s.focusFrets} min={4} max={12} onChange={(v) => setSettings({ focusFrets: v })} /></Field>
            <Field label={`Transition: ${s.focusMs} ms`}><Slider ariaLabel="Focus transition" value={s.focusMs} min={0} max={1200} step={50} onChange={(v) => setSettings({ focusMs: v })} /></Field>
            <Field label={`Sensitivity: move after ${s.focusNotes} note${s.focusNotes > 1 ? 's' : ''} in a new area`}><Slider ariaLabel="Focus sensitivity" value={s.focusNotes} min={1} max={6} onChange={(v) => setSettings({ focusNotes: v })} /></Field>
          </>
        )}
        <Field label="Orientation">
          <Segmented size="sm" value={s.orientation} onChange={(v) => setSettings({ orientation: v })} options={[{ value: 'horizontal', label: 'Horizontal' }, { value: 'vertical', label: 'Vertical' }]} />
        </Field>
        <Field label="Theme">
          <Select ariaLabel="Theme" value={s.theme} onChange={(v) => setSettings({ theme: v })}
            options={[{ value: 'rosewood', label: 'Rosewood' }, { value: 'maple', label: 'Maple' }, { value: 'ebony', label: 'Ebony' }, { value: 'minimal', label: 'Minimalist' }, { value: 'studio', label: 'Studio' }]} />
        </Field>
        <Field label="Labels">
          <Select ariaLabel="Labels" value={s.labelMode} onChange={(v) => setSettings({ labelMode: v })}
            options={[{ value: 'name', label: 'Note names' }, { value: 'degree', label: 'Scale degrees' }, { value: 'interval', label: 'Intervals' }, { value: 'stringFret', label: 'String / fret' }, { value: 'none', label: 'None' }]} />
        </Field>
        <Field label="Colours">
          <Select testId="perform-colors" ariaLabel="Colour preset" value={preset}
            onChange={(v) => v !== 'custom' && setSettings({ colors: COLOR_PRESETS[v as keyof typeof COLOR_PRESETS] })}
            options={[{ value: 'default', label: 'Default' }, { value: 'colorblind', label: 'Colour-blind safe (Okabe–Ito)' }, { value: 'high-contrast', label: 'High contrast' }, ...(preset === 'custom' ? [{ value: 'custom', label: 'Custom (Settings)' }] : [])]} />
        </Field>
        <Field label={`Released notes fade over ${s.fadeSec} s`}><Slider ariaLabel="Fade time" value={s.fadeSec} min={0.5} max={10} step={0.5} onChange={(v) => setSettings({ fadeSec: v })} /></Field>
        <Field label={`Marker size ×${s.markerScale.toFixed(2)}`}><Slider ariaLabel="Marker size" value={s.markerScale} min={0.7} max={1.6} step={0.05} onChange={(v) => setSettings({ markerScale: v })} /></Field>
        <Toggle checked={s.noteGlow} onChange={(v) => setSettings({ noteGlow: v })} label="Glow on live notes" />
        <Toggle checked={s.velocitySize} onChange={(v) => setSettings({ velocitySize: v })} label="Size follows how hard you play" />
        <Toggle checked={s.strengthOpacity} onChange={(v) => setSettings({ strengthOpacity: v })} label="Opacity follows detection strength" />
        <Toggle checked={s.showRecent} onChange={(v) => setSettings({ showRecent: v })} label="Show previous notes (purple)" />
        <Toggle checked={s.showScale} onChange={(v) => setSettings({ showScale: v })} label="Show scale" />
        <Toggle testId="perform-history-toggle" checked={s.perfHistory} onChange={(v) => setSettings({ perfHistory: v })} label="Note history strip" />
        <Toggle checked={s.perfTuner} onChange={(v) => setSettings({ perfTuner: v })} label="Tuner under the current note" />
        <Toggle checked={s.perfInsight} onChange={(v) => setSettings({ perfInsight: v })} label="What the note does over the chord" />
        <Toggle testId="perform-camera-toggle" checked={s.perfCamera} onChange={(v) => setSettings({ perfCamera: v })} label="Webcam panel (camera opens only when you press its button)" />
        <Toggle testId="perform-backing-toggle" checked={s.perfBacking} onChange={(v) => setSettings({ perfBacking: v })} label="Backing track player" />
        <Toggle checked={s.suggestNearby} onChange={(v) => setSettings({ suggestNearby: v })} label="Suggestions only near where you play" />
        <p className="text-[11px] leading-snug text-zinc-500">Key, scale, detection and input settings are on the Live and Settings pages. Positions from audio are estimates.</p>
      </div>
    </aside>
  );
}
