import { memo } from 'react';
import { ArrowLeftRight, ExternalLink, Maximize2, Minimize2, Minus, Plus, RectangleHorizontal, RectangleVertical } from 'lucide-react';
import { setSettings, useSettings, type LabelMode, type PositionMode } from '../store/AppStore';
import { Segmented, Select } from './ui';
import { PlayingRegionBadge } from './PlayingRegionBadge';

export const LABEL_OPTIONS: { value: LabelMode; label: string }[] = [
  { value: 'name', label: 'Note names' },
  { value: 'degree', label: 'Scale degrees' },
  { value: 'interval', label: 'Intervals' },
  { value: 'stringFret', label: 'String · fret' },
  { value: 'frequency', label: 'Frequency (Hz)' },
  { value: 'none', label: 'No labels' },
];

export const POSITION_OPTIONS: { value: PositionMode; label: string; title: string }[] = [
  { value: 'exact', label: 'A · Exact pitch', title: 'Every position with this exact note and octave' },
  { value: 'allOctaves', label: 'B · All octaves', title: 'Every occurrence of the note name, any octave' },
  { value: 'range', label: 'C · Fret range', title: 'Only positions inside your playing region' },
  { value: 'smart', label: 'D · Smart', title: 'Most likely position (estimate) + faint alternatives' },
  { value: 'midi', label: 'E · MIDI per-string', title: 'Exact string from a MIDI guitar pickup' },
];

export function openOverlayWindow() {
  const s = (window as unknown as { __fbOverlaySize?: [number, number] }).__fbOverlaySize ?? [380, 940];
  window.open(`${location.pathname}?overlay=1`, 'fretboard-live-overlay', `width=${s[0]},height=${s[1]},menubar=no,toolbar=no`);
}

export const FretboardToolbar = memo(function FretboardToolbar({ onFullscreen, fullscreen, compact }: { onFullscreen: () => void; fullscreen: boolean; compact?: boolean }) {
  const s = useSettings((x) => x);
  const fretOpts = [12, 15, 21, 22, 24] as const;
  const rangeMax = s.fretCount;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
      <Segmented
        size="sm"
        testId="orientation"
        value={s.orientation}
        onChange={(v) => setSettings({ orientation: v })}
        options={[
          { value: 'horizontal', label: <span className="inline-flex items-center gap-1"><RectangleHorizontal size={14} />Horizontal</span> },
          { value: 'vertical', label: <span className="inline-flex items-center gap-1"><RectangleVertical size={14} />Vertical</span> },
        ]}
      />
      <button title="Left / right-handed" onClick={() => setSettings({ leftHanded: !s.leftHanded })}
        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 ring-1 ring-white/10 ${s.leftHanded ? 'bg-ink-600 text-white' : 'text-zinc-400 hover:text-white'}`}>
        <ArrowLeftRight size={14} /> {s.leftHanded ? 'Left-handed' : 'Right-handed'}
      </button>
      {!compact && (
        <>
          <div className="w-32"><Select ariaLabel="Labels" testId="label-mode" value={s.labelMode} onChange={(v) => setSettings({ labelMode: v })} options={LABEL_OPTIONS} className="!py-1 !text-xs" /></div>
          <div className="w-36"><Select ariaLabel="Position mode" testId="position-mode" value={s.positionMode} onChange={(v) => setSettings({ positionMode: v })} options={POSITION_OPTIONS} className="!py-1 !text-xs" /></div>
        </>
      )}
      {s.positionMode === 'smart' && <PlayingRegionBadge />}
      {s.positionMode === 'range' && (
        <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/10 px-2 py-1 text-sky-300 ring-1 ring-sky-400/30">
          Play region
          <input aria-label="Region start" type="number" min={0} max={rangeMax} value={s.playRange[0]} className="w-11 rounded bg-ink-900 px-1"
            onChange={(e) => setSettings({ playRange: [Math.min(+e.target.value, s.playRange[1]), s.playRange[1]] })} />
          –
          <input aria-label="Region end" type="number" min={0} max={rangeMax} value={s.playRange[1]} className="w-11 rounded bg-ink-900 px-1"
            onChange={(e) => setSettings({ playRange: [s.playRange[0], Math.max(+e.target.value, s.playRange[0])] })} />
          {[[1, 5], [5, 9], [10, 15], [12, 17]].map(([a, b]) => (
            <button key={a} className="rounded px-1 hover:bg-sky-500/20" onClick={() => setSettings({ playRange: [a, b] })}>{a}–{b}</button>
          ))}
        </span>
      )}
      <span className="ml-auto inline-flex items-center gap-1">
        <span className="text-zinc-500">Frets</span>
        <Segmented size="sm" value={s.fretCount} onChange={(v) => setSettings({ fretCount: v, viewRange: [Math.min(s.viewRange[0], v - 1), v] })} options={fretOpts.map((f) => ({ value: f, label: String(f) }))} />
      </span>
      <span className="inline-flex items-center gap-1 text-zinc-400">
        Show
        <input aria-label="Visible from fret" type="number" min={0} max={s.fretCount - 1} value={s.viewRange[0]} className="w-11 rounded bg-ink-900 px-1 py-0.5"
          onChange={(e) => setSettings({ viewRange: [Math.max(0, Math.min(+e.target.value, s.viewRange[1] - 1)), s.viewRange[1]] })} />
        –
        <input aria-label="Visible to fret" type="number" min={1} max={s.fretCount} value={s.viewRange[1]} className="w-11 rounded bg-ink-900 px-1 py-0.5"
          onChange={(e) => setSettings({ viewRange: [s.viewRange[0], Math.min(s.fretCount, Math.max(+e.target.value, s.viewRange[0] + 1))] })} />
      </span>
      <span className="inline-flex items-center rounded-md ring-1 ring-white/10">
        <button aria-label="Zoom out" className="px-1.5 py-1 text-zinc-400 hover:text-white" onClick={() => setSettings({ zoom: Math.max(0.6, +(s.zoom - 0.1).toFixed(2)) })}><Minus size={14} /></button>
        <span className="w-10 text-center font-mono text-zinc-300">{Math.round(s.zoom * 100)}%</span>
        <button aria-label="Zoom in" className="px-1.5 py-1 text-zinc-400 hover:text-white" onClick={() => setSettings({ zoom: Math.min(2.5, +(s.zoom + 0.1).toFixed(2)) })}><Plus size={14} /></button>
      </span>
      <button title="Open OBS / YouTube overlay window" onClick={openOverlayWindow} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-zinc-300 ring-1 ring-white/10 hover:bg-white/5">
        <ExternalLink size={14} /> Overlay
      </button>
      <button title="Full screen" aria-label="Full screen" onClick={onFullscreen} className="rounded-md p-1.5 text-zinc-300 ring-1 ring-white/10 hover:bg-white/5">
        {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </button>
    </div>
  );
});
