import type { ActiveNote, ReleasedNote, Settings } from './AppStore';
import { HEARTBEAT_MS, PROTOCOL, newSessionId, type OverlayWire, type StateMessage } from './OverlayProtocol';
import { createStore } from './createStore';

export const CHANNEL = 'fretboard-live';

/** Bridge status for the settings UI. */
export const bridgeStatus = createStore({ ws: 'off' as 'off' | 'connecting' | 'open' | 'error', otherTabs: 0, overlays: 0 });

/**
 * Main app → overlay windows.
 * - BroadcastChannel (same browser, same origin; always on)
 * - optional WebSocket to the local bridge (`npm run bridge`), so an OBS Browser
 *   Source — a separate browser — can receive the same messages.
 * The overlay never opens the microphone; it only renders what it receives.
 */
export class OverlayBridge {
  readonly session = newSessionId();
  private ch: BroadcastChannel | null = null;
  private ws: WebSocket | null = null;
  private wsUrl: string | null = null;
  private wsRetry = 0;
  private wsTimer: ReturnType<typeof setTimeout> | null = null;
  private pending = false;
  private seq = 0;
  private last: { settings: Settings; active: ActiveNote[]; released: ReleasedNote[] } | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private otherSeen = new Map<string, number>();
  private overlaysSeen = new Map<string, number>();
  listening = false;
  onRequestState: (() => void) | null = null;

  constructor() {
    if (typeof BroadcastChannel !== 'undefined') {
      this.ch = new BroadcastChannel(CHANNEL);
      this.ch.onmessage = (e) => this.onWire(e.data as OverlayWire);
    }
    if (typeof window !== 'undefined') {
      this.heartbeat = setInterval(() => this.beat(), HEARTBEAT_MS);
      window.addEventListener('pagehide', this.onPageHide);
    }
  }

  private onPageHide = (): void => {
    this.post({ v: PROTOCOL, type: 'bye', session: this.session });
  };

  private onWire(m: OverlayWire): void {
    const now = Date.now();
    if (m?.type === 'hello') {
      const isNew = !this.overlaysSeen.has(m.overlay);
      this.overlaysSeen.set(m.overlay, now);
      if (isNew) this.onRequestState?.();
    } else if (m && 'session' in m && m.session !== this.session && m.type !== 'bye') {
      this.otherSeen.set(m.session, now);
    }
  }

  private beat(): void {
    const now = Date.now();
    for (const [k, t] of this.otherSeen) if (now - t > 3 * HEARTBEAT_MS) this.otherSeen.delete(k);
    for (const [k, t] of this.overlaysSeen) if (now - t > 12_000) this.overlaysSeen.delete(k);
    const st = bridgeStatus.get();
    if (st.otherTabs !== this.otherSeen.size || st.overlays !== this.overlaysSeen.size) bridgeStatus.set({ otherTabs: this.otherSeen.size, overlays: this.overlaysSeen.size });
    this.post({ v: PROTOCOL, type: 'heartbeat', session: this.session, seq: ++this.seq, mainNow: performance.now(), listening: this.listening });
  }

  private post(m: OverlayWire): void {
    this.ch?.postMessage(m);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  send(settings: Settings, active: ActiveNote[], released: ReleasedNote[]): void {
    this.last = { settings, active, released };
    if (this.pending) return;
    this.pending = true;
    const flush = () => {
      this.pending = false;
      if (!this.last) return;
      const msg: StateMessage = { v: PROTOCOL, type: 'state', session: this.session, seq: ++this.seq, ...this.last, mainNow: performance.now() };
      this.post(msg);
    };
    if (typeof requestAnimationFrame !== 'undefined' && typeof document !== 'undefined' && document.visibilityState === 'visible') requestAnimationFrame(flush);
    else setTimeout(flush, 16);
  }

  /** Connect to (or disconnect from, with null) the optional local WebSocket bridge. */
  setBridge(url: string | null): void {
    const u = url && /^wss?:\/\//.test(url) ? url : null;
    if (u === this.wsUrl) return;
    this.wsUrl = u;
    this.wsRetry = 0;
    this.connectWs();
  }

  private connectWs(): void {
    if (this.wsTimer) clearTimeout(this.wsTimer);
    this.wsTimer = null;
    if (this.ws) { this.ws.onclose = null; this.ws.close(); this.ws = null; }
    if (!this.wsUrl || typeof WebSocket === 'undefined') { bridgeStatus.set({ ws: 'off' }); return; }
    bridgeStatus.set({ ws: 'connecting' });
    const ws = new WebSocket(this.wsUrl);
    this.ws = ws;
    ws.onopen = () => { this.wsRetry = 0; bridgeStatus.set({ ws: 'open' }); this.onRequestState?.(); };
    ws.onmessage = (e) => { try { this.onWire(JSON.parse(String(e.data))); } catch { /* not ours */ } };
    ws.onerror = () => bridgeStatus.set({ ws: 'error' });
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      bridgeStatus.set({ ws: 'error' });
      // automatic reconnection with backoff (1 s → 10 s)
      const delay = Math.min(10_000, 1000 * 2 ** this.wsRetry++);
      this.wsTimer = setTimeout(() => this.connectWs(), delay);
    };
  }

  close(): void {
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.onPageHide);
    this.post({ v: PROTOCOL, type: 'bye', session: this.session });
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.ch?.close();
    this.ch = null;
    this.wsUrl = null;
    this.connectWs();
  }
}
