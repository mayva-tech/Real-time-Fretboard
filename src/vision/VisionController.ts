import { createStore, useStore } from '../store/createStore';
import { settingsStore, setSettings } from '../store/AppStore';
import { cameraStore } from '../video/Webcam';
import { buildBoardMap, rescaleCalibration, CALIBRATION_STEPS, type BoardMap, type CalibrationPoints, type Pt } from './FretboardCalibration';
import { estimateFingers, pickFrettingHand, type DetectedHand, type FingerFrame } from './FingerEstimator';
import { createMediaPipeTracker, type HandTracker } from './HandTracker';
import { visionContext } from './VisionFusion';

/**
 * Runs the camera fretboard tracking loop (Phase 9, experimental). Off by default; it
 * starts only when the player turns it on with the camera already open, and stops with
 * the camera. Frames are read from a detached <video> of the same stream, processed
 * locally, and never stored or sent anywhere.
 *
 * MediaPipe's HandLandmarker takes an HTMLVideoElement, so inference stays on this
 * thread. Frame-rate caps, stale-frame skips and a start generation token keep the
 * UI from stacking overlapping loops (KI-22). Camera estimates never confirm a string.
 */
export interface VisionState {
  status: 'off' | 'loading' | 'running' | 'error';
  error: string | null;
  backend: string;
  /** processed frames per second and mean inference time (measured) */
  fps: number;
  inferMs: number;
  /** latest result (throttled for the UI) */
  frame: FingerFrame | null;
  hands: DetectedHand[];
  /** calibration step being marked (index into CALIBRATION_STEPS), or null */
  calibStep: number | null;
  pending: Partial<CalibrationPoints>;
  /** reason the saved calibration cannot be used, if any */
  calibError: string | null;
  videoW: number;
  videoH: number;
}

export const visionStore = createStore<VisionState>({
  status: 'off', error: null, backend: '', fps: 0, inferMs: 0, frame: null, hands: [], calibStep: null, pending: {}, calibError: null, videoW: 0, videoH: 0,
});
export const useVision = <S,>(sel: (s: VisionState) => S) => useStore(visionStore, sel);

let tracker: HandTracker | null = null;
let trackerPromise: Promise<HandTracker> | null = null;
let trackerFactory: () => Promise<HandTracker> = () => createMediaPipeTracker();
let video: HTMLVideoElement | null = null;
let boundStream: MediaStream | null = null;
let running = false;
let startGen = 0;
let latest: FingerFrame | null = null;
let map: BoardMap | null = null;
let lastUi = 0;
let lastRun = 0;
let lastMediaTime = -1;
let lastHandsAt = 0;
let stats = { n: 0, ms: 0, t0: 0 };

const STALE_HANDS_MS = 300;

type VideoFrameMeta = { mediaTime?: number };

/** Current board mapping (rebuilt when the calibration or the video size changes). */
export function boardMap(): BoardMap | null {
  return map;
}

/** Tests inject a deferred tracker so start/stop races can be asserted (KI-22). */
export function setTrackerFactoryForTests(fn: (() => Promise<HandTracker>) | null): void {
  trackerFactory = fn ?? (() => createMediaPipeTracker());
  trackerPromise = null;
}

function rebuildMap(): void {
  const cal = settingsStore.get().vision.calibration;
  const { videoW, videoH } = visionStore.get();
  if (!cal || !videoW) { map = null; visionStore.set({ calibError: null }); return; }
  const r = buildBoardMap(rescaleCalibration(cal, videoW, videoH));
  map = typeof r === 'string' ? null : r;
  visionStore.set({ calibError: typeof r === 'string' ? r : null });
}

settingsStore.subscribe(() => {
  const cal = settingsStore.get().vision.calibration;
  if (cal !== map?.cal && !(map && cal && map.cal.at === cal.at)) rebuildMap();
});

export async function startVision(): Promise<void> {
  const stream = cameraStore.get().stream;
  if (!stream) { visionStore.set({ status: 'error', error: 'Turn the camera on first.' }); return; }
  if (running || visionStore.get().status === 'loading') return;
  const gen = ++startGen;
  visionStore.set({ status: 'loading', error: null });
  try {
    trackerPromise ??= trackerFactory();
    const t = await trackerPromise;
    tracker = t;
    if (gen !== startGen) return;
  } catch (e) {
    if (gen !== startGen) return;
    trackerPromise = null;
    visionStore.set({ status: 'error', error: `Hand tracking could not start: ${(e as Error).message}` });
    return;
  }
  if (gen !== startGen) return;
  const live = cameraStore.get().stream;
  if (!live) { visionStore.set({ status: 'off' }); return; }
  const el = document.createElement('video');
  el.muted = true;
  el.playsInline = true;
  el.srcObject = live;
  boundStream = live;
  video = el;
  await el.play().catch(() => undefined);
  if (gen !== startGen) {
    el.pause();
    el.srcObject = null;
    if (video === el) video = null;
    return;
  }
  visionStore.set({ status: 'running', backend: tracker.backend, videoW: el.videoWidth, videoH: el.videoHeight });
  rebuildMap();
  running = true;
  lastMediaTime = -1;
  lastHandsAt = 0;
  stats = { n: 0, ms: 0, t0: performance.now() };
  schedule();
}

function schedule(): void {
  if (!running || !video) return;
  const v = video as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: (now: number, meta: VideoFrameMeta) => void) => number;
  };
  if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(step);
  else requestAnimationFrame((t) => step(t));
}

function decayHands(now: number): void {
  if (!latest) return;
  const age = now - lastHandsAt;
  if (age > STALE_HANDS_MS) {
    latest = null;
    return;
  }
  const factor = 1 - age / STALE_HANDS_MS;
  latest = { ...latest, handScore: latest.handScore * factor };
}

function step(now: number, meta?: VideoFrameMeta): void {
  if (!running || !video || !tracker) return;
  const wall = now;
  const mediaTime = meta?.mediaTime;
  if (mediaTime !== undefined) {
    if (mediaTime <= lastMediaTime) { schedule(); return; }
    lastMediaTime = mediaTime;
  }
  const maxFps = settingsStore.get().vision.maxFps;
  if (wall - lastRun >= 1000 / maxFps - 2 && video.readyState >= 2) {
    lastRun = wall;
    const w = video.videoWidth, h = video.videoHeight;
    if (w !== visionStore.get().videoW || h !== visionStore.get().videoH) { visionStore.set({ videoW: w, videoH: h }); rebuildMap(); }
    const t0 = performance.now();
    let hands: DetectedHand[] = [];
    const inferStamp = mediaTime !== undefined ? mediaTime * 1000 : wall;
    try {
      hands = tracker.detect(video, inferStamp);
    } catch (e) {
      visionStore.set({ status: 'error', error: `Hand tracking failed: ${(e as Error).message}` });
      stopVision(false);
      return;
    }
    const t1 = performance.now();
    stats.n++; stats.ms += t1 - t0;
    const s = settingsStore.get();
    if (hands.length) {
      lastHandsAt = wall;
      latest = map ? estimateFingers(pickFrettingHand(hands, map, w, h, s.fretCount), map, w, h, wall, { fretCount: s.fretCount }, latest) : null;
    } else {
      decayHands(wall);
    }
    if (wall - lastUi > 66) {
      lastUi = wall;
      const secs = (wall - stats.t0) / 1000;
      const patch: Partial<VisionState> = { frame: latest, hands };
      if (secs > 1) { patch.fps = stats.n / secs; patch.inferMs = stats.ms / Math.max(1, stats.n); stats = { n: 0, ms: 0, t0: wall }; }
      visionStore.set(patch);
    }
  }
  schedule();
}

export function stopVision(resetStatus = true): void {
  startGen++;
  running = false;
  latest = null;
  lastMediaTime = -1;
  lastHandsAt = 0;
  boundStream = null;
  if (video) { video.pause(); video.srcObject = null; video = null; }
  visionStore.set({ ...(resetStatus ? { status: 'off' as const, error: null } : {}), frame: null, hands: [], fps: 0, calibStep: null, pending: {} });
}

/** Release the model too (page left). */
export function disposeVision(): void {
  stopVision();
  const t = tracker;
  tracker = null;
  const p = trackerPromise;
  trackerPromise = null;
  t?.close();
  if (!t && p) void p.then((x) => x.close()).catch(() => undefined);
}

cameraStore.subscribe(() => {
  const stream = cameraStore.get().stream;
  if (!stream) {
    if (running || visionStore.get().status === 'loading') stopVision();
    boundStream = null;
    return;
  }
  if (running && video && stream !== boundStream) {
    boundStream = stream;
    video.srcObject = stream;
    lastMediaTime = -1;
    void video.play().catch(() => undefined);
  }
});

/** Camera evidence and hand location for a note detected now, or null when there is none usable. */
export function currentVisionContext(capo: number): ReturnType<typeof visionContext> {
  const v = settingsStore.get().vision;
  if (!running || !v.fusion || !map) return null;
  const fps = visionStore.get().fps;
  const maxAgeMs = fps > 0 ? Math.max(250, Math.min(1000, 2500 / fps)) : 1000;
  return visionContext(latest, performance.now(), capo, { weight: v.weight, maxAgeMs });
}

// ------------------------------------------------------------------ calibration

export function beginCalibration(): void {
  visionStore.set({ calibStep: 0, pending: {} });
}

export function cancelCalibration(): void {
  visionStore.set({ calibStep: null, pending: {} });
}

/** A calibration click, in raw video pixels. */
export function calibrationPoint(p: Pt): void {
  const { calibStep, pending, videoW, videoH } = visionStore.get();
  if (calibStep === null) return;
  const key = CALIBRATION_STEPS[calibStep].key;
  const next = { ...pending, [key]: p };
  if (calibStep < CALIBRATION_STEPS.length - 1) { visionStore.set({ calibStep: calibStep + 1, pending: next }); return; }
  const s = settingsStore.get();
  const cal = { points: next as CalibrationPoints, refFret: s.vision.refFret, width: videoW, height: videoH, strings: s.tuning.length, at: Date.now() };
  const r = buildBoardMap(cal);
  if (typeof r === 'string') { visionStore.set({ calibStep: null, pending: {}, calibError: r }); return; }
  visionStore.set({ calibStep: null, pending: {} });
  setSettings({ vision: { ...s.vision, calibration: cal } });
}

export function clearCalibration(): void {
  const s = settingsStore.get();
  setSettings({ vision: { ...s.vision, calibration: null } });
}
