import type { TabEvent } from '../guitar/TablatureGenerator';

const OPEN = [40, 45, 50, 55, 59, 64];
const ARTS = ['picked', 'picked', 'picked', 'hammer-on', 'pull-off', 'slide', 'bend', 'vibrato', 'palm-mute'];

/** Deterministic tab for synth timing: `notes` notes over `seconds`, a `contourShare` of them with a measured pitch contour of `points` steps. */
export function synthCorpus(notes: number, seconds: number, contourShare: number, points: number, seed = 7): TabEvent[] {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const step = seconds / notes;
  const tab: TabEvent[] = [];
  for (let i = 0; i < notes; i++) {
    const string = Math.floor(rnd() * 6), fret = Math.floor(rnd() * 13);
    const art = ARTS[Math.floor(rnd() * ARTS.length)];
    const contour = rnd() < contourShare
      ? Array.from({ length: points }, (_, k) => Math.round(art === 'bend' ? Math.min(200, k * 12) : 25 * Math.sin(k * 0.7) + (rnd() - 0.5) * 10))
      : undefined;
    tab.push({
      id: i + 1, midi: OPEN[string] + fret, string, fret, start: i * step + rnd() * step * 0.3, duration: 0.3 + rnd() * 0.9,
      confirmed: false, articulation: art === 'picked' ? undefined : art, velocity: 0.4 + rnd() * 0.4, pitchCents: contour,
    });
  }
  return tab;
}
