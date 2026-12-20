import { afterEach, describe, expect, it, vi } from 'vitest';
import { contourAt } from '../guitar/PitchContour';
import type { TabEvent } from '../guitar/TablatureGenerator';
import { renderTab, techniqueCents, techniqueCurve } from '../analysis/TabSynth';
import { encodeWav16 } from '../utils/Wav';
import { synthCorpus } from '../benchmarks/tabSynthCorpus';

/** techniqueCents as it was before KI-10 (whole-contour max/min on every call), kept as the reference. */
function referenceCents(n: TabEvent, t: number, prevMidi: number | null): number {
  const art = n.articulation ?? 'picked';
  const c = n.pitchCents;
  const span = c?.length ? Math.max(...c) - Math.min(...c) : 0;
  const useContour = (art === 'bend' || art === 'vibrato' || art === 'slide') && !!c?.length && !((art === 'bend' && Math.max(...c) < 60) || (art === 'vibrato' && span < 30));
  let cents = useContour ? contourAt(c!, t) : 0;
  if (!useContour) {
    if (art === 'vibrato') cents = 30 * Math.min(1, t / 0.15) * Math.sin(2 * Math.PI * 5.5 * t);
    else if (art === 'bend') {
      const target = n.bendCents && n.bendCents >= 60 ? n.bendCents : 200;
      const x = Math.max(0, Math.min(1, (t - 0.04) / 0.16));
      cents = target * (x * x * (3 - 2 * x));
    }
  }
  if (art === 'slide' && (!useContour || Math.abs(c![0]) < 30)) {
    const from = ((prevMidi ?? n.midi - 2) - n.midi) * 100;
    const glide = Math.min(0.12, Math.max(0.04, n.duration * 0.4));
    if (t < glide) cents += from * (1 - t / glide);
  }
  return cents;
}

describe('tab synth cost (KI-10)', () => {
  it('the per-note technique curve gives exactly the old per-sample values', () => {
    const tab = synthCorpus(200, 60, 0.6, 50, 3);
    // plus the edge cases: bend/vibrato named but not in the contour, slide with and without a contour, no previous note
    tab.push(
      { id: 900, midi: 60, string: 2, fret: 5, start: 0, duration: 0.5, confirmed: false, articulation: 'bend', pitchCents: [0, 10, 20, 30] },
      { id: 901, midi: 60, string: 2, fret: 5, start: 0, duration: 0.5, confirmed: false, articulation: 'vibrato', pitchCents: [0, 5, -5, 0], bendCents: 150 },
      { id: 902, midi: 60, string: 2, fret: 5, start: 0, duration: 0.05, confirmed: false, articulation: 'slide', pitchCents: [-150, -80, 0] },
      { id: 903, midi: 60, string: 2, fret: 5, start: 0, duration: 0.5, confirmed: false, articulation: 'slide' },
    );
    for (const n of tab) for (const prev of [null, n.midi - 3, n.midi + 5]) {
      const curve = techniqueCurve(n, prev);
      for (let t = 0; t < 1.5; t += 0.0071) {
        expect(curve(t)).toBe(referenceCents(n, t, prev));
        expect(techniqueCents(n, t, prev)).toBe(referenceCents(n, t, prev));
      }
    }
  });

  it('renders 100 notes with 60-point contours well inside the old cost', () => {
    // measured on the dev machine: ~1.9 s before the fix, ~0.15 s after (BENCHMARKS.md, tab synth)
    const tab = synthCorpus(100, 40, 1, 60);
    const t0 = performance.now();
    renderTab(tab, { sampleRate: 48000, duration: 42 });
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

describe('TabSynthClient: renders off the main thread, latest request wins', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  const tab = synthCorpus(6, 3, 0.5, 20);
  const opts = { sampleRate: 16000, duration: 3.5 };

  it('without Worker support it renders the same WAV in this thread', async () => {
    const { renderTabWav } = await import('../analysis/TabSynthClient');
    const wav = await renderTabWav(tab, opts);
    expect(wav).toEqual(encodeWav16(renderTab(tab, opts), 16000));
  });

  it('a newer request from the same caller replaces a waiting one; other callers are not affected', async () => {
    const { renderTabWav, TabRenderSuperseded } = await import('../analysis/TabSynthClient');
    const a = renderTabWav(tab, opts, 'x');
    const b = renderTabWav(tab.slice(0, 2), opts, 'x');
    const c = renderTabWav(tab.slice(0, 3), opts, 'x');
    const other = renderTabWav(tab.slice(0, 4), opts, 'y');
    const settled = await Promise.allSettled([a, b, c, other]);
    expect(settled.map((s) => s.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
    expect((settled[1] as PromiseRejectedResult).reason).toBeInstanceOf(TabRenderSuperseded);
    expect((settled[2] as PromiseFulfilledResult<Uint8Array>).value).toEqual(encodeWav16(renderTab(tab.slice(0, 3), opts), 16000));
  });

  it('uses the worker when there is one, and falls back to this thread if the worker fails to load', async () => {
    const posted: unknown[] = [];
    class FakeWorker {
      static instances: FakeWorker[] = [];
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onerror: ((e: { preventDefault(): void }) => void) | null = null;
      terminated = false;
      constructor() { FakeWorker.instances.push(this); }
      postMessage(m: { id: number }) {
        posted.push(m);
        // first job: answer like the real worker; second job: the module "fails to load"
        if (posted.length === 1) setTimeout(() => this.onmessage?.({ data: { id: m.id, wav: new Uint8Array([1, 2, 3]) } }), 0);
        else setTimeout(() => this.onerror?.({ preventDefault() {} }), 0);
      }
      terminate() { this.terminated = true; }
    }
    vi.stubGlobal('Worker', FakeWorker);
    const { renderTabWav } = await import('../analysis/TabSynthClient');
    expect(await renderTabWav(tab, opts)).toEqual(new Uint8Array([1, 2, 3]));
    const fallback = await renderTabWav(tab, opts);
    expect(fallback).toEqual(encodeWav16(renderTab(tab, opts), 16000));
    expect(posted).toHaveLength(2);
    expect(FakeWorker.instances).toHaveLength(1);
    expect(FakeWorker.instances[0].terminated).toBe(true);
    // after a failure it stays in this thread rather than retrying a broken worker
    await renderTabWav(tab, opts);
    expect(posted).toHaveLength(2);
  });
});
