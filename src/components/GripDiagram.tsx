import { useSettings } from '../store/AppStore';

const GAP = 11, ROW = 13, LEFT = 24, TOP = 16, ROWS = 4;

/** A chord box: which string to press at which fret. The highest string played carries the melody. */
export function GripDiagram({ grip, frets, testId }: { grip: (number | null)[] | null; /** frets the hand covers */ frets: [number, number]; testId?: string }) {
  const c = useSettings((s) => s.colors);
  const capo = useSettings((s) => s.capo);
  const leftHanded = useSettings((s) => s.leftHanded);
  const strings = useSettings((s) => s.tuning.length);
  const lo = frets[0];
  const x = (s: number) => LEFT + (leftHanded ? strings - 1 - s : s) * GAP;
  const right = LEFT + (strings - 1) * GAP;
  const top = grip ? grip.reduce<number>((m, f, s) => (f !== null ? s : m), -1) : -1;
  const text = grip ? grip.map((f) => f ?? 'x').join(' ') : 'no chord yet';
  return (
    <svg width={right + 10} height={TOP + ROWS * ROW + 4} role="img" aria-label={`Chord shape, low to high string: ${text}`} data-testid={testId} data-grip={text} className="shrink-0">
      {Array.from({ length: ROWS + 1 }, (_, i) => <line key={i} x1={LEFT} x2={right} y1={TOP + i * ROW} y2={TOP + i * ROW} stroke="#71717a" strokeWidth={i === 0 && lo === capo + 1 ? 3 : 1} />)}
      {Array.from({ length: strings }, (_, s) => <line key={s} x1={x(s)} x2={x(s)} y1={TOP} y2={TOP + ROWS * ROW} stroke="#71717a" />)}
      <text x={LEFT - 9} y={TOP + ROW / 2 + 3.5} textAnchor="end" fontSize="10" fill="#d4d4d8">{lo}</text>
      {grip?.map((f, s) => {
        const colour = s === top ? c.target : c.chord;
        if (f === null) return <text key={s} x={x(s)} y={TOP - 5} textAnchor="middle" fontSize="9" fill="#71717a">×</text>;
        if (f === capo) return <circle key={s} cx={x(s)} cy={TOP - 8} r={3.2} fill="none" stroke={colour} strokeWidth={1.6} />;
        return <circle key={s} cx={x(s)} cy={TOP + (f - lo + 0.5) * ROW} r={4.6} fill={colour} />;
      })}
    </svg>
  );
}
