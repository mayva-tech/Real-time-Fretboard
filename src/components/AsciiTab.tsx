import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { layoutAsciiTab, type TabEvent } from '../guitar/TablatureGenerator';

/**
 * ASCII tablature whose fret numbers can glow: the notes in `playing` (by id) are
 * shown in glowing yellow and kept in view while the tab plays. The text is the
 * same as the TXT export.
 */
export function AsciiTab({ tab, tuning, tempo, playing, testId, className = '' }: {
  tab: TabEvent[]; tuning: number[]; tempo: number; playing: ReadonlySet<number>; testId?: string; className?: string;
}) {
  const lines = useMemo(() => layoutAsciiTab(tab, tuning, { tempo }), [tab, tuning, tempo]);
  const box = useRef<HTMLPreElement>(null);
  const key = [...playing].join(',');
  // keep the glowing number in view (scroll only the tab box, never the page)
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>('[data-playing]');
    const pre = box.current;
    if (!el || !pre) return;
    const top = el.offsetTop - pre.offsetTop, left = el.offsetLeft - pre.offsetLeft;
    if (top < pre.scrollTop || top > pre.scrollTop + pre.clientHeight - 24) pre.scrollTop = top - pre.clientHeight / 3;
    if (left < pre.scrollLeft || left > pre.scrollLeft + pre.clientWidth - 40) pre.scrollLeft = left - pre.clientWidth / 3;
  }, [key]);
  return (
    <pre ref={box} data-testid={testId}
      className={`scrollbar-thin relative overflow-auto rounded-lg bg-ink-950 p-3 font-mono text-[11px] leading-[1.35] text-zinc-300 ring-1 ring-white/5 ${className}`}>
      {lines.map((l, i) => {
        if (!l.notes.length) return l.text + '\n';
        const parts: ReactNode[] = [];
        let at = 0;
        for (const n of l.notes) {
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
        parts.push(l.text.slice(at) + '\n');
        return <span key={i}>{parts}</span>;
      })}
    </pre>
  );
}
