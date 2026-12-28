import { memo, useCallback, useMemo, useRef, useState, useEffect } from 'react';
import { Fretboard } from './Fretboard';
import { useFretboardMarkers, type FretboardOverrides } from '../hooks/useFretboard';
import { useLive, useSettings } from '../store/AppStore';
import { FretboardToolbar } from './FretboardToolbar';
import { renderClock, useRenderTimer } from '../hooks/useRenderTimer';
import { useAutoFocus } from '../hooks/useAutoFocus';

interface Props extends FretboardOverrides {
  /** hide the legend (performance mode) */
  legend?: boolean;
  onPositionClick?: (string: number, fret: number) => void;
  toolbar?: boolean;
  compactToolbar?: boolean;
  testId?: string;
  /** draw the neck this way whatever the setting says */
  orientation?: 'horizontal' | 'vertical';
}

/** The main interactive fretboard, wired to settings and live detection. */
export function FretboardView({ onPositionClick, toolbar = true, compactToolbar, testId = 'fretboard', legend = true, orientation, ...o }: Props) {
  const t0 = renderClock();
  const s = useSettings((x) => x);
  const markers = useFretboardMarkers(o);
  const focus = useAutoFocus();
  const vibrato = useLive((l) => !!l.technique?.vibrato.detected);
  const fx = useMemo(() => ({ glow: s.noteGlow, velocitySize: s.velocitySize, strengthOpacity: s.strengthOpacity }), [s.noteGlow, s.velocitySize, s.strengthOpacity]);
  const wrap = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const h = () => setFull(document.fullscreenElement === wrap.current);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);
  useRenderTimer(testId, t0);
  const shownOrientation = orientation ?? s.orientation;
  const vertical = shownOrientation === 'vertical';
  // vertical + automatic focus: keep the board height fixed so a focused range is drawn larger (a real zoom)
  const fitHeight = vertical && s.autoFocus;
  const toggleFull = useCallback(() => {
    if (!document.fullscreenElement) void wrap.current?.requestFullscreen?.();
    else void document.exitFullscreen();
  }, []);

  return (
    <div ref={wrap} className={`panel relative flex flex-col ${full ? 'h-screen w-screen rounded-none p-4' : 'p-3'}`} data-testid={testId}>
      {toolbar && <FretboardToolbar onFullscreen={toggleFull} fullscreen={full} compact={compactToolbar} />}
      <div className={`scrollbar-thin overflow-auto ${vertical ? 'flex justify-center' : ''} ${full ? 'flex-1' : ''}`} style={vertical && !full ? { maxHeight: '86vh' } : undefined}>
        <div
          style={fitHeight
            ? { height: full ? '88vh' : `${Math.round(72 * Math.min(1.2, s.zoom))}vh`, maxWidth: '100%' }
            : vertical
            ? { width: `${Math.round(340 * s.zoom)}px`, maxWidth: '100%' }
            : { width: `${Math.round(100 * s.zoom)}%`, minWidth: s.zoom > 1 ? undefined : 0 }}
          className="mx-auto"
        >
          <Fretboard
            orientation={shownOrientation}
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
            fx={fx}
            focus={focus}
            focusMs={s.focusMs}
            vibrato={vibrato}
            fitHeight={fitHeight}
            onPositionClick={onPositionClick}
            className={fitHeight ? 'block h-full w-auto max-w-full select-none' : 'block h-auto w-full select-none'}
            style={vertical && full && !fitHeight ? { maxHeight: '92vh', width: '100%' } : !vertical && s.autoFocus ? { maxHeight: full ? '82vh' : '62vh' } : undefined}
          />
        </div>
      </div>
      {legend && <Legend />}
    </div>
  );
}

const Legend = memo(function Legend() {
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
});
