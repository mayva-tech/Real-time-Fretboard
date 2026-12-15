import { useEffect, useRef } from 'react';

/** Waveform from min/max peak pairs with playhead, click-to-seek and drag-to-select. */
export function StudioWaveform({ peaks, duration, time, color, height = 56, selection, onSeek, onSelect, dim, testId, label }: {
  peaks: number[] | Float32Array | null; duration: number; time: number; color: string; height?: number;
  selection?: [number, number] | null; onSeek?: (t: number) => void; onSelect?: (r: [number, number] | null) => void;
  dim?: boolean; testId?: string; label: string;
}) {
  const base = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x0: number; moved: boolean } | null>(null);

  useEffect(() => {
    const c = base.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    c.width = Math.max(1, Math.round(w * dpr));
    c.height = Math.round(height * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, height);
    if (!peaks || peaks.length < 2) {
      g.fillStyle = '#52525b';
      g.fillRect(0, height / 2, w, 1);
      return;
    }
    const cols = peaks.length / 2;
    let max = 1e-6;
    for (let i = 0; i < peaks.length; i++) max = Math.max(max, Math.abs(peaks[i]));
    const scale = (height / 2 - 2) / Math.max(max, 0.05);
    g.fillStyle = color;
    g.globalAlpha = dim ? 0.3 : 0.85;
    for (let x = 0; x < w; x++) {
      const i = Math.min(cols - 1, Math.floor((x / w) * cols));
      const lo = peaks[i * 2], hi = peaks[i * 2 + 1];
      const y0 = height / 2 - hi * scale, y1 = height / 2 - lo * scale;
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
  }, [peaks, color, height, dim]);

  const tAt = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration;
  };
  const pct = (t: number) => `${duration ? (t / duration) * 100 : 0}%`;
  return (
    <div className="relative select-none rounded-md bg-ink-950/60 ring-1 ring-white/5" style={{ height }} data-testid={testId}
      role="slider" aria-label={`${label} waveform, click to seek, drag to select a loop`} aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(time)} tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') onSeek?.(time + 5); if (e.key === 'ArrowLeft') onSeek?.(time - 5); }}
      onPointerDown={(e) => { if (!duration) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x0: tAt(e), moved: false }; }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || !onSelect) return;
        const t = tAt(e);
        if (Math.abs(t - d.x0) > duration * 0.003) { d.moved = true; onSelect([Math.min(d.x0, t), Math.max(d.x0, t)]); }
      }}
      onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d && !d.moved) onSeek?.(tAt(e)); }}>
      <canvas ref={base} className="absolute inset-0 h-full w-full" />
      {selection && <div className="pointer-events-none absolute inset-y-0 bg-sky-400/15 ring-1 ring-sky-400/40" style={{ left: pct(selection[0]), width: `calc(${pct(selection[1])} - ${pct(selection[0])})` }} />}
      <div className="pointer-events-none absolute inset-y-0 w-px bg-white/90" style={{ left: pct(time) }} />
    </div>
  );
}

/** Log-frequency spectrogram (values 0..255, frames × bins, row-major by frame). */
export function Spectrogram({ data, frames, bins, fmin, fmax, duration, time, height = 120, testId }: {
  data: number[]; frames: number; bins: number; fmin: number; fmax: number; duration: number; time: number; height?: number; testId?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    c.width = frames;
    c.height = bins;
    const img = g.createImageData(frames, bins);
    for (let f = 0; f < frames; f++) {
      for (let b = 0; b < bins; b++) {
        const v = data[f * bins + b] / 255;
        const o = ((bins - 1 - b) * frames + f) * 4;
        // dark -> green -> yellow colour ramp
        img.data[o] = Math.round(255 * Math.max(0, v * 1.6 - 0.6));
        img.data[o + 1] = Math.round(255 * Math.min(1, v * 1.3));
        img.data[o + 2] = Math.round(140 * v * (1 - v) * 2);
        img.data[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }, [data, frames, bins]);
  return (
    <div className="relative overflow-hidden rounded-md ring-1 ring-white/5" style={{ height }} data-testid={testId}>
      <canvas ref={ref} className="absolute inset-0 h-full w-full" style={{ imageRendering: 'pixelated' }} aria-label="Guitar stem spectrogram" role="img" />
      <div className="pointer-events-none absolute inset-y-0 w-px bg-white/90" style={{ left: `${duration ? (time / duration) * 100 : 0}%` }} />
      <span className="absolute left-1 top-0.5 text-[10px] text-zinc-300/80">{Math.round(fmax)} Hz</span>
      <span className="absolute bottom-0.5 left-1 text-[10px] text-zinc-300/80">{Math.round(fmin)} Hz</span>
    </div>
  );
}
