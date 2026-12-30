import { useCallback, useEffect, useRef, useState } from 'react';
import { controller, type PracticeNoteEvent } from '../store/LiveController';
import { liveStore, settingsStore } from '../store/AppStore';
import { hear, heardShare, skip, START, type Listening, type Step } from '../practice/ChordMelody';
import { analyzeSession } from '../practice/Analytics';
import { saveSession } from '../practice/PracticeDb';
import { KEY_NAMES, mod12 } from '../theory/NoteUtils';
import { degreeLabel, type ScaleContext } from '../theory/ScaleEngine';
import { midiToName } from '../utils/FrequencyUtils';

export interface ChordMelodyRun {
  running: boolean;
  state: Listening;
  /** the last detected note, and whether it belongs to the tune at that moment */
  last: { midi: number; ok: boolean } | null;
  saved: boolean;
  begin: () => Promise<void>;
  /** stop and save what was played */
  end: () => void;
  skip: () => void;
}

const count = (names: string[]): [string, number][] => {
  const m = new Map<string, number>();
  for (const n of names) m.set(n, (m.get(n) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
};

/**
 * Waits for the player: each step is passed when its melody note is heard in the live
 * input (microphone, interface, MIDI or simulation). Opens the input itself when
 * nothing is listening yet, and then closes it again at the end.
 */
export function useChordMelodyTrainer(steps: Step[], label: string, key: ScaleContext): ChordMelodyRun {
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<Listening>(START);
  const [last, setLast] = useState<ChordMelodyRun['last']>(null);
  const [saved, setSaved] = useState(false);
  const now = useRef<Listening>(START);
  const notes = useRef<PracticeNoteEvent[]>([]);
  const startedAt = useRef(0);
  const ownInput = useRef(false);

  const put = useCallback((s: Listening) => { now.current = s; setState(s); }, []);
  const closeInput = useCallback(() => {
    if (ownInput.current) void controller.stop();
    ownInput.current = false;
  }, []);

  const end = useCallback(() => {
    setRunning(false);
    closeInput();
    const played = notes.current;
    notes.current = [];
    if (!played.length) return;
    const s = settingsStore.get();
    const durationSec = (performance.now() - startedAt.current) / 1000;
    const degree = (m: number) => degreeLabel(key, mod12(m));
    const cents = played.map((n) => Math.abs(n.cents)).filter((c) => c > 0 && c < 50);
    const heat: Record<string, number> = {};
    for (const n of played) if (n.string !== undefined) heat[`${n.string}:${n.fret}`] = (heat[`${n.string}:${n.fret}`] ?? 0) + 1;
    saveSession({
      startedAt: Date.now() - durationSec * 1000, durationSec, exercise: `Chord melody: ${label}`, key: KEY_NAMES[key.rootPc], scale: key.scale.label,
      notesDetected: played.length, avgAbsCents: cents.length ? cents.reduce((a, b) => a + b, 0) / cents.length : null,
      exerciseAccuracy: heardShare(now.current), scaleCompatibility: played.filter((n) => key.pcs.has(mod12(n.midi))).length / played.length,
      timingStdMs: null, coverage: Object.keys(heat).length / (s.tuning.length * (s.fretCount + 1)),
      topNotes: count(played.map((n) => midiToName(n.midi, key.flats))), topDegrees: count(played.map((n) => degree(n.midi))), heat,
      analytics: analyzeSession(played.map((n) => ({ midi: n.midi, t: n.time, string: n.string, fret: n.fret, estimated: n.estimated })), durationSec, s.tuning.length, degree),
    }).then(() => setSaved(true), (e) => console.warn('Could not save practice session', e));
  }, [closeInput, key, label]);

  // another tune, part or step of the method: this run is over
  const endRef = useRef(end);
  useEffect(() => { endRef.current = end; }, [end]);
  useEffect(() => () => { setRunning(false); closeInput(); notes.current = []; put(START); setLast(null); setSaved(false); }, [steps, closeInput, put]);

  useEffect(() => {
    if (!running) return;
    return controller.subscribe((e) => {
      if (e.type !== 'on') return;
      const before = now.current;
      if (before.index >= steps.length) return;
      notes.current.push(e);
      const after = hear(before, steps, e.midi, e.time);
      if (after === before) return;
      put(after);
      setLast({ midi: e.midi, ok: after.other === before.other });
    });
  }, [running, steps, put]);

  // a moment for the last chord to be heard in full, then save
  const finished = running && steps.length > 0 && state.index >= steps.length;
  useEffect(() => {
    if (!finished) return;
    const t = setTimeout(() => endRef.current(), 400);
    return () => clearTimeout(t);
  }, [finished]);

  const begin = useCallback(async () => {
    put(START);
    setLast(null);
    setSaved(false);
    notes.current = [];
    startedAt.current = performance.now();
    setRunning(true);
    if (!liveStore.get().listening) {
      ownInput.current = true;
      await controller.start('live');
      // no permission or no input: the message is in liveStore.error
      if (!liveStore.get().listening) { ownInput.current = false; setRunning(false); }
    }
  }, [put]);

  return { running, state, last, saved, begin, end, skip: () => put(skip(now.current, steps)) };
}
