import { useEffect, useState } from 'react';

/** Re-renders every `ms` while `active` is true; returns performance.now(). */
export function useNow(active: boolean, ms = 100): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(performance.now()), ms);
    return () => clearInterval(id);
  }, [active, ms]);
  return active ? now : performance.now();
}
