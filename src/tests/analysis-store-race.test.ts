import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalysisResult } from '../analysis/OfflineAnalyzer';

// Deferred stand-ins for the slow steps, so each race can be replayed deterministically.
const pending = vi.hoisted(() => ({
  analyses: [] as { resolve: (r: unknown) => void; signal: Float32Array }[],
  maps: [] as { resolve: (m: unknown) => void; signal: Float32Array }[],
  decodes: [] as { resolve: () => void; bytes: number }[],
}));

vi.mock('../analysis/OfflineAnalyzer', async (orig) => ({
  ...(await orig<typeof import('../analysis/OfflineAnalyzer')>()),
  analyzeRecording: (signal: Float32Array) => new Promise((resolve) => pending.analyses.push({ resolve, signal })),
}));
vi.mock('../analysis/TabReview', async (orig) => ({
  ...(await orig<typeof import('../analysis/TabReview')>()),
  buildPitchMap: (signal: Float32Array) => new Promise((resolve) => pending.maps.push({ resolve, signal })),
  reviewTab: (map: { signal: Float32Array }, tab: unknown[]) => ({ tab, before: map.signal.length, after: map.signal.length, passes: [] }),
}));

const { analysisStore, loadRecording, runAnalysis, runTabReview, openLiveTab, renderTabAudio } = await import('../analysis/analysisStore');

class FakeOfflineAudioContext {
  decodeAudioData(buf: ArrayBuffer) {
    const bytes = buf.byteLength;
    return new Promise((resolve) => pending.decodes.push({
      bytes,
      resolve: () => resolve({ length: bytes * 100, numberOfChannels: 1, getChannelData: () => new Float32Array(bytes * 100) }),
    }));
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const fileOf = (bytes: number) => new Blob([new Uint8Array(bytes)]);
const result = (midi: number): AnalysisResult => ({
  notes: [{ id: 1, midi, string: 0, fret: midi - 40, start: 0, duration: 0.5, confidence: 0.9 }],
  speed: 10,
} as unknown as AnalysisResult);

async function loaded(bytes: number) {
  const p = loadRecording(fileOf(bytes), `f${bytes}`);
  await flush();
  pending.decodes.shift()!.resolve();
  await p;
}

describe('analysisStore: results never cross recordings (KI-05, KI-53)', () => {
  const revoked: string[] = [];
  beforeAll(() => {
    vi.stubGlobal('OfflineAudioContext', FakeOfflineAudioContext);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => { revoked.push(u); });
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => { pending.analyses.length = 0; pending.maps.length = 0; pending.decodes.length = 0; revoked.length = 0; });

  it('an analysis that finishes after another file was loaded is discarded', async () => {
    await loaded(3);
    const run = runAnalysis();
    expect(analysisStore.get().analyzing).toBe(true);
    await loaded(5); // user opens another recording while analysing
    expect(analysisStore.get().analyzing).toBe(false);
    pending.analyses.shift()!.resolve(result(52)); // the first file's notes arrive late
    await run;
    expect(analysisStore.get().result).toBeNull();
    expect(analysisStore.get().tab).toEqual([]);
    expect(analysisStore.get().name).toBe('f5');
    // and the new file can be analysed right away
    const again = runAnalysis();
    expect(pending.analyses).toHaveLength(1);
    expect(pending.analyses[0].signal.length).toBe(500);
    pending.analyses.shift()!.resolve(result(57));
    await again;
    expect(analysisStore.get().tab.map((n) => n.midi)).toEqual([57]);
  });

  it("a tab review never caches the previous recording's pitch map", async () => {
    await loaded(3);
    const run = runAnalysis();
    pending.analyses.shift()!.resolve(result(52));
    await run;
    const review = runTabReview();
    expect(pending.maps[0].signal.length).toBe(300);
    await loaded(7); // new recording while the pitch map is being built
    analysisStore.set({ tab: result(55).notes as never });
    pending.maps.shift()!.resolve({ signal: new Float32Array(300) });
    await review;
    expect(analysisStore.get().review).toBeNull();
    expect(analysisStore.get().reviewing).toBe(false);
    // the next review builds a fresh map from the new recording instead of reusing the stale one
    const next = runTabReview();
    expect(pending.maps).toHaveLength(1);
    expect(pending.maps[0].signal.length).toBe(700);
    pending.maps.shift()!.resolve({ signal: new Float32Array(700) });
    await next;
    expect(analysisStore.get().review?.before).toBe(700);
  });

  it('two loads that decode out of order keep the newest file', async () => {
    const a = loadRecording(fileOf(2), 'first');
    const b = loadRecording(fileOf(4), 'second');
    await flush();
    const [da, db] = pending.decodes.splice(0);
    db.resolve();
    await b;
    da.resolve(); // the older decode finishes last
    await a;
    expect(analysisStore.get().name).toBe('second');
    expect(analysisStore.get().duration).toBeCloseTo((4 * 100) / 48000, 6);
  });

  it('loading another recording or the live tab drops the old tab audio', async () => {
    await loaded(3);
    const run = runAnalysis();
    pending.analyses.shift()!.resolve(result(52));
    await run;
    await renderTabAudio();
    const tabUrl = analysisStore.get().tabAudio?.url;
    expect(tabUrl).toBeTruthy();
    await loaded(4);
    expect(analysisStore.get().tabAudio).toBeNull();
    expect(revoked).toContain(tabUrl);
    await renderTabAudio();
    const second = analysisStore.get().tabAudio?.url;
    openLiveTab();
    expect(analysisStore.get().tabAudio).toBeNull();
    expect(revoked).toContain(second);
  });

  it('tab audio that finishes rendering after another recording was opened is discarded (KI-10 worker render)', async () => {
    await loaded(3);
    const run = runAnalysis();
    pending.analyses.shift()!.resolve(result(52));
    await run;
    const render = renderTabAudio(); // renders off the main thread now, so it can finish late
    await loaded(6);
    await render;
    expect(analysisStore.get().tabAudio).toBeNull();
    expect(analysisStore.get().name).toBe('f6');
  });

  it('an edit while the tab audio renders: only audio of the current tab is kept', async () => {
    await loaded(3);
    const run = runAnalysis();
    pending.analyses.shift()!.resolve(result(52));
    await run;
    const first = renderTabAudio();
    const edited = result(55).notes as never;
    analysisStore.set({ tab: edited });
    const second = renderTabAudio();
    await Promise.all([first, second]);
    expect(analysisStore.get().tabAudio?.tab).toBe(edited);
  });
});
