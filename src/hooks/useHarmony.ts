import { useMemo } from 'react';
import { useLive, useSettings } from '../store/AppStore';

/** MIDI note of the most recent sounding note (a primitive, so subscribers re-render only when it changes). */
export const useLastMidi = () => useLive((l) => (l.activeNotes.length ? l.activeNotes[l.activeNotes.length - 1].midi : null));
import { useImprov } from '../store/improvStore';
import { useBacking } from '../backing/BackingController';
import { detectChords } from '../theory/ChordEngine';
import { diatonicChords } from '../theory/CircleOfFifths';
import { getScale } from '../theory/ScaleEngine';

export type HarmonySource = 'backing' | 'progression' | 'detected' | 'key';
export interface Harmony { rootPc: number; typeId: string; source: HarmonySource }

/**
 * The chord the theory assistant explains notes against (Phase 6, §26), in order of priority:
 * the backing-track timeline, the improvisation progression, a chord detected from
 * simultaneous notes, otherwise the tonic chord of the selected key.
 */
export function pickHarmony(o: {
  backing: { rootPc: number; typeId: string } | null;
  progression: { rootPc: number; typeId: string } | null;
  detected: { rootPc: number; typeId: string } | null;
  keyPc: number;
  minor: boolean;
}): Harmony {
  if (o.backing) return { ...o.backing, source: 'backing' };
  if (o.progression) return { ...o.progression, source: 'progression' };
  if (o.detected) return { ...o.detected, source: 'detected' };
  const tonic = diatonicChords(o.keyPc, o.minor ? 'minor' : 'major', false)[0];
  return { rootPc: tonic.rootPc, typeId: tonic.type.id, source: 'key' };
}

export function useHarmony(): Harmony {
  const timeline = useBacking((b) => b.timeline);
  const bIndex = useBacking((b) => b.index);
  const loaded = useBacking((b) => b.name !== null);
  const improv = useSettings((s) => s.improvEnabled);
  const prog = useSettings((s) => s.progression);
  const pIndex = useImprov((s) => s.index);
  const keyPc = useSettings((s) => s.keyPc);
  const scaleId = useSettings((s) => s.scaleId);
  const customScale = useSettings((s) => s.customScale);
  // a primitive selector: re-render only when the set of sounding pitches changes, not on every pitch update
  const chordKey = useLive((l) => (l.activeNotes.length >= 2 ? l.activeNotes.map((a) => a.midi).join(',') : ''));
  return useMemo(() => {
    const b = loaded && bIndex >= 0 ? timeline[bIndex] : null;
    const p = improv && prog.length ? prog[pIndex % prog.length] : null;
    const cand = chordKey ? detectChords(chordKey.split(',').map(Number), false, 1)[0] : undefined;
    return pickHarmony({
      backing: b ? { rootPc: b.rootPc, typeId: b.typeId } : null,
      progression: p,
      detected: cand ? { rootPc: cand.rootPc, typeId: cand.type.id } : null,
      keyPc,
      minor: getScale(scaleId, customScale).minorish,
    });
  }, [timeline, bIndex, loaded, improv, prog, pIndex, chordKey, keyPc, scaleId, customScale]);
}
