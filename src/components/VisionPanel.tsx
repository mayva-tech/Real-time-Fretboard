import { useRef } from 'react';
import { Crosshair, ScanEye, X } from 'lucide-react';
import { setSettings, useSettings } from '../store/AppStore';
import { useCamera } from '../video/Webcam';
import {
  beginCalibration, boardMap, calibrationPoint, cancelCalibration, clearCalibration, startVision, stopVision, useVision,
} from '../vision/VisionController';
import { CALIBRATION_STEPS, fretStringToImage, type BoardMap } from '../vision/FretboardCalibration';
import { FINGERTIPS } from '../vision/FingerEstimator';
import { Badge, Button, Select, Slider, Toggle } from './ui';

const MARKED_FRETS = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);

/**
 * Drawn on top of the webcam video, inside its transformed box, so mirror/zoom/pan
 * apply to it too. viewBox = raw video pixels; `slice` matches the video's object-cover.
 * Shows the calibrated frets and strings (to check the calibration), the tracked hand
 * and each fingertip's estimated fret/string with its uncertainty.
 */
export function VisionOverlay({ mirror }: { mirror: boolean }) {
  const v = useVision((s) => s);
  const show = useSettings((s) => s.vision.showOverlay);
  const fretCount = useSettings((s) => s.fretCount);
  const calibration = useSettings((s) => s.vision.calibration);
  const svg = useRef<SVGSVGElement>(null);
  void calibration; // re-render when the calibration changes; the map itself is rebuilt by the controller
  const map = boardMap();
  if (!v.videoW || (v.status !== 'running' && v.calibStep === null)) return null;
  const W = v.videoW, H = v.videoH;
  const strings = map?.cal.strings ?? 6;
  const label = (x: number, y: number, text: string, cls: string) => (
    <text transform={`translate(${x},${y})${mirror ? ' scale(-1,1)' : ''}`} textAnchor="middle" className={cls} fontSize={Math.max(11, W / 70)}>{text}</text>
  );
  const onClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (v.calibStep === null || !svg.current) return;
    const m = svg.current.getScreenCTM();
    if (!m) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    calibrationPoint({ x: p.x, y: p.y });
  };
  return (
    <svg ref={svg} data-testid="vision-overlay" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" onClick={onClick}
      className={`absolute inset-0 h-full w-full ${v.calibStep !== null ? 'cursor-crosshair' : 'pointer-events-none'}`}>
      {show && map && v.calibStep === null && <BoardGrid map={map} fretCount={fretCount} strings={strings} label={label} />}
      {Object.entries(v.pending).map(([k, p]) => <circle key={k} cx={p.x} cy={p.y} r={W / 160} className="fill-amber-300 stroke-black" strokeWidth={1} />)}
      {show && v.hands.map((h, i) => (
        <g key={i}>{h.landmarks.map((p, j) => <circle key={j} cx={p.x * W} cy={p.y * H} r={W / 400} className="fill-sky-300/70" />)}</g>
      ))}
      {show && v.frame?.tips.filter((t) => t.onBoard).map((t) => {
        const res = map ? fretStringToImage(map, t.fretPos + t.sigmaFret, t.stringPos) : null;
        const rx = res ? Math.hypot(res.x - t.px.x, res.y - t.px.y) : W / 100;
        return (
          <g key={t.finger}>
            <circle cx={t.px.x} cy={t.px.y} r={Math.max(W / 160, rx)} className="fill-emerald-400/15 stroke-emerald-300/70" strokeWidth={1.5} />
            <circle cx={t.px.x} cy={t.px.y} r={W / 220} className="fill-emerald-300" />
            {label(t.px.x, t.px.y - W / 70, `fret ${t.fret} · str ${strings - Math.round(t.stringPos)}`, 'fill-emerald-100 font-semibold [paint-order:stroke] stroke-black/80 [stroke-width:3px]')}
          </g>
        );
      })}
    </svg>
  );
}

function BoardGrid({ map, fretCount, strings, label }: { map: BoardMap; fretCount: number; strings: number; label: (x: number, y: number, t: string, c: string) => React.ReactNode }) {
  const lines: React.ReactNode[] = [];
  for (let f = 0; f <= fretCount; f++) {
    const a = fretStringToImage(map, f, -0.3), b = fretStringToImage(map, f, strings - 0.7);
    lines.push(<line key={`f${f}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={f === 0 ? 'stroke-amber-300' : 'stroke-amber-200/60'} strokeWidth={f === 0 ? 3 : 1.5} />);
    if (MARKED_FRETS.has(f)) {
      const c = fretStringToImage(map, f - 0.5, -0.9);
      lines.push(<g key={`l${f}`}>{label(c.x, c.y, String(f), 'fill-amber-200 [paint-order:stroke] stroke-black/80 [stroke-width:3px]')}</g>);
    }
  }
  for (let s = 0; s < strings; s++) {
    const a = fretStringToImage(map, 0, s), b = fretStringToImage(map, fretCount, s);
    lines.push(<line key={`s${s}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-sky-200/40" strokeWidth={1} />);
  }
  return <g>{lines}</g>;
}

/** Controls for camera fretboard tracking (experimental). */
export function VisionPanel() {
  const camOn = useCamera((c) => c.on);
  const v = useVision((s) => s);
  const vis = useSettings((s) => s.vision);
  const set = (p: Partial<typeof vis>) => setSettings({ vision: { ...vis, ...p } });
  const active = v.status === 'running' || v.status === 'loading';
  const onBoard = v.frame?.tips.filter((t) => t.onBoard).length ?? 0;
  return (
    <div className="grid gap-2 rounded-lg border border-white/10 p-2 text-xs text-zinc-400" data-testid="vision-panel">
      <div className="flex flex-wrap items-center gap-2">
        <ScanEye size={14} className="text-sky-300" />
        <span className="font-medium text-zinc-200">Fretboard tracking</span>
        <Badge tone="amber">Experimental</Badge>
        <span className="ml-auto" />
        {active ? (
          <Button testId="vision-stop" className="!py-0.5 text-xs" onClick={() => stopVision()}>Stop tracking</Button>
        ) : (
          <Button testId="vision-start" variant="primary" className="!py-0.5 text-xs" disabled={!camOn} title={camOn ? undefined : 'Turn the camera on first'} onClick={() => void startVision()}>Start tracking</Button>
        )}
      </div>
      <p className="min-h-4" data-testid="vision-status" data-status={v.status}>
        {v.status === 'off' && (camOn ? 'Off. Hand tracking runs on this device; video frames are not stored or sent anywhere.' : 'Turn the camera on to use fretboard tracking.')}
        {v.status === 'loading' && 'Loading the hand-tracking model…'}
        {v.status === 'running' && (
          <>Running ({v.backend}) · <span data-testid="vision-fps">{v.fps.toFixed(0)}</span> fps · {v.inferMs.toFixed(0)} ms per frame · {v.hands.length ? `${v.hands.length} hand${v.hands.length > 1 ? 's' : ''}` : 'no hand found'}
            {vis.calibration && !v.calibError && <> · {onBoard ? `${onBoard} fingertip${onBoard > 1 ? 's' : ''} on the fretboard${v.frame?.span ? `, frets ${v.frame.span[0]}–${v.frame.span[1]}` : ''}` : 'no fingertip on the fretboard'}</>}
          </>
        )}
        {v.status === 'error' && <span className="text-rose-300">{v.error}</span>}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {v.calibStep === null ? (
          <Button testId="vision-calibrate" className="!py-0.5 text-xs" disabled={v.status !== 'running'} onClick={beginCalibration}><Crosshair size={12} /> {vis.calibration ? 'Recalibrate' : 'Calibrate fretboard'}</Button>
        ) : (
          <Button className="!py-0.5 text-xs" onClick={cancelCalibration}><X size={12} /> Cancel</Button>
        )}
        <label className="flex items-center gap-1">Reference fret
          <Select ariaLabel="Calibration reference fret" className="!w-16 !py-0.5 !text-xs" value={vis.refFret} onChange={(x) => set({ refFret: Number(x) })}
            options={[5, 7, 9, 12, 15].map((f) => ({ value: f, label: String(f) }))} />
        </label>
        {vis.calibration && <Button className="!py-0.5 text-xs" variant="ghost" onClick={clearCalibration}>Clear calibration</Button>}
        <span data-testid="vision-calibrated" className={vis.calibration && !v.calibError ? 'text-emerald-300' : 'text-zinc-500'}>
          {vis.calibration ? (v.calibError ? '' : `Calibrated (fret ${vis.calibration.refFret} reference)`) : 'Not calibrated'}
        </span>
      </div>
      {v.calibStep !== null && (
        <p className="rounded bg-amber-400/10 px-2 py-1 text-amber-200" data-testid="vision-calib-prompt">
          Step {v.calibStep + 1} of {CALIBRATION_STEPS.length}: {CALIBRATION_STEPS[v.calibStep].prompt(vis.refFret)} on the video.
        </p>
      )}
      {v.calibError && <p className="text-rose-300">{v.calibError}</p>}
      <div className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-2">
        <Toggle testId="vision-fusion" checked={vis.fusion} onChange={(x) => set({ fusion: x })} label={<span className="text-xs">Use the camera to choose string and fret</span>} />
        <Toggle checked={vis.showOverlay} onChange={(x) => set({ showOverlay: x })} label={<span className="text-xs">Show frets and fingertips on the video</span>} />
        <label className="grid gap-0.5">Camera weight ×{vis.weight.toFixed(2)}<Slider ariaLabel="Camera evidence weight" value={vis.weight} min={0.25} max={2} step={0.25} onChange={(x) => set({ weight: x })} /></label>
        <label className="flex items-center gap-1">Max processing rate
          <Select ariaLabel="Hand tracking rate" className="!w-20 !py-0.5 !text-xs" value={vis.maxFps} onChange={(x) => set({ maxFps: Number(x) })}
            options={[10, 15, 20, 30].map((f) => ({ value: f, label: `${f} fps` }))} />
        </label>
      </div>
      <p className="text-[11px] text-zinc-500">
        Audio still decides the pitch; the camera only re-weights where on the neck it is played. Fingertip positions are estimates
        ({FINGERTIPS.length} fingertips, thumb ignored): the camera cannot tell a pressed finger from a hovering one, cannot identify the exact physical string, and hidden or fast-moving fingers are less certain (wider circles).
        Gains were measured on simulated camera data only; see BENCHMARKS.md.
      </p>
    </div>
  );
}
