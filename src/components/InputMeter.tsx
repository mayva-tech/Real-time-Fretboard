import { useEffect, useRef } from 'react';
import { fast } from '../store/LiveController';
import { gainToDb } from '../utils/FrequencyUtils';

/** Level meter driven by requestAnimationFrame — no React re-renders per audio frame. */
export function InputMeter({ gateDb }: { gateDb: number }) {
  const bar = useRef<HTMLDivElement>(null);
  const peak = useRef<HTMLDivElement>(null);
  const clip = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    let hold = -100, holdT = 0;
    const loop = (t: number) => {
      const db = Math.max(-80, gainToDb(fast.rms));
      const pk = Math.max(-80, gainToDb(fast.peak));
      if (pk > hold || t - holdT > 1200) {
        hold = pk;
        holdT = t;
      }
      const pct = (d: number) => `${((d + 80) / 80) * 100}%`;
      if (bar.current) {
        bar.current.style.width = pct(db);
        bar.current.style.background = db > -6 ? '#f43f5e' : db > -18 ? '#facc15' : fast.gateOpen ? '#2bf08a' : '#3f4a5a';
      }
      if (peak.current) peak.current.style.left = pct(hold);
      if (clip.current) clip.current.style.opacity = fast.clipping ? '1' : '0.15';
      if (label.current) label.current.textContent = `${db <= -79 ? '−∞' : db.toFixed(0)} dB`;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="flex items-center gap-2" data-testid="input-meter">
      <div className="relative h-3 flex-1 overflow-hidden rounded-full bg-ink-950 ring-1 ring-white/10">
        <div ref={bar} className="h-full rounded-full transition-[width] duration-75" style={{ width: 0 }} />
        <div ref={peak} className="absolute top-0 h-full w-0.5 bg-white/80" />
        <div className="absolute top-0 h-full w-px bg-sky-400" style={{ left: `${((gateDb + 80) / 80) * 100}%` }} title="Noise gate threshold" />
      </div>
      <span ref={label} className="w-14 text-right font-mono text-[11px] text-zinc-400">−∞ dB</span>
      <span ref={clip} className="rounded bg-rose-600 px-1 text-[10px] font-bold text-white" style={{ opacity: 0.15 }} title="Clipping indicator">CLIP</span>
    </div>
  );
}

export function ConfidenceMeter() {
  const bar = useRef<HTMLDivElement>(null);
  const txt = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const c = fast.midi !== null ? fast.confidence : 0;
      if (bar.current) bar.current.style.width = `${c * 100}%`;
      if (txt.current) txt.current.textContent = `${Math.round(c * 100)}%`;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink-950 ring-1 ring-white/10">
        <div ref={bar} className="h-full bg-gradient-to-r from-sky-500 to-emerald-400" style={{ width: 0 }} />
      </div>
      <span ref={txt} className="w-10 text-right font-mono text-[11px] text-zinc-400">0%</span>
    </div>
  );
}
