import { createStore, useStore } from '../store/createStore';

/**
 * Optional webcam for lesson recordings (Phase 8, §33). The camera is opened only
 * by an explicit click (never restored automatically after a reload), video only
 * (the microphone is never requested here), and every track is stopped on Stop.
 */
export interface CameraState {
  on: boolean;
  starting: boolean;
  error: string | null;
  devices: { id: string; label: string }[];
  /** actual resolution delivered by the camera */
  width: number;
  height: number;
  stream: MediaStream | null;
}

export const cameraStore = createStore<CameraState>({ on: false, starting: false, error: null, devices: [], width: 0, height: 0, stream: null });
export const useCamera = <S,>(sel: (s: CameraState) => S) => useStore(cameraStore, sel);

export const RESOLUTIONS: { id: string; label: string; w: number; h: number }[] = [
  { id: '480p', label: '640 × 480', w: 640, h: 480 },
  { id: '720p', label: '1280 × 720', w: 1280, h: 720 },
  { id: '1080p', label: '1920 × 1080', w: 1920, h: 1080 },
];

export async function listCameras(): Promise<void> {
  try {
    const all = await navigator.mediaDevices?.enumerateDevices?.();
    const cams = (all ?? []).filter((d) => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
    cameraStore.set({ devices: cams });
  } catch { /* enumerate not available */ }
}

/** bumped by every start and stop; a getUserMedia answer for an older request is released, not shown */
let camToken = 0;

export async function startCamera(deviceId: string, resolution: string): Promise<void> {
  stopCamera();
  const token = camToken;
  if (!navigator.mediaDevices?.getUserMedia) { cameraStore.set({ error: 'This browser cannot open a camera (needs HTTPS or localhost).' }); return; }
  const r = RESOLUTIONS.find((x) => x.id === resolution) ?? RESOLUTIONS[1];
  cameraStore.set({ starting: true, error: null });
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), width: { ideal: r.w }, height: { ideal: r.h } },
    });
    if (token !== camToken) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const st = stream.getVideoTracks()[0]?.getSettings?.() ?? {};
    stream.getVideoTracks()[0]?.addEventListener('ended', () => { if (cameraStore.get().stream === stream) stopCamera('The camera was disconnected.'); });
    cameraStore.set({ on: true, starting: false, stream, width: st.width ?? 0, height: st.height ?? 0 });
    void listCameras(); // labels become available after permission
  } catch (e) {
    if (token !== camToken) return;
    const name = (e as DOMException).name;
    const msg = name === 'NotAllowedError' ? 'Camera permission was denied. Allow it in the browser’s site settings to use the webcam.'
      : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'No camera matches this choice. Pick another camera or resolution.'
      : name === 'NotReadableError' ? 'The camera is in use by another application.'
      : `Could not open the camera (${name || (e as Error).message}).`;
    cameraStore.set({ on: false, starting: false, error: msg, stream: null });
  }
}

export function stopCamera(error: string | null = null): void {
  camToken++;
  const s = cameraStore.get().stream;
  s?.getTracks().forEach((t) => t.stop());
  cameraStore.set({ on: false, starting: false, stream: null, width: 0, height: 0, error });
}
