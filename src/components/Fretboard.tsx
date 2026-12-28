import { memo, useEffect, useMemo, useRef } from 'react';
import type { Marker } from '../guitar/FretboardModel';
import type { FretboardTheme, NoteColors, Orientation } from '../store/AppStore';
import { computeGeometry, DOUBLE_INLAYS, SINGLE_INLAYS } from './fretboardGeometry';
import { NoteMarker, type MarkerFx } from './NoteMarker';

export interface FretboardProps {
  orientation: Orientation;
  leftHanded: boolean;
  tuning: number[];
  capo: number;
  viewRange: [number, number];
  spacing: 'realistic' | 'equal';
  theme: FretboardTheme;
  colors: NoteColors;
  markers: Marker[];
  markerScale: number;
  fontScale?: number;
  showFretNumbers: boolean;
  /** highlight a fret region (selected playing range) */
  region?: [number, number] | null;
  length?: number;
  width?: number;
  onPositionClick?: (string: number, fret: number) => void;
  className?: string;
  style?: React.CSSProperties;
  /** transparent board for OBS overlays */
  transparent?: boolean;
  /** marker visual options (glow, size by velocity, opacity by strength) */
  fx?: MarkerFx;
  /** frets to zoom to (automatic focus); null = the whole view range */
  focus?: [number, number] | null;
  /** focus transition duration (ms) */
  focusMs?: number;
  /** animate live markers for a detected vibrato */
  vibrato?: boolean;
  /** size the drawing by the parent's height instead of its width (vertical focus) */
  fitHeight?: boolean;
  title?: string;
}

const THEMES: Record<FretboardTheme, { a: string; b: string; grain: number; inlay: string; numbers: string; gutter: string }> = {
  rosewood: { a: '#4a2a1c', b: '#2c170f', grain: 0.55, inlay: '#efe9dc', numbers: '#e5e7eb', gutter: 'transparent' },
  ebony: { a: '#231b17', b: '#120d0b', grain: 0.35, inlay: '#e9e4d8', numbers: '#e5e7eb', gutter: 'transparent' },
  maple: { a: '#e7c48c', b: '#c99a5c', grain: 0.4, inlay: '#2b2118', numbers: '#e5e7eb', gutter: 'transparent' },
  studio: { a: '#3a2620', b: '#2a1914', grain: 0.2, inlay: '#a3a3a3', numbers: '#ffffff', gutter: '#000000' },
  minimal: { a: '#1c1f26', b: '#15171c', grain: 0, inlay: '#4b5563', numbers: '#9ca3af', gutter: 'transparent' },
};

const GAUGES = [3.6, 3.0, 2.5, 1.9, 1.45, 1.15];


function useBoard(p: Pick<FretboardProps, 'orientation' | 'leftHanded' | 'tuning' | 'viewRange' | 'spacing' | 'length' | 'width' | 'showFretNumbers'>) {
  const strings = p.tuning.length;
  return useMemo(
    () => computeGeometry({ orientation: p.orientation, leftHanded: p.leftHanded, strings, viewRange: p.viewRange, spacing: p.spacing, length: p.length, width: p.width, showFretNumbers: p.showFretNumbers }),
    [p.orientation, p.leftHanded, strings, p.viewRange, p.spacing, p.length, p.width, p.showFretNumbers],
  );
}

function markerRadius(geo: ReturnType<typeof computeGeometry>, markerScale: number): number {
  const cells = geo.wires.slice(1).map((w, i) => w.u - geo.wires[i].u).sort((a, b) => a - b);
  const medianCell = cells.length ? cells[cells.length >> 1] : 60;
  return Math.max(7, Math.min(geo.stringGap * 0.4, medianCell * 0.42)) * markerScale;
}

/**
 * The fretboard is two stacked SVGs in one grid cell (Phase 5, §25): a static board
 * layer that is memoised and only changes with the neck settings, and a light
 * marker layer that changes with every note. A note therefore never re-renders or
 * re-rasterises the wood, frets and strings (with their SVG filters).
 */
export const Fretboard = memo(function Fretboard(p: FretboardProps) {
  const { markers: _m, onPositionClick: _c, colors: _co, markerScale: _ms, fontScale: _fs, fx: _fx, focus: _f, focusMs: _fm, vibrato: _v, fitHeight: _fh, ...board } = p;
  const geo = useBoard(p);
  const f0 = p.focus?.[0], f1 = p.focus?.[1];
  const box = useMemo(() => focusBox(geo, f0 === undefined || f1 === undefined ? null : [f0, f1], p.viewRange, p.orientation === 'vertical'), [geo, f0, f1, p.viewRange, p.orientation]);
  const vb = useRef<Box>(box);
  const boardRef = useRef<SVGSVGElement>(null);
  const markRef = useRef<SVGSVGElement>(null);
  const dur = p.focusMs ?? 0;
  // automatic focus (§23): animate only the viewBox of the two SVGs — no React re-render per frame
  useEffect(() => {
    const from = vb.current, to = box;
    if (from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h) return;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = dur > 0 ? Math.min(1, (t - t0) / dur) : 1;
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; // ease in-out
      const cur = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, w: from.w + (to.w - from.w) * e, h: from.h + (to.h - from.h) * e };
      vb.current = cur;
      const str = boxStr(cur);
      boardRef.current?.setAttribute('viewBox', str);
      markRef.current?.setAttribute('viewBox', str);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [box, dur]);
  return (
    <div style={p.fitHeight ? { display: 'grid', height: '100%', justifyContent: 'center' } : { display: 'grid' }} className="fb-stack" data-focus={p.focus ? `${p.focus[0]}-${p.focus[1]}` : undefined} data-vibrato={p.vibrato ? '1' : undefined}>
      <BoardLayer {...board} svgRef={boardRef} vb={vb} />
      <MarkerLayer {...p} svgRef={markRef} vb={vb} />
    </div>
  );
});

interface Box { x: number; y: number; w: number; h: number }
const boxStr = (b: Box) => `${b.x} ${b.y} ${b.w} ${b.h}`;
interface LayerRefs { svgRef?: React.Ref<SVGSVGElement>; vb?: React.RefObject<Box> }

/** The part of the drawing to show for a focused fret range (whole cross-section of the neck). */
function focusBox(geo: ReturnType<typeof computeGeometry>, focus: [number, number] | null, view: [number, number], vertical: boolean): Box {
  const full = { x: 0, y: 0, w: geo.viewW, h: geo.viewH };
  if (!focus) return full;
  const lo = Math.max(view[0], focus[0]), hi = Math.min(view[1], focus[1]);
  if (hi <= lo) return full;
  const uLo = lo <= 0 ? Math.min(geo.boardU0, geo.openU ?? geo.boardU0) - 30 : geo.cellU(lo) - geo.cellSize(lo) / 2 - 6;
  const uHi = geo.cellU(hi) + geo.cellSize(hi) / 2 + 6;
  const [xa, ya] = geo.toXY(uLo, geo.boardV0);
  const [xb, yb] = geo.toXY(uHi, geo.boardV1);
  if (vertical) {
    const y = Math.max(0, Math.min(ya, yb) - 10);
    return { x: 0, y, w: geo.viewW, h: Math.min(geo.viewH - y, Math.abs(yb - ya) + 20) };
  }
  const x = Math.max(0, Math.min(xa, xb));
  return { x, y: 0, w: Math.min(geo.viewW - x, Math.abs(xb - xa)), h: geo.viewH };
}

const MarkerLayer = memo(function MarkerLayer(p: FretboardProps & LayerRefs) {
  const geo = useBoard(p);
  const { toXY } = geo;
  const [lo, hi] = p.viewRange;
  const maple = p.theme === 'maple';
  const r = markerRadius(geo, p.markerScale);
  const rectUV = (u1: number, v1: number, u2: number, v2: number) => {
    const [x1, y1] = toXY(u1, v1);
    const [x2, y2] = toXY(u2, v2);
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
  };
  const posXY = (string: number, fret: number) => toXY(geo.cellU(fret), geo.stringV[string]);
  const visible = (f: number) => f >= lo && f <= hi && (f > 0 || geo.openU !== null);
  return (
    <svg
      ref={p.svgRef}
      viewBox={p.vb ? boxStr(p.vb.current) : `0 0 ${geo.viewW} ${geo.viewH}`}
      className={p.className}
      style={{ ...p.style, gridArea: '1 / 1', pointerEvents: p.onPositionClick ? undefined : 'none', willChange: 'transform' }}
      aria-hidden="true"
      data-layer="markers"
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <filter id="fb-glow" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation={r * 0.25} result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id="fb-blur" x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation={r * 0.45} />
        </filter>
      </defs>
      {/* click targets */}
      {p.onPositionClick &&
        geo.stringV.map((v, s) => {
          const cells: number[] = [];
          for (let f = Math.max(p.capo, lo); f <= hi; f++) if (visible(f)) cells.push(f);
          return cells.map((f) => (
            <rect
              key={`${s}-${f}`}
              {...rectUV(geo.cellU(f) - geo.cellSize(f) / 2, v - geo.stringGap / 2, geo.cellU(f) + geo.cellSize(f) / 2, v + geo.stringGap / 2)}
              fill="transparent"
              className="cursor-pointer hover:fill-white/5"
              onClick={() => p.onPositionClick!(s, f)}
              data-testid={`cell-${s}-${f}`}
            />
          ));
        })}

      {/* note markers */}
      <g style={{ pointerEvents: 'none' }}>
        {p.markers.filter((m) => visible(m.fret)).map((m) => {
          const [x, y] = posXY(m.string, m.fret);
          return <NoteMarker key={`${m.string}:${m.fret}:${m.kind}`} m={m} x={x} y={y} r={r} colors={p.colors} fontScale={p.fontScale ?? 1} maple={maple} fx={p.fx} />;
        })}
      </g>
    </svg>
  );
});

/** Neck, frets, strings, inlays and numbers: re-renders only when the neck itself changes. */
const BoardLayer = memo(function BoardLayer(p: Omit<FretboardProps, 'markers' | 'onPositionClick' | 'colors' | 'markerScale' | 'fontScale' | 'fx' | 'focus' | 'focusMs'> & LayerRefs) {
  const geo = useBoard(p);
  const th = THEMES[p.theme];
  const vertical = p.orientation === 'vertical';
  const { toXY } = geo;
  const [lo, hi] = p.viewRange;
  const maple = p.theme === 'maple';
  const scaleK = geo.stringGap / 40;

  const line = (u1: number, v1: number, u2: number, v2: number) => {
    const [x1, y1] = toXY(u1, v1);
    const [x2, y2] = toXY(u2, v2);
    return { x1, y1, x2, y2 };
  };
  const rectUV = (u1: number, v1: number, u2: number, v2: number) => {
    const [x1, y1] = toXY(u1, v1);
    const [x2, y2] = toXY(u2, v2);
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
  };
  const midV = (geo.boardV0 + geo.boardV1) / 2;
  // a horizontal and a vertical neck can share a page: their gradients must not share ids
  const dir = vertical ? '-v' : '-h';
  const inlays: { u: number; v: number }[] = [];
  for (let f = Math.max(1, lo); f <= hi; f++) {
    if (SINGLE_INLAYS.includes(f)) inlays.push({ u: geo.cellU(f), v: midV });
    if (DOUBLE_INLAYS.includes(f)) {
      const off = geo.stringGap * 1.0;
      inlays.push({ u: geo.cellU(f), v: midV - off }, { u: geo.cellU(f), v: midV + off });
    }
  }
  const numbered = [...SINGLE_INLAYS, ...DOUBLE_INLAYS, 1].filter((f) => f >= Math.max(1, lo) && f <= hi);

  return (
    <svg
      ref={p.svgRef}
      viewBox={p.vb ? boxStr(p.vb.current) : `0 0 ${geo.viewW} ${geo.viewH}`}
      className={p.className}
      style={{ ...p.style, gridArea: '1 / 1', willChange: 'transform' }}
      role="img"
      aria-label={p.title ?? 'Guitar fretboard'}
      data-orientation={p.orientation}
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <linearGradient id={`fb-wood${dir}`} x1="0" y1="0" x2={vertical ? '1' : '0'} y2={vertical ? '0' : '1'}>
          <stop offset="0" stopColor={th.b} />
          <stop offset="0.5" stopColor={th.a} />
          <stop offset="1" stopColor={th.b} />
        </linearGradient>
        <filter id={`fb-grain${dir}`} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency={vertical ? '0.9 0.012' : '0.012 0.9'} numOctaves={3} seed={4} result="n" />
          <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.55 0" result="a" />
          <feComposite in="a" in2="SourceGraphic" operator="in" />
        </filter>
        <linearGradient id={`fb-fret${dir}`} x1="0" y1="0" x2={vertical ? '0' : '1'} y2={vertical ? '1' : '0'}>
          <stop offset="0" stopColor="#6b6e74" />
          <stop offset="0.45" stopColor="#f4f5f7" />
          <stop offset="0.6" stopColor="#c9ccd1" />
          <stop offset="1" stopColor="#5d6066" />
        </linearGradient>
        <linearGradient id={`fb-string${dir}`} x1="0" y1="0" x2={vertical ? '1' : '0'} y2={vertical ? '0' : '1'}>
          <stop offset="0" stopColor="#7d7f84" />
          <stop offset="0.5" stopColor="#f2f3f5" />
          <stop offset="1" stopColor="#6f7277" />
        </linearGradient>
        <linearGradient id={`fb-wound${dir}`} x1="0" y1="0" x2={vertical ? '1' : '0'} y2={vertical ? '0' : '1'}>
          <stop offset="0" stopColor="#6e6253" />
          <stop offset="0.5" stopColor="#e7dccb" />
          <stop offset="1" stopColor="#5f5448" />
        </linearGradient>
        <radialGradient id="fb-pearl" cx="0.35" cy="0.35" r="0.8">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.6" stopColor={th.inlay} />
          <stop offset="1" stopColor={maple ? '#000' : '#9c968a'} />
        </radialGradient>
        <filter id="fb-shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="1.5" stdDeviation="1.2" floodColor="#000" floodOpacity="0.6" />
        </filter>
      </defs>

      {/* number gutter (studio style, like the reference video) */}
      {p.showFretNumbers && th.gutter !== 'transparent' && !p.transparent && (
        <rect {...rectUV(geo.boardU0 - 20, geo.boardV0 - (vertical ? 64 : 0), geo.boardU1 + 10, vertical ? geo.boardV0 : geo.boardV1 + 34)} fill={th.gutter} />
      )}

      {/* fretboard wood */}
      <g filter="url(#fb-shadow)">
        <rect {...rectUV(geo.boardU0, geo.boardV0, geo.boardU1, geo.boardV1)} fill={p.transparent ? 'rgba(20,12,9,0.55)' : `url(#fb-wood${dir})`} rx={2} />
        {!p.transparent && th.grain > 0 && (
          <rect {...rectUV(geo.boardU0, geo.boardV0, geo.boardU1, geo.boardV1)} fill={maple ? '#7a4a1c' : '#000'} filter={`url(#fb-grain${dir})`} opacity={th.grain} />
        )}
        {/* binding */}
        <line {...line(geo.boardU0, geo.boardV0, geo.boardU1, geo.boardV0)} stroke="#d8d0c0" strokeOpacity={0.35} strokeWidth={2} />
        <line {...line(geo.boardU0, geo.boardV1, geo.boardU1, geo.boardV1)} stroke="#d8d0c0" strokeOpacity={0.35} strokeWidth={2} />
      </g>

      {/* playing-region highlight */}
      {p.region && (
        <rect
          {...rectUV(geo.cellU(Math.max(p.region[0], lo)) - geo.cellSize(Math.max(p.region[0], lo)) / 2, geo.boardV0, geo.cellU(Math.min(p.region[1], hi)) + geo.cellSize(Math.min(p.region[1], hi)) / 2, geo.boardV1)}
          fill="#38bdf8" opacity={0.08} stroke="#38bdf8" strokeOpacity={0.45} strokeDasharray="6 5"
        />
      )}

      {/* inlays */}
      {inlays.map((d, i) => {
        const [x, y] = toXY(d.u, d.v);
        return <circle key={i} cx={x} cy={y} r={Math.min(8, geo.stringGap * 0.16)} fill="url(#fb-pearl)" opacity={p.theme === 'studio' ? 0.75 : 0.9} />;
      })}

      {/* nut */}
      {geo.nutU !== null && <rect {...rectUV(geo.nutU - 1, geo.boardV0 - 2, geo.nutU + 9, geo.boardV1 + 2)} fill="#efe6cf" stroke="#b9ad90" strokeWidth={1} rx={1.5} />}

      {/* fret wires */}
      {geo.wires.map((w) => {
        const thick = Math.max(3, 4.2 * Math.max(0.7, scaleK));
        return <rect key={w.fret} {...rectUV(w.u - thick / 2, geo.boardV0, w.u + thick / 2, geo.boardV1)} fill={`url(#fb-fret${dir})`} rx={1} filter="url(#fb-shadow)" />;
      })}

      {/* capo */}
      {p.capo > 0 && p.capo >= lo && p.capo <= hi && (
        <rect {...rectUV(geo.cellU(p.capo) - 7, geo.boardV0 - 6, geo.cellU(p.capo) + 7, geo.boardV1 + 6)} fill="#1f2937" stroke="#9ca3af" rx={4} opacity={0.85} />
      )}

      {/* strings */}
      {geo.stringV.map((v, i) => {
        const gauge = (GAUGES[i] ?? 1.2) * Math.max(0.7, scaleK);
        const u1 = geo.nutU !== null ? geo.nutU - (geo.openU !== null ? geo.cellSize(0) : 0) : geo.boardU0;
        const wound = i < 3;
        return (
          <g key={i}>
            <line {...line(u1, v + gauge * 0.6, geo.boardU1, v + gauge * 0.6)} stroke="#000" strokeOpacity={0.45} strokeWidth={gauge} />
            <line {...line(u1, v, geo.boardU1, v)} stroke={wound ? `url(#fb-wound${dir})` : `url(#fb-string${dir})`} strokeWidth={gauge} strokeLinecap="round" />
            {wound && <line {...line(u1, v, geo.boardU1, v)} stroke="#3b3329" strokeOpacity={0.35} strokeWidth={gauge} strokeDasharray="0.9 1.3" />}
          </g>
        );
      })}

      {/* fret numbers */}
      {p.showFretNumbers &&
        numbered.map((f) => {
          const [x, y] = toXY(geo.cellU(f), geo.numberSide.v);
          return (
            <text key={f} x={x} y={y} dy="0.35em" textAnchor="middle" fill={p.transparent ? '#fff' : th.numbers} fontWeight={800}
              fontSize={vertical ? 30 : 17} style={{ fontFamily: 'Inter, ui-sans-serif, system-ui', paintOrder: 'stroke' }} stroke={p.transparent ? '#000' : 'none'} strokeWidth={p.transparent ? 3 : 0}>
              {f}
            </text>
          );
        })}

    </svg>
  );
});
