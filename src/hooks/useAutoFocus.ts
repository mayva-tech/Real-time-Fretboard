import { useMemo } from 'react';
import { useLive, useSettings } from '../store/AppStore';

/**
 * Automatic fretboard focus (Phase 5, §23): a window of `focusFrets` frets around the
 * estimated playing region (smoothed by RegionTracker, so single far notes do not
 * move the view). Returns null when focus is off or there is no estimate yet.
 */
export function focusWindow(region: { lo: number; hi: number } | null, frets: number, fretCount: number): [number, number] | null {
  if (!region) return null;
  const n = Math.max(4, Math.min(fretCount, Math.round(frets)));
  if (region.lo <= 0) return [0, n];
  const centre = (region.lo + region.hi) / 2;
  const lo = Math.max(0, Math.min(fretCount - n, Math.round(centre - n / 2)));
  return [lo, lo + n];
}

export function useAutoFocus(): [number, number] | null {
  const on = useSettings((s) => s.autoFocus);
  const frets = useSettings((s) => s.focusFrets);
  const fretCount = useSettings((s) => s.fretCount);
  const region = useLive((l) => l.region);
  const lo = region?.lo, hi = region?.hi;
  return useMemo(() => (on && lo !== undefined && hi !== undefined ? focusWindow({ lo, hi }, frets, fretCount) : null), [on, lo, hi, frets, fretCount]);
}
