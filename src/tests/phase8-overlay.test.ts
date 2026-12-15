import { describe, expect, it } from 'vitest';
import { OverlayReceiver, STALE_MS, type OverlayWire } from '../store/OverlayProtocol';
import { DEFAULT_SETTINGS } from '../store/AppStore';

const state = (session: string, seq: number): OverlayWire => ({ v: 2, type: 'state', session, seq, settings: DEFAULT_SETTINGS, active: [], released: [], mainNow: 0 });
const beat = (session: string, seq: number): OverlayWire => ({ v: 2, type: 'heartbeat', session, seq, mainNow: 0, listening: true });

describe('overlay protocol (§31)', () => {
  it('locks onto the first app tab and ignores the others while it is alive', () => {
    const r = new OverlayReceiver();
    expect(r.receive(state('A', 1), 0)).not.toBeNull();
    expect(r.status).toBe('connected');
    expect(r.receive(state('B', 1), 10)).toBeNull();
    expect(r.others.has('B')).toBe(true);
    expect(r.session).toBe('A');
  });
  it('drops duplicated and out-of-order messages', () => {
    const r = new OverlayReceiver();
    r.receive(state('A', 5), 0);
    expect(r.receive(state('A', 5), 1)).toBeNull();
    expect(r.receive(state('A', 3), 2)).toBeNull();
    expect(r.receive(state('A', 6), 3)).not.toBeNull();
  });
  it('a silent app is detected, notes are cleared once, and the next app is accepted', () => {
    const r = new OverlayReceiver();
    r.receive(state('A', 1), 0);
    r.receive(beat('A', 2), 900);
    expect(r.tick(900 + STALE_MS - 1)).toBeNull();
    expect(r.tick(900 + STALE_MS + 1)).toBe('clear');
    expect(r.tick(900 + STALE_MS + 500)).toBeNull(); // only once
    expect(r.status).toBe('disconnected');
    expect(r.receive(state('B', 1), 5000)).not.toBeNull();
    expect(r.session).toBe('B');
  });
  it('the same app reconnecting after a reload starts a new sequence', () => {
    const r = new OverlayReceiver();
    r.receive(state('A', 40), 0);
    r.receive({ v: 2, type: 'bye', session: 'A' }, 10);
    expect(r.status).toBe('disconnected');
    expect(r.receive(state('A2', 1), 20)).not.toBeNull();
  });
  it('a bye clears the notes; a pinned session ignores other tabs', () => {
    const r = new OverlayReceiver('A');
    expect(r.receive(state('B', 1), 0)).toBeNull();
    r.receive(state('A', 1), 0);
    expect(r.receive({ v: 2, type: 'bye', session: 'A' }, 5)).toBe('clear');
  });
  it('ignores other protocol versions and hello messages', () => {
    const r = new OverlayReceiver();
    expect(r.receive({ type: 'hello', overlay: 'x' }, 0)).toBeNull();
    expect(r.receive({ ...state('A', 1), v: 1 } as unknown as OverlayWire, 0)).toBeNull();
    expect(r.status).toBe('waiting');
  });
});
