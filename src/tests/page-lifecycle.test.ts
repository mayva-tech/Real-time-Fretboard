import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Controller } from '../store/LiveController';
import { DEFAULT_SETTINGS, settingsStore } from '../store/AppStore';

function pageEvent(type: 'pagehide' | 'pageshow', persisted: boolean): Event {
  const e = new Event(type);
  Object.defineProperty(e, 'persisted', { value: persisted });
  return e;
}

function overlayChannel(c: Controller): BroadcastChannel | null {
  return (c.overlay as unknown as { ch: BroadcastChannel | null }).ch;
}

describe('pagehide / pageshow (KI-25)', () => {
  let c: Controller;
  let win: EventTarget;

  beforeEach(() => {
    win = new EventTarget();
    Object.assign(win, { isSecureContext: false });
    vi.stubGlobal('window', win);
    settingsStore.set({ ...DEFAULT_SETTINGS });
    c = new Controller();
  });

  afterEach(() => {
    c.dispose();
    vi.unstubAllGlobals();
  });

  it('bfcache pagehide+pageshow keeps settings and overlay state (does not dispose)', async () => {
    expect(overlayChannel(c)).not.toBeNull();
    win.dispatchEvent(pageEvent('pagehide', true));
    await new Promise((r) => setTimeout(r, 0));
    expect(overlayChannel(c)).not.toBeNull();

    const sent: unknown[] = [];
    const orig = c.overlay.send.bind(c.overlay);
    c.overlay.send = ((settings, active, released) => {
      sent.push(settings);
      orig(settings, active, released);
    }) as typeof c.overlay.send;

    win.dispatchEvent(pageEvent('pageshow', true));
    expect(sent.length).toBeGreaterThan(0);

    const before = c.positions.region.confirmNotes;
    settingsStore.set({ focusNotes: before === 4 ? 9 : 4 });
    expect(c.positions.region.confirmNotes).toBe(settingsStore.get().focusNotes);
  });

  it('a real pagehide (not bfcache) disposes: settings no longer reach the controller', () => {
    const before = c.positions.region.confirmNotes;
    win.dispatchEvent(pageEvent('pagehide', false));
    expect(overlayChannel(c)).toBeNull();
    settingsStore.set({ focusNotes: before === 4 ? 9 : 4 });
    expect(c.positions.region.confirmNotes).toBe(before);
  });
});
