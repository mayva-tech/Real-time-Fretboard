import { describe, expect, it, vi } from 'vitest';
import { BackendClient, parseSSE, type JobInfo } from '../studio/BackendClient';
import { applyPreset, defaultTracks, matchPreset, trackGains, type TrackName } from '../studio/StemMixer';
import { StemPlayer } from '../studio/StemPlayer';

const ALL: TrackName[] = ['original', 'guitar', 'vocals', 'drums', 'bass', 'piano', 'other'];

describe('SSE parser', () => {
  it('splits complete events, keeps the partial rest, skips comments', () => {
    const { events, rest } = parseSSE('event: job\ndata: {"a":1}\n\n: keep-alive\n\nevent: job\ndata: {"a"');
    expect(events).toEqual([{ event: 'job', data: '{"a":1}' }]);
    expect(rest).toBe('event: job\ndata: {"a"');
    expect(parseSSE('data: x\r\n\r\n').events).toEqual([{ event: 'message', data: 'x' }]);
  });
});

describe('stem mixer', () => {
  it('starts with only the original audible', () => {
    const g = trackGains(defaultTracks(ALL));
    expect([...g].filter(([, v]) => v > 0).map(([n]) => n)).toEqual(['original']);
  });
  it('presets select the right tracks and are recognised back', () => {
    const t = defaultTracks(ALL);
    const removed = applyPreset(t, 'guitar-removed');
    const on = [...trackGains(removed)].filter(([, v]) => v > 0).map(([n]) => n).sort();
    expect(on).toEqual(['bass', 'drums', 'other', 'piano', 'vocals']);
    expect(matchPreset(removed)).toBe('guitar-removed');
    expect(matchPreset(applyPreset(t, 'guitar-only'))).toBe('guitar-only');
    expect(matchPreset(applyPreset(t, 'vocals-guitar'))).toBe('vocals-guitar');
  });
  it('solo overrides mute, and volume is kept through presets', () => {
    let t = defaultTracks(ALL).map((x) => (x.name === 'bass' ? { ...x, volume: 0.4, solo: true } : x));
    const g = trackGains(t);
    expect(g.get('bass')).toBe(0.4);
    expect(g.get('original')).toBe(0);
    t = applyPreset(t, 'drums-bass');
    expect(t.find((x) => x.name === 'bass')!.volume).toBe(0.4);
    expect(matchPreset(t)).toBe('drums-bass');
  });
  it('an arbitrary mix is custom', () => {
    const t = defaultTracks(ALL).map((x) => ({ ...x, muted: !['guitar', 'drums', 'original'].includes(x.name) }));
    expect(matchPreset(t)).toBe('custom');
  });
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
const job = (status: JobInfo['status'], progress = 0) => ({ id: 'j1', status, progress, stage: status }) as unknown as JobInfo;

describe('backend client', () => {
  it('pairs on first use and re-pairs after the backend restarts (401)', async () => {
    let token = 'a';
    const calls: string[] = [];
    const f = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      calls.push(u.replace('http://127.0.0.1:8765/api/v1', ''));
      if (u.endsWith('/session')) return json({ token });
      const auth = new Headers(init?.headers).get('Authorization');
      if (auth !== `Bearer ${token}`) return json({ detail: 'bad token' }, 401);
      return json({ devices: [], default: 'auto' });
    });
    const c = new BackendClient(undefined, { fetch: f as unknown as typeof fetch });
    await c.devices();
    token = 'b'; // backend restarted with a new token
    await c.devices();
    expect(calls).toEqual(['/session', '/devices', '/devices', '/session', '/devices']);
  });

  it('surfaces the backend error detail', async () => {
    const f = async (url: RequestInfo | URL) => (String(url).endsWith('/session') ? json({ token: 't' }) : json({ detail: 'The model is not downloaded yet.' }, 409));
    const c = new BackendClient(undefined, { fetch: f as typeof fetch });
    await expect(c.models()).rejects.toThrow('not downloaded');
  });

  it('follows a job through SSE until it ends', async () => {
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      start(ctl) {
        ctl.enqueue(enc.encode(`event: job\ndata: ${JSON.stringify(job('separating', 0.5))}\n\nevent: jo`));
        ctl.enqueue(enc.encode(`b\ndata: ${JSON.stringify(job('done', 1))}\n\n`));
        ctl.close();
      },
    });
    const f = async (url: RequestInfo | URL) => (String(url).endsWith('/session') ? json({ token: 't' }) : new Response(stream));
    const seen: string[] = [];
    const final = await new BackendClient(undefined, { fetch: f as typeof fetch }).follow('j1', (j) => seen.push(j.status));
    expect(seen).toEqual(['separating', 'done']);
    expect(final.status).toBe('done');
  });

  it('falls back to polling when the event stream breaks', async () => {
    let polls = 0;
    const f = async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.endsWith('/session')) return json({ token: 't' });
      if (u.endsWith('/events')) throw new TypeError('network');
      polls++;
      return json(job('done', 1));
    };
    const final = await new BackendClient(undefined, { fetch: f as typeof fetch }).follow('j1', () => undefined);
    expect(final.status).toBe('done');
    expect(polls).toBe(1);
  });

  it('reports an offline backend from health()', async () => {
    const f = async () => { throw new TypeError('Failed to fetch'); };
    await expect(new BackendClient(undefined, { fetch: f as typeof fetch }).health()).rejects.toThrow();
  });
});

// ---- shared transport, with a minimal fake Web Audio implementation ----
class FakeParam { value = 0; setTargetAtTime(v: number) { this.value = v; } }
class FakeNode { connect(n: unknown) { return n; } disconnect() {} }
class FakeSource extends FakeNode {
  buffer: { duration: number } | null = null; loop = false; loopStart = 0; loopEnd = 0;
  started: [number, number] | null = null; stopped = false; onended = null;
  start(when: number, offset: number) { this.started = [when, offset]; }
  stop() { this.stopped = true; }
}
class FakeCtx {
  static last: FakeCtx;
  currentTime = 10; state = 'running'; destination = new FakeNode(); sources: FakeSource[] = []; decoded = 0;
  constructor() { FakeCtx.last = this; }
  createGain() { return Object.assign(new FakeNode(), { gain: new FakeParam() }); }
  createStereoPanner() { return Object.assign(new FakeNode(), { pan: new FakeParam() }); }
  createBufferSource() { const s = new FakeSource(); this.sources.push(s); return s; }
  async decodeAudioData(ab: ArrayBuffer) { this.decoded++; return { duration: ab.byteLength }; }
  async resume() {}
  async close() {}
}

describe('stem player (shared transport)', () => {
  it('starts every audible track at one shared time and offset, loads lazily, keeps sync on mute changes', async () => {
    vi.stubGlobal('AudioContext', FakeCtx);
    const loaded: string[] = [];
    const p = new StemPlayer(async (n) => { loaded.push(n); return new ArrayBuffer(120); });
    let t = defaultTracks(['original', 'guitar', 'drums']);
    await p.setTracks(t);
    await p.play(30);
    expect(loaded).toEqual(['original']); // guitar and drums are not decoded until heard
    const ctx = FakeCtx.last;
    expect(ctx.sources.map((s) => s.started)).toEqual([[10.03, 30]]);
    ctx.currentTime = 15.03; // 5 s later
    expect(p.position()).toBeCloseTo(35, 5);
    t = applyPreset(t, 'guitar-only');
    await p.setTracks(t);
    expect(loaded).toEqual(['original', 'guitar']);
    const live = ctx.sources.filter((s) => !s.stopped);
    expect(live.length).toBe(2); // original keeps playing silently, so switching back is instant
    const starts = new Set(live.map((s) => s.started!.join(',')));
    expect(starts.size).toBe(1); // same start time and offset for all
    expect(live[0].started![1]).toBeCloseTo(35, 5);
    vi.unstubAllGlobals();
  });

  it('loops all tracks over the same range and wraps the position', async () => {
    vi.stubGlobal('AudioContext', FakeCtx);
    const p = new StemPlayer(async () => new ArrayBuffer(100));
    await p.setTracks(defaultTracks(['original']));
    p.setLoop([20, 24]);
    await p.play(50); // outside the loop: jumps to its start
    const ctx = FakeCtx.last;
    const s = ctx.sources[ctx.sources.length - 1];
    expect([s.loop, s.loopStart, s.loopEnd, s.started![1]]).toEqual([true, 20, 24, 20]);
    ctx.currentTime += 0.03 + 5; // 5 s into a 4 s loop
    expect(p.position()).toBeCloseTo(21, 5);
    p.pause();
    expect(p.playing).toBe(false);
    p.stop();
    expect(p.position()).toBe(20);
    vi.unstubAllGlobals();
  });

  it('dispose drops an in-flight load so the old song cannot play as the new one (KI-21)', async () => {
    vi.stubGlobal('AudioContext', FakeCtx);
    let resolveFirst!: (b: ArrayBuffer) => void;
    const first = new Promise<ArrayBuffer>((r) => { resolveFirst = r; });
    let n = 0;
    const p = new StemPlayer(async () => { n++; return n === 1 ? first : new ArrayBuffer(50); });
    await p.setTracks(defaultTracks(['original']));
    const play1 = p.play();
    for (let i = 0; i < 20 && n === 0; i++) await Promise.resolve();
    expect(n).toBe(1);
    await p.dispose();
    await p.setTracks(defaultTracks(['original']));
    await p.play();
    resolveFirst(new ArrayBuffer(999));
    await play1.then(() => { throw new Error('old play should not succeed'); }, () => undefined);
    expect([...p.loadedTracks]).toEqual(['original']);
    expect(FakeCtx.last.decoded).toBe(1);
    vi.unstubAllGlobals();
  });

  it('playing becomes false after the song ends (KI-21)', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('AudioContext', FakeCtx);
    const p = new StemPlayer(async () => new ArrayBuffer(2));
    await p.setTracks(defaultTracks(['original']));
    await p.play(0);
    expect(p.playing).toBe(true);
    vi.advanceTimersByTime(2100);
    expect(p.playing).toBe(false);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('aux tab buffer starts on the same clock as the stems', async () => {
    vi.stubGlobal('AudioContext', FakeCtx);
    const p = new StemPlayer(async () => new ArrayBuffer(80));
    await p.setTracks(defaultTracks(['original']));
    p.setAux({ duration: 80 } as AudioBuffer, 0.9);
    await p.play(10);
    const live = FakeCtx.last.sources.filter((s) => !s.stopped);
    expect(live.length).toBe(2);
    expect(new Set(live.map((s) => s.started!.join(','))).size).toBe(1);
    vi.unstubAllGlobals();
  });
});
