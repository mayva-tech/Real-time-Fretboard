import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { layoutAsciiTab, markedColumns, type TabEvent } from '../guitar/TablatureGenerator';

/** Scroll only the tab box, never the page, until the first match is visible. */
function scrollTo(pre: HTMLElement | null, selector: string): void {
  const el = pre?.querySelector<HTMLElement>(selector);
  if (!el || !pre) return;
  const e = el.getBoundingClientRect(), p = pre.getBoundingClientRect();
  const top = e.top - p.top + pre.scrollTop, left = e.left - p.left + pre.scrollLeft;
  if (top < pre.scrollTop || top > pre.scrollTop + pre.clientHeight - 24) pre.scrollTop = top - pre.clientHeight / 3;
  if (left < pre.scrollLeft || left > pre.scrollLeft + pre.clientWidth - 40) pre.scrollLeft = left - pre.clientWidth / 3;
}

const NONE: ReadonlySet<number> = new Set();

/**
 * ASCII tablature whose fret numbers can glow: the notes in `playing` (by id) are
 * shown in glowing yellow and kept in view while the tab plays. The text is the
 * same as the TXT export. The part of the tab holding the notes in `marked` is shaded.
 */
export function AsciiTab({ tab, tuning, tempo, beatsPerBar = 4, playing, marked = NONE, testId, className = '' }: {
  tab: TabEvent[]; tuning: number[]; tempo: number; beatsPerBar?: number; playing: ReadonlySet<number>; marked?: ReadonlySet<number>; testId?: string; className?: string;
}) {
  const lines = useMemo(() => layoutAsciiTab(tab, tuning, { tempo, beatsPerMeasure: beatsPerBar }), [tab, tuning, tempo, beatsPerBar]);
  const bands = useMemo(() => markedColumns(lines, marked), [lines, marked]);
  const box = useRef<HTMLPreElement>(null);
  const key = [...playing].join(',');
  const markKey = [...marked].join(',');
  // keep the glowing number in view; a newly shaded part is brought into view once
  useEffect(() => scrollTo(box.current, '[data-playing]'), [key]);
  useEffect(() => scrollTo(box.current, '[data-marked]'), [markKey]);
  return (
    <pre ref={box} data-testid={testId}
      className={`scrollbar-thin relative overflow-auto rounded-lg bg-ink-950 p-3 font-mono text-[11px] leading-[1.35] text-zinc-300 ring-1 ring-white/5 ${className}`}>
      {lines.map((l, i) => {
        // text and note spans between two columns
        const piece = (from: number, to: number): ReactNode[] => {
          const parts: ReactNode[] = [];
          let at = from;
          for (const n of l.notes) {
            if (n.col < from || n.col >= to) continue;
            parts.push(l.text.slice(at, n.col));
            const on = playing.has(n.id);
            parts.push(
              <span key={n.id} data-tab-note={n.id} data-playing={on ? '' : undefined}
                className={on ? 'rounded-sm bg-yellow-300/25 font-bold text-yellow-200 [text-shadow:0_0_6px_rgba(253,224,71,0.95),0_0_14px_rgba(250,204,21,0.7)]' : undefined}>
                {l.text.slice(n.col, n.col + n.len)}
              </span>,
            );
            at = n.col + n.len;
          }
          parts.push(l.text.slice(at, to));
          return parts;
        };
        const band = bands.get(i), end = l.text.length;
        if (!band) return <span key={i}>{piece(0, end)}{'\n'}</span>;
        return <span key={i}>{piece(0, band[0])}<span data-marked="" className="inline-block bg-sky-500/30 text-white">{piece(band[0], band[1])}</span>{piece(band[1], end)}{'\n'}</span>;
      })}
    </pre>
  );
}
