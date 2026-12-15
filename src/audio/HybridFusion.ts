import type { NoteEvent, TrackerState } from './NoteTracker';
import type { PolyNote } from './PolyphonicDetector';

/**
 * Hybrid "Auto" detection (Phase 2 §12, EXPERIMENTAL).
 *
 *   fast monophonic tracker ─┐
 *                            ├─► fusion ─► one stable note set per hop
 *   polyphonic detector ─────┘
 *
 * - Single-note playing: the mono tracker drives the display (lowest latency). Its
 *   note is "provisional" until the polyphonic detector also hears it.
 * - Chord playing: when two or more notes *start together* (they are new in the same
 *   or the next polyphonic analysis — a strum or a double stop), the set switches to the
 *   polyphonic result. A single new note over notes that are still ringing is melody, not
 *   a chord, so it stays with the fast detector. The set switches back after two
 *   analyses with at most one note, or when a single new note is picked (hysteresis, so
 *   the display does not flicker between detectors).
 * - A polyphonic note must be missing from two consecutive analyses before it is
 *   released (stops chord tones blinking while they ring).
 *
 * Pure: runs in the worker and in Node tests. The original mono and poly paths are
 * unchanged and remain selectable.
 */
export interface FusedNote {
  midi: number;
  /** display strength 0..1: mono tracker score or relative polyphonic salience (heuristic) */
  strength: number;
  origin: 'mono' | 'poly';
  /** true while only the fast mono detector has heard it */
  provisional: boolean;
  /** changes on every new attack of this note (a re-pick of the same pitch is a new note) */
  attack: number;
}

export interface FusionState {
  chordMode: boolean;
  notes: FusedNote[];
}

/** semitone offsets of harmonics 2–8 from the fundamental (rounded) */
const HARMONIC_STEPS = new Set([12, 19, 24, 28, 31, 34, 36]);

export class HybridFusion {
  private chordMode = false;
  private monoStreak = 0; // consecutive analyses with ≤1 note
  private missing = new Map<number, number>(); // midi → consecutive analyses absent
  private polySet = new Map<number, PolyNote>();
  private lastPolyMidis = new Set<number>();
  private monoMidi: number | null = null;
  private monoScore = 0;
  private attackCounter = 0;
  private monoAttack = 0;
  private chordAttack = 0;
  private prevPoly = new Set<number>();
  private recentNew: number[] = []; // new-note counts of the last 2 analyses
  private singlePick = false;
  private analyses = 0;
  private leftChordAt = -100;
  private current: FusedNote[] = [];

  get state(): FusionState {
    return { chordMode: this.chordMode, notes: this.current };
  }

  /**
   * @param monoEvents note events from the mono tracker in this hop
   * @param tracker    mono tracker state after this hop
   * @param poly       polyphonic result, or null when no new analysis ran this hop
   */
  update(monoEvents: NoteEvent[], tracker: TrackerState, poly: PolyNote[] | null): FusedNote[] {
    for (const e of monoEvents) {
      if (e.type === 'noteOn') {
        this.monoMidi = e.midi;
        this.monoAttack = ++this.attackCounter;
        if (e.articulation === 'picked') this.singlePick = true;
      } else if (e.midi === this.monoMidi) this.monoMidi = null;
    }
    this.monoScore = tracker.activeMidi !== null ? tracker.confidence : 0;
    if (tracker.activeMidi === null) this.monoMidi = null;

    if (poly) {
      // Fusion-level harmonic rejection: a polyphonic "note" that sits on a harmonic of the
      // note the fast detector is confident about (octave, 12th, 2 octaves, …) is far more
      // likely a partial than a second string. Real octave doublings are lost here; the
      // Polyphonic mode keeps them.
      // The filter only decides whether a chord started; once in chord mode the full
      // polyphonic set is shown.
      const full = poly;
      const base = this.monoMidi ?? (poly.length ? Math.min(...poly.map((p) => p.midi)) : null);
      if (base !== null) poly = poly.filter((p) => p.midi === base || !HARMONIC_STEPS.has(p.midi - base));
      const midis = new Set(poly.map((p) => p.midi));
      // only clearly present notes count as "new" (weak partial-like detections flicker)
      const fresh = poly.filter((p) => !this.prevPoly.has(p.midi) && p.salience >= 0.3).length;
      this.analyses++;
      this.prevPoly = midis;
      this.lastPolyMidis = midis;
      this.recentNew.push(fresh);
      if (this.recentNew.length > 2) this.recentNew.shift();
      const monoLost = this.monoMidi === null;
      const cooling = this.analyses - this.leftChordAt < 7; // ≈ 300 ms after leaving chord mode
      const startedTogether = poly.length >= 2 && (
        fresh >= (cooling ? 3 : 2) // strum / double stop: several notes new in one analysis
        || (monoLost && !cooling && this.recentNew.reduce((a, b) => a + b, 0) >= 2) // the fast detector cannot follow: polyphony
      );
      if (poly.length >= 2) this.monoStreak = 0;
      else this.monoStreak++;
      if (!this.chordMode && startedTogether) {
        this.chordMode = true;
        this.chordAttack = ++this.attackCounter;
        this.polySet.clear();
        this.missing.clear();
      }
      // leave chord mode: the ring has thinned out, or a single new note was picked (melody resumed)
      if (this.chordMode && (this.monoStreak >= 2 || (this.singlePick && fresh <= 1 && !startedTogether))) {
        this.chordMode = false;
        this.leftChordAt = this.analyses;
        this.polySet.clear();
        this.missing.clear();
      }
      this.singlePick = false;
      if (this.chordMode) {
        const fullMidis = new Set(full.map((p) => p.midi));
        for (const p of full) {
          this.polySet.set(p.midi, p);
          this.missing.delete(p.midi);
        }
        for (const m of [...this.polySet.keys()]) if (!fullMidis.has(m)) {
          const n = (this.missing.get(m) ?? 0) + 1;
          if (n >= 2) {
            this.polySet.delete(m);
            this.missing.delete(m);
          } else this.missing.set(m, n);
        }
      }
    }

    let notes: FusedNote[];
    if (this.chordMode) {
      notes = [...this.polySet.values()].map((p) => ({ midi: p.midi, strength: p.salience, origin: 'poly' as const, provisional: false, attack: this.chordAttack }));
    } else if (this.monoMidi !== null) {
      notes = [{ midi: this.monoMidi, strength: this.monoScore, origin: 'mono', provisional: !this.lastPolyMidis.has(this.monoMidi), attack: this.monoAttack }];
    } else notes = [];
    notes.sort((a, b) => a.midi - b.midi);
    this.current = notes;
    return notes;
  }

  reset(): void {
    this.chordMode = false;
    this.monoStreak = 0;
    this.missing.clear();
    this.polySet.clear();
    this.lastPolyMidis = new Set();
    this.monoMidi = null;
    this.monoScore = 0;
    this.attackCounter = this.monoAttack = this.chordAttack = 0;
    this.prevPoly = new Set();
    this.recentNew = [];
    this.singlePick = false;
    this.analyses = 0;
    this.leftChordAt = -100;
    this.current = [];
  }
}
