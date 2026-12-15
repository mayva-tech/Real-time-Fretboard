import type { DetectedHand } from './FingerEstimator';

/**
 * Hand-landmark tracker (Phase 9, §34). Extension point: anything that turns a video
 * frame into 21-point hand landmarks can implement `HandTracker` (another model, an
 * OpenCV pipeline, a test double).
 *
 * The default implementation is MediaPipe Hand Landmarker (Apache-2.0), loaded on
 * demand from this app's own files (public/vision/, see scripts/vision-assets.mjs),
 * so nothing is fetched until the player turns tracking on and video frames never
 * leave the device.
 */
export interface HandTracker {
  readonly backend: string;
  detect(frame: HTMLVideoElement, timeMs: number): DetectedHand[];
  close(): void;
}

const base = () => `${import.meta.env.BASE_URL ?? '/'}vision/`.replace(/\/\/+/g, '/');

export async function createMediaPipeTracker(numHands = 2): Promise<HandTracker> {
  const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
  const fileset = await FilesetResolver.forVisionTasks(`${base()}wasm`);
  // fetched here (not by MediaPipe) so a missing model gives a clear message and the
  // service worker can serve it offline after the first use
  const res = await fetch(`${base()}hand_landmarker.task`).catch(() => null);
  if (!res?.ok) throw new Error(res ? 'The hand-tracking model is not installed. Run `npm run vision:assets` and rebuild.' : 'The hand-tracking model could not be loaded (offline before its first use?).');
  const modelAssetBuffer = new Uint8Array(await res.arrayBuffer());
  const opts = (delegate: 'GPU' | 'CPU') => ({
    baseOptions: { modelAssetBuffer, delegate },
    runningMode: 'VIDEO' as const,
    numHands,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  let backend = 'GPU';
  let lm;
  try {
    lm = await HandLandmarker.createFromOptions(fileset, opts('GPU'));
  } catch {
    backend = 'CPU';
    lm = await HandLandmarker.createFromOptions(fileset, opts('CPU'));
  }
  let last = -1;
  return {
    backend,
    detect(frame, timeMs) {
      // MediaPipe requires strictly increasing timestamps
      const t = Math.max(timeMs, last + 1);
      last = t;
      const r = lm.detectForVideo(frame, t);
      return r.landmarks.map((l, i) => ({
        landmarks: l.map((p) => ({ x: p.x, y: p.y, z: p.z })),
        score: r.handedness[i]?.[0]?.score ?? 0,
        handedness: r.handedness[i]?.[0]?.categoryName,
      }));
    },
    close() { lm.close(); },
  };
}
