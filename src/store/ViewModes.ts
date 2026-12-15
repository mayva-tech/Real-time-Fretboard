import type { Settings, ViewMode } from './AppStore';

/**
 * Performance-mode view presets (Phase 5, §22). Each preset is a plain settings patch,
 * so it can be tested and every value stays adjustable afterwards. Orientation, theme
 * and the minimal overlay are independent choices and are not part of a preset.
 */
export const VIEW_MODES: { id: ViewMode; label: string; hint: string }[] = [
  { id: 'full', label: 'Full neck', hint: 'Whole fretboard, no automatic zoom.' },
  { id: 'auto-focus', label: 'Automatic focus', hint: 'Zooms to the estimated playing region and follows it.' },
  { id: 'manual-range', label: 'Manual fret range', hint: 'Shows only the frets you choose.' },
  { id: 'chord-shape', label: 'Chord shape', hint: 'Highlights chord tones; best with Auto or Polyphonic detection.' },
  { id: 'scale-practice', label: 'Scale practice', hint: 'Scale outline with the root, no chord overlay.' },
  { id: 'improvisation', label: 'Improvisation', hint: 'Follows the progression and shows target notes.' },
  { id: 'note-trails', label: 'Note trails', hint: 'Played notes stay on the neck longer and fade out.' },
];

export function viewModePatch(mode: ViewMode, s: Pick<Settings, 'fretCount' | 'viewRange' | 'fadeSec'>): Partial<Settings> {
  const whole: [number, number] = [0, s.fretCount];
  switch (mode) {
    case 'full':
      return { viewMode: mode, autoFocus: false, viewRange: whole };
    case 'auto-focus':
      return { viewMode: mode, autoFocus: true, viewRange: whole };
    case 'manual-range': {
      // keep a range the user already narrowed, otherwise start with the first 12 frets
      const narrowed = s.viewRange[0] > 0 || s.viewRange[1] < s.fretCount;
      return { viewMode: mode, autoFocus: false, viewRange: narrowed ? s.viewRange : [0, Math.min(12, s.fretCount)] };
    }
    case 'chord-shape':
      return { viewMode: mode, autoFocus: false, viewRange: whole, showChord: true, showScale: false, improvEnabled: false };
    case 'scale-practice':
      return { viewMode: mode, autoFocus: false, showScale: true, showChord: false, improvEnabled: false };
    case 'improvisation':
      return { viewMode: mode, autoFocus: true, viewRange: whole, showScale: true, improvEnabled: true };
    case 'note-trails':
      return { viewMode: mode, showRecent: true, fadeSec: Math.max(6, s.fadeSec) };
  }
}
