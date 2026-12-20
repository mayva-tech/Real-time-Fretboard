import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cameraStore } from '../video/Webcam';
import {
  disposeVision, setTrackerFactoryForTests, startVision, stopVision, visionStore,
} from '../vision/VisionController';
import type { HandTracker } from '../vision/HandTracker';

class FakeVideo {
  muted = false;
  playsInline = false;
  srcObject: MediaStream | null = null;
  videoWidth = 640;
  videoHeight = 480;
  readyState = 2;
  cb: ((now: number, meta?: { mediaTime: number }) => void) | null = null;
  play() { return Promise.resolve(); }
  pause() { /* no-op */ }
  requestVideoFrameCallback(cb: (now: number, meta?: { mediaTime: number }) => void) {
    this.cb = cb;
    return 1;
  }
}

const videos: FakeVideo[] = [];

function fakeStream(): MediaStream {
  return { getTracks: () => [], getVideoTracks: () => [] } as unknown as MediaStream;
}

function fakeTracker(): HandTracker & { detectCalls: number; stamps: number[]; closed: boolean } {
  const t = {
    backend: 'test',
    detectCalls: 0,
    stamps: [] as number[],
    closed: false,
    detect(_frame: HTMLVideoElement, timeMs: number) {
      t.detectCalls++;
      t.stamps.push(timeMs);
      return [];
    },
    close() { t.closed = true; },
  };
  return t;
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('vision start/stop never leaks a tracker (KI-22)', () => {
  beforeEach(() => {
    videos.length = 0;
    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        if (tag !== 'video') throw new Error(`unexpected element ${tag}`);
        const v = new FakeVideo();
        videos.push(v);
        return v;
      },
    });
    cameraStore.set({ on: true, starting: false, error: null, stream: fakeStream(), width: 640, height: 480, devices: [] });
    disposeVision();
    visionStore.set({ status: 'off', error: null, frame: null, hands: [], fps: 0, inferMs: 0, backend: '', calibStep: null, pending: {}, calibError: null, videoW: 0, videoH: 0 });
  });
  afterEach(() => {
    disposeVision();
    setTrackerFactoryForTests(null);
    cameraStore.set({ on: false, starting: false, error: null, stream: null, width: 0, height: 0, devices: [] });
    vi.unstubAllGlobals();
  });

  it('two quick starts share one factory call and one loop', async () => {
    const d = deferred<HandTracker>();
    const factory = vi.fn(() => d.promise);
    setTrackerFactoryForTests(factory);
    const a = startVision();
    const b = startVision();
    expect(factory).toHaveBeenCalledTimes(1);
    expect(visionStore.get().status).toBe('loading');
    const tracker = fakeTracker();
    d.resolve(tracker);
    await Promise.all([a, b]);
    expect(visionStore.get().status).toBe('running');
    expect(videos).toHaveLength(1);
  });

  it('Stop while the tracker is loading: the late resolve is ignored and status stays off', async () => {
    const d = deferred<HandTracker>();
    setTrackerFactoryForTests(() => d.promise);
    const p = startVision();
    stopVision();
    const tracker = fakeTracker();
    d.resolve(tracker);
    await p;
    expect(visionStore.get().status).toBe('off');
    expect(videos).toHaveLength(0);
    disposeVision();
    expect(tracker.closed).toBe(true);
  });

  it('skips duplicate/stale mediaTime frames', async () => {
    const tracker = fakeTracker();
    setTrackerFactoryForTests(async () => tracker);
    await startVision();
    const v = videos[0];
    expect(v.cb).toBeTypeOf('function');
    v.cb!(1000, { mediaTime: 0.5 });
    const n = tracker.detectCalls;
    expect(n).toBeGreaterThan(0);
    v.cb!(1001, { mediaTime: 0.4 });
    expect(tracker.detectCalls).toBe(n);
    v.cb!(1100, { mediaTime: 0.6 });
    expect(tracker.detectCalls).toBe(n + 1);
    expect(tracker.stamps.at(-1)).toBeCloseTo(600); // MediaPipe timestamp in ms from mediaTime
  });
});
