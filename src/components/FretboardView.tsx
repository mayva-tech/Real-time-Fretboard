import { useRef, useState, useEffect } from 'react';
import { Fretboard } from './Fretboard';
import { useFretboardMarkers, type FretboardOverrides } from '../hooks/useFretboard';
import { useSettings } from '../store/AppStore';
import { FretboardToolbar } from './FretboardToolbar';

interface Props extends FretboardOverrides {
  onPositionClick?: (string: number, fret: number) => void;
  toolbar?: boolean;
  compactToolbar?: boolean;
  testId?: string;
}

/** The main interactive fretboard, wired to settings and live detection. */
export function FretboardView({ onPositionClick, toolbar = true, compactToolbar, testId = 'fretboard', ...o }: Props) {
  const s = useSettings((x) => x);
  const markers = useFretboardMarkers(o);
  const wrap = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const h = () => setFull(document.fullscreenElement === wrap.current);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);
  const vertical = s.orientation === 'vertical';
  const toggleFull = () => {
    if (!document.fullscreenElement) void wrap.current?.requestFullscreen?.();
    else void document.exitFullscreen();
  };

  return (
    <div ref={wrap} className={`panel relative flex flex-col ${full ? 'h-screen w-screen rounded-none p-4' : 'p-3'}`} data-testid={testId}>
      {toolbar && <FretboardToolbar onFullscreen={toggleFull} fullscreen={full} compact={compactToolbar} />}
      <div className={`scrollbar-thin overflow-auto ${vertical ? 'flex justify-center' : ''} ${full ? 'flex-1' : ''}`} style={vertical && !full ? { maxHeight: '86vh' } : undefined}>
        <div
          style={vertical
            ? { width: `${Math.round(340 * s.zoom)}px`, maxWidth: '100%' }
            : { width: `${Math.round(100 * s.zoom)}%`, minWidth: s.zoom > 1 ? undefined : 0 }}
          className="mx-auto"
        >
          <Fretboard
            orientation={s.orientation}
            leftHanded={s.leftHanded}
            tuning={s.tuning}
            capo={s.capo}
            viewRange={s.viewRange}
            spacing={s.spacing}
            theme={s.theme}
            colors={s.colors}
            markers={markers}
            markerScale={s.markerScale}
            showFretNumbers={s.showFretNumbers}
            region={s.positionMode === 'range' ? s.playRange : null}
            onPositionClick={onPositionClick}
            className="block h-auto w-full select-none"
            style={vertical && full ? { maxHeight: '92vh', width: '100%' } : undefined}
          />
        </div>
      </div>
      <Legend />
    </div>
  );
}

function Legend() {
  const c = useSettings((s) => s.colors);
  const mode = useSettings((s) => s.positionMode);
  const items: [string, string, string][] = [
    [c.live, 'Playing now', 'fill'],
    [c.outside, 'Playing (outside scale)', 'fill'],
    [c.root, 'Root', 'fill'],
    [c.chord, 'Chord tone', 'fill'],
    [c.scale, 'Scale note', 'ring'],
    [c.target, 'Target', 'fill'],
    [c.recent, 'Recent', 'fill'],
  ];
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] text-zinc-400">
      {items.map(([col, label, kind]) => (
        <span key={label} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-full" style={kind === 'ring' ? { border: `2px solid ${col}` } : { background: col, boxShadow: label.startsWith('Playing') ? `0 0 8px ${col}` : undefined }} />
          {label}
        </span>
      ))}
      {mode === 'smart' && (
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-full border-2 border-dashed" style={{ borderColor: c.live }} />
          Alternative position · positions from audio are <em>estimates</em>
        </span>
      )}
    </div>
  );
}
