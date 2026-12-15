import { Lock, LockOpen } from 'lucide-react';
import { setSettings, useLive, useSettings } from '../store/AppStore';

/** Estimated playing region (from pitch + phrase continuity) with a manual lock. */
export function PlayingRegionBadge() {
  const region = useLive((l) => l.region);
  const lock = useSettings((s) => s.regionLock);
  const label = region?.label ?? (lock ? `Frets ${lock[0]}–${lock[1]}` : 'Region: —');
  const toggle = () => {
    if (lock) setSettings({ regionLock: null });
    else if (region) setSettings({ regionLock: [region.lo, region.hi] });
  };
  return (
    <span data-testid="playing-region" title="Estimated from the notes you play (pitch and phrase continuity), not a measured hand position. Lock it to keep positions in this area."
      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 ring-1 ${lock ? 'bg-amber-500/10 text-amber-200 ring-amber-400/30' : 'text-zinc-300 ring-white/10'}`}>
      <span className="text-zinc-500">{lock ? 'Locked' : 'Est. region'}</span> {label}
      <button data-testid="region-lock" aria-label={lock ? 'Unlock playing region' : 'Lock playing region'} disabled={!lock && !region} onClick={toggle}
        className="rounded p-0.5 hover:bg-white/10 disabled:opacity-40">
        {lock ? <Lock size={12} /> : <LockOpen size={12} />}
      </button>
    </span>
  );
}
