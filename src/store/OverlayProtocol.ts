import type { ActiveNote, ReleasedNote, Settings } from './AppStore';

/**
 * Overlay protocol v2 (Phase 8, §31). Main windows send state and a heartbeat;
 * overlay windows lock onto one main window (session) at a time.
 *
 * - session ids keep several open app tabs from fighting over one overlay
 * - a heartbeat every second lets the overlay detect a closed or frozen app and
 *   clear its notes instead of showing a stuck note forever
 * - sequence numbers drop out-of-order or duplicated messages (WebSocket relays)
 * - after a timeout the overlay accepts the next session it hears (reconnection)
 */
export const PROTOCOL = 2;
export const HEARTBEAT_MS = 1000;
export const STALE_MS = 3000;

export interface StateMessage {
  v: 2;
  type: 'state';
  session: string;
  seq: number;
  settings: Settings;
  active: ActiveNote[];
  released: ReleasedNote[];
  /** sender's performance.now(); `released[].end` is on this clock */
  mainNow: number;
}
export interface HeartbeatMessage { v: 2; type: 'heartbeat'; session: string; seq: number; mainNow: number; listening: boolean }
export interface ByeMessage { v: 2; type: 'bye'; session: string }
export interface HelloMessage { type: 'hello'; overlay: string }
export type OverlayWire = StateMessage | HeartbeatMessage | ByeMessage | HelloMessage;

export function newSessionId(): string {
  const r = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return r.slice(0, 12);
}

export type LinkStatus = 'waiting' | 'connected' | 'disconnected';

/** Overlay-side session tracking. Pure: the caller passes the time. */
export class OverlayReceiver {
  session: string | null = null;
  status: LinkStatus = 'waiting';
  /** other sessions heard while locked (several app tabs open) */
  others = new Set<string>();
  private lastSeen = 0;
  private lastSeq = -1;
  private readonly pinned: string | null;

  constructor(pinned: string | null = null) {
    this.pinned = pinned;
  }

  /**
   * Returns the state to render for a message, 'clear' when notes must be removed,
   * or null when the message is ignored.
   */
  receive(m: OverlayWire, now: number): StateMessage | 'clear' | null {
    if (m.type === 'hello') return null;
    if ((m as { v?: number }).v !== PROTOCOL) return null;
    if (this.pinned && m.session !== this.pinned) return null;
    if (this.session && m.session !== this.session) {
      // locked onto another app tab: switch only when the current one has gone quiet
      if (this.status === 'connected') { this.others.add(m.session); return null; }
    }
    if (m.type === 'bye') {
      if (m.session !== this.session) return null;
      this.status = 'disconnected';
      this.session = null;
      this.lastSeq = -1;
      return 'clear';
    }
    if (m.session !== this.session) {
      this.session = m.session;
      this.lastSeq = -1;
      this.others.delete(m.session);
    }
    if (m.seq <= this.lastSeq) return null;
    this.lastSeq = m.seq;
    this.lastSeen = now;
    this.status = 'connected';
    return m.type === 'state' ? m : null;
  }

  /** Call periodically. Returns 'clear' once when the session goes stale. */
  tick(now: number): 'clear' | null {
    if (this.status === 'connected' && now - this.lastSeen > STALE_MS) {
      this.status = 'disconnected';
      this.session = this.pinned;
      this.lastSeq = -1;
      this.others.clear();
      return 'clear';
    }
    return null;
  }
}
