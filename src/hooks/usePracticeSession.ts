import { useCallback, useEffect, useRef, useState } from 'react';
import { controller, type PracticeNoteEvent } from '../store/LiveController';
import { liveStore, settingsStore } from '../store/AppStore';
import { scaleCtxFor } from '../guitar/FretboardModel';
import { advanceSequence, makePrompt, patternPrompt, patternSequence, type ExerciseId, type Prompt } from '../practice/Exercises';
import { patternPositions } from '../guitar/FretboardModel';
import { patternOptions } from '../components/ScaleSelector';
import type { Settings } from '../store/AppStore';
import { saveSession, type PracticeRecord } from '../practice/PracticeDb';
import { analyzeSession } from '../practice/Analytics';
import { mod12, KEY_NAMES } from '../theory/NoteUtils';
import { degreeLabel, getScale } from '../theory/ScaleEngine';
import { midiToName } from '../utils/FrequencyUtils';
import { positionsForMidi } from '../guitar/FretboardMapper';

export interface PracticeNote {
  midi: number;
  cents: number;
  t: number;
  inScale: boolean;
  string?: number;
  fret?: number;
  estimated?: boolean;
  bendCents?: number;
  vibrato?: boolean;
}

export interface PracticeStats {
  notes: number;
  avgAbsCents: number | null;
  accuracy: number | null;
  scaleCompat: number | null;
  timingStdMs: number | null;
  coverage: number;
  topNotes: [string, number][];
  topDegrees: [string, number][];
  durationSec: number;
  extra: Record<string, string>;
}

function topN(m: Map<string, number>, n = 5): [string, number][] {
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}

function std(a: number[]): number | null {
  if (a.length < 3) return null;
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length);
}

let clickCtx: AudioContext | null = null;
function click(accent: boolean) {
  clickCtx ??= new AudioContext();
  const t = clickCtx.currentTime;
  const o = clickCtx.createOscillator();
  const g = clickCtx.createGain();
  o.frequency.value = accent ? 1600 : 1100;
  g.gain.setValueAtTime(0.3, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  o.connect(g).connect(clickCtx.destination);
  o.start(t);
  o.stop(t + 0.06);
}

function playNotes(midis: number[], a4: number) {
  clickCtx ??= new AudioContext();
  const t0 = clickCtx.currentTime + 0.05;
  midis.forEach((m, i) => {
    const o = clickCtx!.createOscillator();
    const g = clickCtx!.createGain();
    o.type = 'triangle';
    o.frequency.value = a4 * Math.pow(2, (m - 69) / 12);
    g.gain.setValueAtTime(0, t0 + i * 0.7);
    g.gain.linearRampToValueAtTime(0.3, t0 + i * 0.7 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.7 + 0.65);
    o.connect(g).connect(clickCtx!.destination);
    o.start(t0 + i * 0.7);
    o.stop(t0 + i * 0.7 + 0.7);
  });
}

export function usePracticeSession() {
  const [exercise, setExercise] = useState<ExerciseId>('free');
  const [running, setRunning] = useState(false);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [stats, setStats] = useState<PracticeStats | null>(null);
  const [heat, setHeat] = useState<Record<string, number>>({});
  const [bpm, setBpm] = useState(80);
  const [beat, setBeat] = useState(0);
  const [saved, setSaved] = useState<number | null>(null);

  const notes = useRef<PracticeNote[]>([]);
  const attempts = useRef(0);
  const correct = useRef(0);
  const start = useRef(0);
  const ignoreUntil = useRef(0);
  const clicks = useRef<number[]>([]);
  const timingDevs = useRef<number[]>([]);
  const bendMax = useRef<{ max: number; results: number[] }>({ max: 0, results: [] });
  const vib = useRef<{ start: number; samples: { rate: number; depth: number; cons: number }[]; results: number[] }>({ start: 0, samples: [], results: [] });
  const promptRef = useRef<Prompt | null>(null);
  useEffect(() => {
    promptRef.current = prompt;
  }, [prompt]);

  const compute = useCallback((): PracticeStats => {
    const s = settingsStore.get();
    const ctx = scaleCtxFor(s);
    const ns = notes.current;
    const nameCount = new Map<string, number>();
    const degCount = new Map<string, number>();
    ns.forEach((n) => {
      nameCount.set(midiToName(n.midi, ctx.flats), (nameCount.get(midiToName(n.midi, ctx.flats)) ?? 0) + 1);
      const d = degreeLabel(ctx, mod12(n.midi));
      degCount.set(d, (degCount.get(d) ?? 0) + 1);
    });
    const centsVals = ns.map((n) => Math.abs(n.cents)).filter((c) => c > 0 && c < 50);
    const iois = ns.slice(1).map((n, i) => n.t - ns[i].t).filter((d) => d < 2000);
    const totalPositions = s.tuning.length * (s.fretCount + 1);
    const extra: Record<string, string> = {};
    if (bendMax.current.results.length) extra['Bend accuracy'] = `${(bendMax.current.results.reduce((a, b) => a + b, 0) / bendMax.current.results.length).toFixed(0)}% (${bendMax.current.results.length} bends)`;
    if (vib.current.results.length) extra['Vibrato consistency'] = `${(vib.current.results.reduce((a, b) => a + b, 0) / vib.current.results.length).toFixed(0)}%`;
    return {
      notes: ns.length,
      avgAbsCents: centsVals.length ? centsVals.reduce((a, b) => a + b, 0) / centsVals.length : null,
      accuracy: attempts.current ? correct.current / attempts.current : null,
      scaleCompat: ns.length ? ns.filter((n) => n.inScale).length / ns.length : null,
      timingStdMs: timingDevs.current.length >= 3 ? std(timingDevs.current) : std(iois),
      coverage: Object.keys(heat).length / totalPositions,
      topNotes: topN(nameCount),
      topDegrees: topN(degCount),
      durationSec: start.current ? (performance.now() - start.current) / 1000 : 0,
      extra,
    };
  }, [heat]);

  const nextPrompt = useCallback((id: ExerciseId) => {
    const s = settingsStore.get();
    const p = id === 'pattern' ? makePatternPrompt(s) : makePrompt(id, scaleCtxFor(s), s.tuning);
    setPrompt(p);
    if (p?.play) {
      ignoreUntil.current = performance.now() + p.play.length * 700 + 600;
      playNotes(p.play, s.a4);
    }
  }, []);

  // note events
  useEffect(() => {
    if (!running) return;
    const onNote = (e: PracticeNoteEvent) => {
      if (performance.now() < ignoreUntil.current) return;
      const s = settingsStore.get();
      const ctx = scaleCtxFor(s);
      if (e.type === 'on') {
        notes.current.push({ midi: e.midi, cents: e.cents, t: e.time, inScale: ctx.pcs.has(mod12(e.midi)), string: e.string, fret: e.fret, estimated: e.estimated });
        if (e.string !== undefined) {
          const k = `${e.string}:${e.fret}`;
          setHeat((h) => ({ ...h, [k]: (h[k] ?? 0) + 1 }));
        }
        if (exercise === 'picking' && clicks.current.length) {
          const nearest = clicks.current.reduce((b, c) => (Math.abs(c - e.time) < Math.abs(b - e.time) ? c : b));
          const dev = e.time - nearest;
          if (Math.abs(dev) < (60000 / bpm) / 2) {
            timingDevs.current.push(dev);
            attempts.current++;
            if (Math.abs(dev) < 40) correct.current++;
            setFeedback({ ok: Math.abs(dev) < 40, text: `${dev >= 0 ? '+' : ''}${dev.toFixed(0)} ms ${Math.abs(dev) < 40 ? 'on time' : dev > 0 ? 'late' : 'early'}` });
          }
        }
        const p = promptRef.current;
        if (p && p.accept.length && exercise !== 'bend') {
          const pc = mod12(e.midi);
          const okPc = p.acceptMidi ? p.acceptMidi.includes(e.midi) : p.accept.includes(pc);
          const okString = p.string === undefined || positionsForMidi(e.midi, s).some((q) => q.string === p.string);
          attempts.current++;
          if (okPc && okString) {
            correct.current++;
            setFeedback({ ok: true, text: `✓ ${midiToName(e.midi, ctx.flats)}` });
            const nxt = advanceSequence(p, ctx);
            if (nxt) setPrompt(nxt);
            else setTimeout(() => nextPrompt(exercise), 500);
          } else {
            const octaveOff = p.acceptMidi && p.accept.includes(pc);
            setFeedback({ ok: false, text: `${midiToName(e.midi, ctx.flats)} — ${okPc ? 'right note, wrong string' : octaveOff ? 'right note, wrong octave' : 'try again'}` });
          }
        }
        if (exercise === 'bend') bendMax.current.max = 0;
        if (exercise === 'vibrato') vib.current = { ...vib.current, start: e.time, samples: [] };
      } else {
        const last = notes.current[notes.current.length - 1];
        if (last && last.midi === e.midi) last.cents = e.cents;
        if (exercise === 'bend') {
          const p = promptRef.current;
          const max = bendMax.current.max;
          if (p && p.accept.includes(mod12(e.midi)) && max > 40) {
            const acc = Math.max(0, 100 - (Math.abs(max - 200) / 200) * 100);
            bendMax.current.results.push(acc);
            attempts.current++;
            const ok = Math.abs(max - 200) <= 30;
            if (ok) correct.current++;
            setFeedback({ ok, text: `Bend reached +${max.toFixed(0)}¢ (${max > 200 ? 'sharp' : 'flat'} by ${Math.abs(max - 200).toFixed(0)}¢)` });
            setTimeout(() => nextPrompt('bend'), 700);
          }
        }
        if (exercise === 'vibrato') {
          const held = (e.time - vib.current.start) / 1000;
          const smp = vib.current.samples;
          if (held >= 2.5 && smp.length > 5) {
            const cons = (smp.reduce((a, b) => a + b.cons, 0) / smp.length) * 100;
            const rate = smp.reduce((a, b) => a + b.rate, 0) / smp.length;
            const depth = smp.reduce((a, b) => a + b.depth, 0) / smp.length;
            vib.current.results.push(cons);
            attempts.current++;
            const ok = cons > 70 && rate >= 4 && rate <= 8;
            if (ok) correct.current++;
            setFeedback({ ok, text: `${rate.toFixed(1)} Hz · ±${depth.toFixed(0)}¢ · ${cons.toFixed(0)}% consistent` });
          } else if (held < 2.5) setFeedback({ ok: false, text: `Held ${held.toFixed(1)} s — hold for 3 s with vibrato` });
        }
      }
      setStats(compute());
    };
    const unsub = controller.subscribe(onNote);
    const unsubPitch = controller.subscribePitch(() => {
      const t = liveStore.get().technique;
      if (!t) return;
      // per-note technique for analytics (heuristic detection)
      const last = notes.current[notes.current.length - 1];
      if (last) {
        if (t.bend.active) last.bendCents = Math.max(last.bendCents ?? 0, t.bend.currentCents);
        if (t.vibrato.detected) last.vibrato = true;
      }
      if (exercise === 'bend') bendMax.current.max = Math.max(bendMax.current.max, t.bend.currentCents);
      if (exercise === 'vibrato' && t.vibrato.detected) vib.current.samples.push({ rate: t.vibrato.rateHz, depth: t.vibrato.depthCents, cons: t.vibrato.consistency });
    });
    return () => {
      unsub();
      unsubPitch();
    };
  }, [running, exercise, bpm, compute, nextPrompt]);

  // metronome
  useEffect(() => {
    if (!running || exercise !== 'picking') return;
    let n = 0;
    const tick = () => {
      click(n % 4 === 0);
      clicks.current.push(performance.now());
      if (clicks.current.length > 64) clicks.current.shift();
      setBeat(n % 4);
      n++;
    };
    tick();
    const id = setInterval(tick, 60000 / bpm);
    return () => clearInterval(id);
  }, [running, exercise, bpm]);

  // periodic stats refresh (duration)
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setStats(compute()), 1000);
    return () => clearInterval(id);
  }, [running, compute]);

  const begin = useCallback(() => {
    notes.current = [];
    attempts.current = 0;
    correct.current = 0;
    timingDevs.current = [];
    clicks.current = [];
    bendMax.current = { max: 0, results: [] };
    vib.current = { start: 0, samples: [], results: [] };
    start.current = performance.now();
    setHeat({});
    setFeedback(null);
    setSaved(null);
    setRunning(true);
    nextPrompt(exercise);
  }, [exercise, nextPrompt]);

  const end = useCallback(async () => {
    setRunning(false);
    const st = compute();
    setStats(st);
    if (st.notes === 0) return;
    const s = settingsStore.get();
    const rec: PracticeRecord = {
      startedAt: Date.now() - st.durationSec * 1000,
      durationSec: st.durationSec,
      exercise,
      key: KEY_NAMES[s.keyPc],
      scale: getScale(s.scaleId, s.customScale).label,
      notesDetected: st.notes,
      avgAbsCents: st.avgAbsCents,
      exerciseAccuracy: st.accuracy,
      scaleCompatibility: st.scaleCompat,
      timingStdMs: st.timingStdMs,
      coverage: st.coverage,
      topNotes: st.topNotes,
      topDegrees: st.topDegrees,
      heat,
      extra: st.extra,
      analytics: analyzeSession(notes.current, st.durationSec, s.tuning.length, (m) => degreeLabel(scaleCtxFor(s), mod12(m))),
    };
    try {
      setSaved(await saveSession(rec));
    } catch (e) {
      console.warn('Could not save practice session', e);
    }
  }, [compute, exercise, heat]);

  return {
    exercise, setExercise, running, begin, end, prompt, feedback, stats, heat, bpm, setBpm, beat, saved,
    skip: () => nextPrompt(exercise),
    replay: () => {
      if (prompt?.play) {
        ignoreUntil.current = performance.now() + prompt.play.length * 700 + 600;
        playNotes(prompt.play, settingsStore.get().a4);
      }
    },
  };
}

/** Pattern drill: the selected box / CAGED / 3NPS pattern (the first available one when "Full fretboard" is selected). */
function makePatternPrompt(s: Settings): Prompt | null {
  const size = getScale(s.scaleId, s.customScale).semitones.length;
  const options = patternOptions(size).filter((o) => o.value !== 'full');
  const chosen = options.find((o) => o.value === s.scalePattern) ?? options[0];
  if (!chosen) return null;
  const positions = patternPositions({ ...s, scalePattern: chosen.value });
  if (!positions || positions.size < 2) return null;
  return patternPrompt(patternSequence(positions, s.tuning), 0, scaleCtxFor(s), chosen.label);
}
