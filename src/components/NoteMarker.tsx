import { memo } from 'react';
import type { Marker } from '../guitar/FretboardModel';
import type { NoteColors } from '../store/AppStore';

interface Props {
  m: Marker;
  x: number;
  y: number;
  r: number;
  colors: NoteColors;
  fontScale: number;
  maple: boolean;
}

function heatColor(t: number): string {
  // dark blue → cyan → yellow → red
  const stops = [[30, 60, 160], [0, 190, 220], [255, 210, 60], [255, 70, 40]];
  const x = Math.max(0, Math.min(0.999, t)) * (stops.length - 1);
  const i = Math.floor(x), f = x - i;
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

function textOn(hex: string): string {
  const h = hex.replace('#', '');
  if (h.length !== 6) return '#fff';
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b > 165 ? '#111' : '#fff';
}

export const NoteMarker = memo(function NoteMarker({ m, x, y, r, colors, fontScale, maple }: Props) {
  const label = m.label;
  const fs = Math.min(r * 0.95, (r * 2.1) / Math.max(1.6, label.length)) * fontScale;
  const text = (fill: string) =>
    label ? (
      <text x={x} y={y} dy="0.35em" textAnchor="middle" fontSize={fs} fontWeight={700} fill={fill} style={{ pointerEvents: 'none', fontFamily: 'Inter, ui-sans-serif, system-ui' }}>
        {label}
      </text>
    ) : null;

  switch (m.kind) {
    case 'scale':
      return (
        <g className="fb-marker" opacity={0.9}>
          <circle cx={x} cy={y} r={r} fill={maple ? 'rgba(0,0,0,0.25)' : 'rgba(0,0,0,0.35)'} stroke={colors.scale} strokeWidth={r * 0.1} />
          {text(maple ? '#111' : colors.scale)}
        </g>
      );
    case 'root':
    case 'chord':
    case 'target': {
      const fill = m.kind === 'root' ? colors.root : m.kind === 'chord' ? colors.chord : colors.target;
      return (
        <g className="fb-marker">
          <circle cx={x} cy={y} r={r * 1.08} fill="rgba(255,255,255,0.85)" />
          <circle cx={x} cy={y} r={r * 0.94} fill={fill} />
          {text(textOn(fill))}
        </g>
      );
    }
    case 'heat':
      return (
        <g className="fb-marker">
          <circle cx={x} cy={y} r={r * (0.7 + 0.5 * m.intensity)} fill={heatColor(m.intensity)} opacity={0.35 + 0.6 * m.intensity} />
        </g>
      );
    case 'recent':
      return (
        <g style={{ opacity: m.intensity, transition: 'opacity 120ms linear' }}>
          <circle cx={x} cy={y} r={r * 0.95} fill={colors.recent} stroke="rgba(255,255,255,0.6)" strokeWidth={r * 0.06} />
          {text(textOn(colors.recent))}
        </g>
      );
    case 'liveAlt':
      return (
        <g className="fb-marker" opacity={0.35 + 0.5 * m.intensity}>
          <circle cx={x} cy={y} r={r * 0.95} fill="rgba(0,0,0,0.25)" stroke={colors.live} strokeWidth={r * 0.12} strokeDasharray={`${r * 0.35} ${r * 0.22}`} />
          {text(colors.live)}
        </g>
      );
    case 'live':
    case 'liveOutside': {
      const fill = m.kind === 'live' ? colors.live : colors.outside;
      return (
        <g className="fb-live" data-testid="live-marker" data-string={m.string} data-fret={m.fret} data-midi={m.midi}>
          <circle cx={x} cy={y} r={r * 1.7} fill={fill} opacity={0.22} filter="url(#fb-blur)" />
          <circle className="fb-pulse" cx={x} cy={y} r={r * 1.15} fill="none" stroke={fill} strokeWidth={r * 0.12} />
          {m.isRoot && <circle cx={x} cy={y} r={r * 1.18} fill="none" stroke={colors.root} strokeWidth={r * 0.2} />}
          <circle cx={x} cy={y} r={r} fill={fill} filter="url(#fb-glow)" />
          <circle cx={x - r * 0.3} cy={y - r * 0.35} r={r * 0.35} fill="rgba(255,255,255,0.35)" />
          {text(textOn(fill))}
        </g>
      );
    }
    default:
      return null;
  }
});
