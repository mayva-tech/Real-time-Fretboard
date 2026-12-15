import type { ActiveNote, ReleasedNote, Settings } from './AppStore';

export const CHANNEL = 'fretboard-live';

export interface OverlayMessage {
  type: 'state';
  settings: Settings;
  active: ActiveNote[];
  released: ReleasedNote[];
  /** sender's performance.now() — `released[].end` is on this clock */
  mainNow: number;
}

/**
 * Main app → overlay windows. Uses BroadcastChannel (same-origin, local only):
 * the overlay never opens the microphone, it only renders received note events.
 */
export class OverlayBridge {
  private ch: BroadcastChannel | null = null;
  private pending = false;
  private last: Omit<OverlayMessage, 'type' | 'mainNow'> | null = null;
  onRequestState: (() => void) | null = null;

  constructor() {
    if (typeof BroadcastChannel !== 'undefined') {
      this.ch = new BroadcastChannel(CHANNEL);
      this.ch.onmessage = (e) => {
        if (e.data?.type === 'hello') this.onRequestState?.();
      };
    }
  }

  send(settings: Settings, active: ActiveNote[], released: ReleasedNote[]): void {
    this.last = { settings, active, released };
    if (this.pending || !this.ch) return;
    this.pending = true;
    const flush = () => {
      this.pending = false;
      if (this.last && this.ch) {
        const msg: OverlayMessage = { type: 'state', ...this.last, mainNow: performance.now() };
        this.ch.postMessage(msg);
      }
    };
    if (typeof requestAnimationFrame !== 'undefined' && document.visibilityState === 'visible') requestAnimationFrame(flush);
    else setTimeout(flush, 16);
  }

  close(): void {
    this.ch?.close();
    this.ch = null;
  }
}
