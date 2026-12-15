/**
 * Maps MIDI channels to physical strings. Most per-string guitar pickups /
 * converters (Roland GK, Fishman TriplePlay, Jamstik…) send string 1 (high E)
 * on channel 1 … string 6 (low E) on channel 6 in "mono"/per-string mode.
 *
 * map[index] = channel, where index 0 = lowest-pitched string.
 */
export function stringForChannel(channel: number, map: number[]): number | null {
  const i = map.indexOf(channel);
  return i >= 0 ? i : null;
}

export function defaultChannelMap(strings = 6): number[] {
  return Array.from({ length: strings }, (_, i) => strings - i);
}
