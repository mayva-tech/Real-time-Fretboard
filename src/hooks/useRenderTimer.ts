import { useLayoutEffect } from 'react';

/**
 * Debug-only render timing (Phase 5, §25): time from the start of a component's
 * render to the end of its DOM commit, pushed to `window.__renderTimes[name]`
 * when that array exists (the e2e test creates it). No cost otherwise.
 */
type Sink = Record<string, number[]> | undefined;
const sink = (): Sink => (typeof window !== 'undefined' ? (window as unknown as { __renderTimes?: Record<string, number[]> }).__renderTimes : undefined);

export function renderClock(): number {
  return sink() ? performance.now() : 0;
}

export function useRenderTimer(name: string, start: number): void {
  useLayoutEffect(() => {
    const s = sink();
    if (!s || !start) return;
    (s[name] ??= []).push(performance.now() - start);
  });
}
