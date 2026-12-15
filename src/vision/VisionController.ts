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
let video: HTMLVideoElement | null = null;
let running = false;
let latest: FingerFrame | null = null;
let map: BoardMap | null = null;
let lastUi = 0;
let lastRun = 0;
let stats = { n: 0, ms: 0, t0: 0 };

/** Current board mapping (rebuilt when the calibration or the video size changes). */
export function boardMap(): BoardMap | null {
  return map;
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
  if (running) return;
  visionStore.set({ status: 'loading', error: null });
  try {
    tracker ??= await createMediaPipeTracker();
  } catch (e) {
    visionStore.set({ status: 'error', error: `Hand tracking could not start: ${(e as Error).message}` });
    return;
  }
  if (!cameraStore.get().stream) { visionStore.set({ status: 'off' }); return; }
  video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = cameraStore.get().stream;
  await video.play().catch(() => undefined);
  visionStore.set({ status: 'running', backend: tracker.backend, videoW: video.videoWidth, videoH: video.videoHeight });
  rebuildMap();
  running = true;
  stats = { n: 0, ms: 0, t0: performance.now() };
  schedule();
}

function schedule(): void {
  if (!running || !video) return;
  const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
  if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(step);
  else requestAnimationFrame(step);
}

function step(): void {
  if (!running || !video || !tracker) return;
  const now = performance.now();
  const maxFps = settingsStore.get().vision.maxFps;
  if (now - lastRun >= 1000 / maxFps - 2 && video.readyState >= 2) {
    lastRun = now;
    const w = video.videoWidth, h = video.videoHeight;
    if (w !== visionStore.get().videoW || h !== visionStore.get().videoH) { visionStore.set({ videoW: w, videoH: h }); rebuildMap(); }
    const t0 = performance.now();
    let hands: DetectedHand[] = [];
    try {
      hands = tracker.detect(video, t0);
    } catch (e) {
      visionStore.set({ status: 'error', error: `Hand tracking failed: ${(e as Error).message}` });
      stopVision(false);
      return;
    }
    const t1 = performance.now();
    stats.n++; stats.ms += t1 - t0;
    const s = settingsStore.get();
    latest = map ? estimateFingers(pickFrettingHand(hands, map, w, h, s.fretCount), map, w, h, t0, { fretCount: s.fretCount }, latest) : null;
    if (now - lastUi > 66) {
      lastUi = now;
      const secs = (now - stats.t0) / 1000;
      const patch: Partial<VisionState> = { frame: latest, hands };
      if (secs > 1) { patch.fps = stats.n / secs; patch.inferMs = stats.ms / Math.max(1, stats.n); stats = { n: 0, ms: 0, t0: now }; }
      visionStore.set(patch);
    }
  }
  schedule();
}

export function stopVision(resetStatus = true): void {
  running = false;
  latest = null;
  if (video) { video.pause(); video.srcObject = null; video = null; }
  visionStore.set({ ...(resetStatus ? { status: 'off' as const, error: null } : {}), frame: null, hands: [], fps: 0, calibStep: null, pending: {} });
}

/** Release the model too (page left). */
export function disposeVision(): void {
  stopVision();
  tracker?.close();
  tracker = null;
}

// stop with the camera
cameraStore.subscribe(() => { if (!cameraStore.get().stream && running) stopVision(); });

/** Camera evidence and hand location for a note detected now, or null when there is none usable. */
export function currentVisionContext(capo: number): ReturnType<typeof visionContext> {
  const v = settingsStore.get().vision;
  if (!running || !v.fusion || !map) return null;
  // a slow device processes few frames: accept a frame up to ~2.5 frame intervals old (≤ 1 s)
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
