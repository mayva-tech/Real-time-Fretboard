/** Pure mixer logic: track states, mute/solo gains and one-click presets. */
export const STEM_ORDER = ['original', 'guitar', 'vocals', 'drums', 'bass', 'piano', 'other'] as const;
export type TrackName = (typeof STEM_ORDER)[number];

export const TRACK_LABEL: Record<TrackName, string> = {
  original: 'Original mix', guitar: 'Guitar (AI estimate)', vocals: 'Vocals', drums: 'Drums', bass: 'Bass', piano: 'Piano', other: 'Other instruments',
};
export const TRACK_COLOR: Record<TrackName, string> = {
  original: '#a1a1aa', guitar: '#34d399', vocals: '#f472b6', drums: '#fbbf24', bass: '#60a5fa', piano: '#c084fc', other: '#94a3b8',
};

export interface TrackState { name: TrackName; volume: number; pan: number; muted: boolean; solo: boolean }

export type PresetId = 'original' | 'guitar-only' | 'guitar-removed' | 'no-vocals' | 'drums-bass' | 'vocals-guitar' | 'custom';
export const PRESETS: { id: PresetId; label: string; play: TrackName[] | null }[] = [
  { id: 'original', label: 'Original song', play: ['original'] },
  { id: 'guitar-only', label: 'Guitar only', play: ['guitar'] },
  { id: 'guitar-removed', label: 'Guitar removed', play: ['vocals', 'drums', 'bass', 'piano', 'other'] },
  { id: 'no-vocals', label: 'No vocals', play: ['guitar', 'drums', 'bass', 'piano', 'other'] },
  { id: 'drums-bass', label: 'Drums and bass', play: ['drums', 'bass'] },
  { id: 'vocals-guitar', label: 'Vocals and guitar', play: ['vocals', 'guitar'] },
  { id: 'custom', label: 'Custom mix', play: null },
];

export function defaultTracks(available: TrackName[]): TrackState[] {
  return STEM_ORDER.filter((n) => available.includes(n)).map((name) => ({ name, volume: 1, pan: 0, muted: name !== 'original', solo: false }));
}

/** Apply a preset: only the listed tracks are unmuted (volumes and pans are kept). */
export function applyPreset(tracks: TrackState[], id: PresetId): TrackState[] {
  const p = PRESETS.find((x) => x.id === id);
  if (!p || !p.play) return tracks;
  return tracks.map((t) => ({ ...t, muted: !p.play!.includes(t.name), solo: false }));
}

/** Effective gain per track: solo wins over mute; any solo silences non-solo tracks. */
export function trackGains(tracks: TrackState[]): Map<TrackName, number> {
  const anySolo = tracks.some((t) => t.solo);
  return new Map(tracks.map((t) => [t.name, (anySolo ? t.solo : !t.muted) ? Math.max(0, t.volume) : 0]));
}

/** The preset that matches the current state, or 'custom'. */
export function matchPreset(tracks: TrackState[]): PresetId {
  const on = new Set([...trackGains(tracks)].filter(([, g]) => g > 0).map(([n]) => n));
  for (const p of PRESETS) {
    if (!p.play) continue;
    const want = p.play.filter((n) => tracks.some((t) => t.name === n));
    if (want.length === on.size && want.every((n) => on.has(n))) return p.id;
  }
  return 'custom';
}
