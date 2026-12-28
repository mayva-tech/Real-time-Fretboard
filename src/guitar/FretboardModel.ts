import { midiToFreq } from '../utils/FrequencyUtils';
import { CHORD_BY_ID, chordPcs } from '../theory/ChordEngine';
import { INTERVAL_NAMES, mod12 } from '../theory/NoteUtils';
import { cagedWindow, degreeLabel, getScale, notesPerStringPattern, scaleContext, spell, type ScaleContext } from '../theory/ScaleEngine';
import { inRange, positionsForMidi, positionsForPitchClass } from './FretboardMapper';
import type { ActiveNote, LabelMode, PositionMode, ReleasedNote, ScalePattern, Settings } from '../store/AppStore';

export type MarkerKind = 'scale' | 'root' | 'chord' | 'target' | 'heat' | 'recent' | 'liveAlt' | 'live' | 'liveOutside';

export interface Marker {
  string: number;
  fret: number;
  midi: number;
  kind: MarkerKind;
  label: string;
  /** 0..1, used for alternatives, recent fade and heat intensity */
  intensity: number;
  /** true when this live position is the smart estimate's best guess */
  primary?: boolean;
  /** true when the position is estimated (not confirmed by per-string MIDI) */
  estimated?: boolean;
  /** live note sits on a scale root (drawn with a red ring) */
  isRoot?: boolean;
  /** 0..1 note velocity (real for MIDI, estimated for audio) */
  velocity?: number;
  /** 0..1 detection strength (heuristic) */
  strength?: number;
  /** shown before the polyphonic detector confirmed it (Auto mode) */
  provisional?: boolean;
  /** position confirmed by per-string MIDI */
  confirmed?: boolean;
  /** current bend in cents */
  bend?: number;
}

const PRIORITY: Record<MarkerKind, number> = {
  heat: 0, scale: 1, chord: 2, root: 3, target: 4, recent: 5, liveAlt: 6, live: 7, liveOutside: 7,
};

export type ModelSettings = Pick<Settings,
  'tuning' | 'capo' | 'fretCount' | 'positionMode' | 'playRange' | 'showScale' | 'keyPc' | 'scaleId' | 'customScale' |
  'scalePattern' | 'chordRootPc' | 'chordTypeId' | 'showChord' | 'labelMode' | 'a4' | 'viewRange' | 'showAlternatives' | 'showRecent'> & { fadeSec?: number };

export interface ModelInput {
  s: ModelSettings;
  active: ActiveNote[];
  released?: ReleasedNote[];
  now?: number;
  targets?: number[]; // pitch classes to mark yellow
  heat?: Record<string, number>;
  showHeat?: boolean;
  /** overrides the positionMode (e.g. practice drills) */
  modeOverride?: PositionMode;
  /** restrict suggestion markers (targets, chord tones) to these frets — "nearby" suggestions */
  suggestWindow?: [number, number];
  /** the scale is a backdrop for the chord on top of it: its root looks like the other scale notes, red means the chord's root */
  scaleBackdrop?: boolean;
  /** show the scale only in these frets */
  scaleWindow?: [number, number];
}

const k = (s: number, f: number) => `${s}:${f}`;

export function scaleCtxFor(s: Pick<Settings, 'keyPc' | 'scaleId' | 'customScale'>): ScaleContext {
  return scaleContext(s.keyPc, getScale(s.scaleId, s.customScale));
}

/** Set of "string:fret" keys in the selected scale pattern, or null for the full neck. */
export function patternPositions(s: Pick<Settings, 'keyPc' | 'scaleId' | 'customScale' | 'tuning' | 'capo' | 'fretCount' | 'scalePattern'>): Set<string> | null {
  const p: ScalePattern = s.scalePattern;
  if (p === 'full') return null;
  const scale = getScale(s.scaleId, s.customScale);
  const eff = s.tuning.map((m) => m + s.capo);
  const maxRel = s.fretCount - s.capo;
  if (p.startsWith('box') || p.startsWith('nps')) {
    const idx = parseInt(p.slice(3), 10) - 1;
    const n = p.startsWith('box') ? 2 : 3;
    const size = scale.semitones.length;
    if ((n === 2 && size !== 5 && size !== 6) || (n === 3 && size < 7)) return null;
    const pos = notesPerStringPattern(s.keyPc, scale, eff, idx % size, n, maxRel);
    return new Set(pos.map((q) => k(q.string, q.fret + s.capo)));
  }
  if (p.startsWith('caged-')) {
    const shape = p.slice(6) as 'E' | 'D' | 'C' | 'A' | 'G';
    const [a, b] = cagedWindow(s.keyPc, eff, shape, maxRel);
    const set = new Set<string>();
    const ctx = scaleContext(s.keyPc, scale);
    eff.forEach((open, str) => {
      for (let f = a; f <= b; f++) if (ctx.pcs.has(mod12(open + f))) set.add(k(str, f + s.capo));
    });
    return set;
  }
  return null;
}

export function labelFor(mode: LabelMode, midi: number, string: number, fret: number, ctx: ScaleContext, s: ModelSettings): string {
  const pc = mod12(midi);
  switch (mode) {
    case 'name': return spell(ctx, pc);
    case 'degree': return degreeLabel(ctx, pc);
    case 'interval': {
      const root = s.showChord && s.chordRootPc !== null ? s.chordRootPc : ctx.rootPc;
      return INTERVAL_NAMES[mod12(pc - root)];
    }
    case 'stringFret': return `${s.tuning.length - string}·${fret}`;
    case 'frequency': return `${Math.round(midiToFreq(midi, s.a4))}`;
    default: return '';
  }
}

/**
 * Computes every marker shown on the fretboard. Pure and orientation-agnostic,
 * so horizontal, vertical and overlay views display identical musical information.
 */
export function computeMarkers(input: ModelInput): Marker[] {
  const { s } = input;
  const ctx = scaleCtxFor(s);
  const map = new Map<string, Marker>();
  const opts = { tuning: s.tuning, fretCount: s.fretCount, capo: s.capo };
  const put = (m: Marker) => {
    if (m.fret < s.viewRange[0] || m.fret > s.viewRange[1]) return;
    const key = k(m.string, m.fret);
    const prev = map.get(key);
    if (!prev || PRIORITY[m.kind] >= PRIORITY[prev.kind]) map.set(key, prev && m.kind.startsWith('live') ? { ...m, isRoot: m.isRoot ?? prev.kind === 'root' } : m);
  };
  const label = (midi: number, st: number, f: number) => labelFor(s.labelMode, midi, st, f, ctx, s);
  const w = input.suggestWindow;
  const near = (f: number) => !w || (f >= w[0] && f <= w[1]);

  // --- heatmap --------------------------------------------------------------
  if (input.showHeat && input.heat) {
    const max = Math.max(1, ...Object.values(input.heat));
    for (const [key, v] of Object.entries(input.heat)) {
      const [st, f] = key.split(':').map(Number);
      if (st >= s.tuning.length) continue;
      const midi = s.tuning[st] + f;
      put({ string: st, fret: f, midi, kind: 'heat', label: label(midi, st, f), intensity: v / max });
    }
  }

  // --- scale background -----------------------------------------------------
  if (s.showScale) {
    const pattern = patternPositions(s);
    s.tuning.forEach((open, st) => {
      for (let f = s.capo; f <= s.fretCount; f++) {
        const midi = open + f;
        const pc = mod12(midi);
        if (!ctx.pcs.has(pc)) continue;
        if (pattern && !pattern.has(k(st, f))) continue;
        if (input.scaleWindow && (f < input.scaleWindow[0] || f > input.scaleWindow[1])) continue;
        put({ string: st, fret: f, midi, kind: pc === ctx.rootPc && !input.scaleBackdrop ? 'root' : 'scale', label: label(midi, st, f), intensity: 1 });
      }
    });
  }

  // --- chord tones ------------------------------------------------------------
  if (s.showChord && s.chordRootPc !== null && s.chordTypeId && CHORD_BY_ID[s.chordTypeId]) {
    const pcs = chordPcs(s.chordRootPc, CHORD_BY_ID[s.chordTypeId]);
    for (const pc of pcs) {
      for (const p of positionsForPitchClass(pc, opts)) {
        if (!near(p.fret)) continue;
        put({ string: p.string, fret: p.fret, midi: p.midi, kind: pc === s.chordRootPc ? 'root' : 'chord', label: label(p.midi, p.string, p.fret), intensity: 1 });
      }
    }
  }

  // --- suggested targets --------------------------------------------------------
  if (input.targets?.length) {
    for (const pc of input.targets) {
      for (const p of positionsForPitchClass(pc, opts)) {
        if (s.positionMode === 'range' && !inRange(p, s.playRange, s.capo)) continue;
        if (!near(p.fret)) continue;
        put({ string: p.string, fret: p.fret, midi: p.midi, kind: 'target', label: label(p.midi, p.string, p.fret), intensity: 1 });
      }
    }
  }

  // --- recently played (fading) ---------------------------------------------------
  if (s.showRecent && input.released?.length) {
    const now = input.now ?? 0;
    for (const r of input.released) {
      const age = (now - r.end) / 1000;
      const intensity = Math.max(0, 1 - age / (s.fadeSec ?? 3));
      if (intensity <= 0) continue;
      for (const p of livePositions(r, s, input.modeOverride)) {
        if (p.alt) continue;
        put({ string: p.string, fret: p.fret, midi: r.midi, kind: 'recent', label: label(r.midi, p.string, p.fret), intensity, estimated: p.estimated });
      }
    }
  }

  // --- live notes (always on top) ---------------------------------------------
  for (const n of input.active) {
    const inScale = !s.showScale || ctx.pcs.has(mod12(n.midi));
    for (const p of livePositions(n, s, input.modeOverride)) {
      if (p.alt && !s.showAlternatives) continue;
      put({
        string: p.string, fret: p.fret, midi: n.midi,
        kind: p.alt ? 'liveAlt' : inScale ? 'live' : 'liveOutside',
        label: label(n.midi, p.string, p.fret),
        intensity: p.alt ? Math.max(0.25, p.probability) : 1,
        primary: p.primary, estimated: p.estimated,
        isRoot: input.scaleBackdrop ? s.showChord && mod12(n.midi) === s.chordRootPc : mod12(n.midi) === ctx.rootPc && s.showScale,
        velocity: n.velocity, strength: n.confidence,
        provisional: n.detection?.kind === 'fused' && n.detection.provisional === true,
        confirmed: !p.estimated, bend: n.cents,
      });
    }
  }
  return [...map.values()].sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind]);
}

interface LivePos { string: number; fret: number; alt: boolean; primary: boolean; estimated: boolean; probability: number }

/** Positions to light for a sounding note according to the detection mode. */
export function livePositions(n: ActiveNote, s: ModelSettings, override?: PositionMode): LivePos[] {
  const mode = override ?? s.positionMode;
  const opts = { tuning: s.tuning, fretCount: s.fretCount, capo: s.capo };
  if (n.string !== undefined && n.fret !== undefined) {
    // exact per-string information (MIDI guitar / virtual fretboard click)
    return [{ string: n.string, fret: n.fret, alt: false, primary: true, estimated: false, probability: 1 }];
  }
  switch (mode) {
    case 'allOctaves':
      return positionsForPitchClass(mod12(n.midi), opts).map((p) => ({ ...p, alt: p.midi !== n.midi, primary: false, estimated: true, probability: p.midi === n.midi ? 1 : 0.45 }));
    case 'range':
      return positionsForMidi(n.midi, opts).filter((p) => inRange(p, s.playRange, s.capo)).map((p) => ({ ...p, alt: false, primary: false, estimated: true, probability: 1 }));
    case 'smart':
      if (n.estimate) {
        return [
          { string: n.estimate.string, fret: n.estimate.fret, alt: false, primary: true, estimated: true, probability: n.estimate.probability },
          ...n.estimate.alternatives.map((a) => ({ ...a, alt: true, primary: false, estimated: true })),
        ];
      }
      return positionsForMidi(n.midi, opts).map((p) => ({ ...p, alt: false, primary: false, estimated: true, probability: 1 }));
    case 'exact':
    case 'midi':
    default:
      return positionsForMidi(n.midi, opts).map((p) => ({ ...p, alt: false, primary: false, estimated: true, probability: 1 }));
  }
}
