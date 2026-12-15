import { CIRCLE_MAJOR_NAMES, CIRCLE_MAJOR_PCS, CIRCLE_MINOR_NAMES, KEY_SIGNATURES } from '../theory/CircleOfFifths';
import { mod12 } from '../theory/NoteUtils';

interface Props {
  tonicPc: number;
  mode: 'major' | 'minor';
  onSelect: (pc: number, mode: 'major' | 'minor') => void;
  size?: number;
}

function arc(cx: number, cy: number, r1: number, r2: number, a0: number, a1: number): string {
  const p = (r: number, a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  const [x1, y1] = p(r2, a0), [x2, y2] = p(r2, a1), [x3, y3] = p(r1, a1), [x4, y4] = p(r1, a0);
  return `M${x1},${y1} A${r2},${r2} 0 0 1 ${x2},${y2} L${x3},${y3} A${r1},${r1} 0 0 0 ${x4},${y4} Z`;
}

export function CircleOfFifths({ tonicPc, mode, onSelect, size = 420 }: Props) {
  const c = size / 2;
  const majorPc = mode === 'major' ? tonicPc : mod12(tonicPc + 3);
  const idx = CIRCLE_MAJOR_PCS.indexOf(majorPc);
  const step = (2 * Math.PI) / 12;
  const neighbours = new Set([mod12(idx - 1 + 12), idx, (idx + 1) % 12]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="h-auto w-full max-w-[440px]" role="img" aria-label="Circle of fifths">
      <defs>
        <radialGradient id="cof-bg" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#1b1f26" />
          <stop offset="1" stopColor="#101217" />
        </radialGradient>
      </defs>
      <circle cx={c} cy={c} r={c - 2} fill="url(#cof-bg)" stroke="rgba(255,255,255,0.08)" />
      {CIRCLE_MAJOR_PCS.map((pc, i) => {
        const a0 = (i - 0.5) * step, a1 = (i + 0.5) * step;
        const selMaj = mode === 'major' && i === idx;
        const selMin = mode === 'minor' && i === idx;
        const diatonic = neighbours.has(i);
        const minorPc = mod12(pc + 9);
        const lab = (r: number) => [c + r * Math.sin(i * step), c - r * Math.cos(i * step)];
        const [mx, my] = lab(c * 0.8), [nx, ny] = lab(c * 0.555), [sx, sy] = lab(c * 0.93);
        return (
          <g key={pc}>
            <path d={arc(c, c, c * 0.67, c * 0.9, a0, a1)} className="cursor-pointer transition"
              fill={selMaj ? '#e3344e' : diatonic ? 'rgba(46,107,255,0.35)' : 'rgba(255,255,255,0.04)'} stroke="#0b0c0e" strokeWidth={2}
              onClick={() => onSelect(pc, 'major')} />
            <path d={arc(c, c, c * 0.44, c * 0.67, a0, a1)} className="cursor-pointer transition"
              fill={selMin ? '#e3344e' : diatonic ? 'rgba(46,107,255,0.22)' : 'rgba(255,255,255,0.025)'} stroke="#0b0c0e" strokeWidth={2}
              onClick={() => onSelect(minorPc, 'minor')} />
            <text x={mx} y={my} dy="0.35em" textAnchor="middle" fontSize={size * 0.048} fontWeight={800} fill="#f4f4f5" pointerEvents="none">{CIRCLE_MAJOR_NAMES[i]}</text>
            <text x={nx} y={ny} dy="0.35em" textAnchor="middle" fontSize={size * 0.034} fontWeight={600} fill="#cbd5e1" pointerEvents="none">{CIRCLE_MINOR_NAMES[i]}</text>
            <text x={sx} y={sy} dy="0.35em" textAnchor="middle" fontSize={size * 0.024} fill="#71717a" pointerEvents="none">{KEY_SIGNATURES[i]}</text>
          </g>
        );
      })}
      <circle cx={c} cy={c} r={c * 0.42} fill="#0e1014" stroke="rgba(255,255,255,0.06)" />
      <text x={c} y={c - 8} textAnchor="middle" fontSize={size * 0.06} fontWeight={900} fill="#fff">{mode === 'major' ? CIRCLE_MAJOR_NAMES[idx] : CIRCLE_MINOR_NAMES[idx]}</text>
      <text x={c} y={c + 18} textAnchor="middle" fontSize={size * 0.032} fill="#a1a1aa">{mode}</text>
    </svg>
  );
}
