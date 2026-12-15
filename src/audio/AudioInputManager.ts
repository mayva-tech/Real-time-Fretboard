import type { PermissionState } from '../store/AppStore';

export interface CompatReport {
  secureContext: boolean;
  getUserMedia: boolean;
  audioWorklet: boolean;
  webMidi: boolean;
  broadcastChannel: boolean;
  indexedDb: boolean;
  webAssembly: boolean;
  videoFrameCallback: boolean;
  serviceWorker: boolean;
}

export function compatibility(): CompatReport {
  const w = typeof window !== 'undefined' ? window : undefined;
  return {
    secureContext: !!w?.isSecureContext,
    getUserMedia: !!navigator.mediaDevices?.getUserMedia,
    audioWorklet: typeof AudioWorkletNode !== 'undefined',
    webMidi: typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator,
    broadcastChannel: typeof BroadcastChannel !== 'undefined',
    indexedDb: typeof indexedDB !== 'undefined',
    webAssembly: typeof WebAssembly !== 'undefined',
    videoFrameCallback: typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
    serviceWorker: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  };
}

export async function queryMicPermission(): Promise<PermissionState> {
  if (!window.isSecureContext) return 'insecure';
  if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
  try {
    const st = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    if (st) return st.state as PermissionState;
  } catch {
    /* Firefox/Safari may not support querying microphone */
  }
  return 'unknown';
}

export async function listInputDevices(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'audioinput');
}

/**
 * Opens an audio input with browser voice processing disabled — echo
 * cancellation, AGC and noise suppression all distort a guitar's pitch/envelope.
 */
export async function openInput(deviceId: string): Promise<MediaStream> {
  const audio: MediaTrackConstraints = {
    echoCancellation: false,
    autoGainControl: false,
    noiseSuppression: false,
    channelCount: { ideal: 2 },
  };
  if (deviceId) audio.deviceId = { exact: deviceId };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio });
  } catch (e) {
    // the remembered device may have been unplugged: fall back to the default input
    if (deviceId && (e as DOMException).name === 'OverconstrainedError') {
      return navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: undefined } });
    }
    throw e;
  }
}

export function describeMicError(e: unknown): string {
  const name = (e as DOMException)?.name;
  switch (name) {
    case 'NotAllowedError':
      return 'Microphone access was blocked. Click the microphone/lock icon in the address bar, allow microphone access for this site, then press Start Listening again.';
    case 'NotFoundError':
      return 'No audio input device was found. Connect a microphone or audio interface and try again.';
    case 'NotReadableError':
      return 'The audio device is in use by another application or could not be opened. Close other apps using it and retry.';
    case 'OverconstrainedError':
      return 'The selected audio device is no longer available. Choose another input.';
    case 'SecurityError':
      return 'Microphone access requires HTTPS or http://localhost.';
    default:
      return `Could not start audio input: ${(e as Error)?.message ?? String(e)}`;
  }
}
