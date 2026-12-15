import { midiToNoteName } from '../utils/FrequencyUtils';

export interface TabEvent {
  id: number;
  midi: number;
  string: number; // index, 0 = lowest string
  fret: number;
  start: number; // seconds from the start of the recording
  duration: number;
  /** true only for per-string MIDI input; audio-derived positions are estimates */
  confirmed: boolean;
  /** true once the user manually corrected the position */
  edited?: boolean;
  /** true when later notes revised the estimated position (multi-hypothesis tracker) */
  refined?: boolean;
  articulation?: string;
  /** 0..1. Real MIDI velocity for MIDI notes; an RMS-based estimate for audio (see `velocityEstimated`). Never the detection confidence. */
  velocity?: number;
  velocityEstimated?: boolean;
  /** detection strength of the note (heuristic 0..1, kept separate from velocity) */
  detectionConfidence?: number;
  /** position-estimator score of the chosen string/fret (heuristic 0..1); absent for MIDI-confirmed positions */
  positionScore?: number;
  /** audio-clock onset time (s), when the note came from audio */
  audioTime?: number;
  /** where the note came from */
  source?: 'live' | 'simulation' | 'midi';
}

export interface TabOptions {
  tempo: number; // BPM
  /** grid resolution: 4 = sixteenth notes */
  subdivision: number;
  measuresPerLine: number;
  beatsPerMeasure: number;
}

const DEFAULT_OPTS: TabOptions = { tempo: 90, subdivision: 4, measuresPerLine: 4, beatsPerMeasure: 4 };

/** Render six-string ASCII tablature (top line = highest string). */
export function toAsciiTab(events: TabEvent[], tuning: number[], opts: Partial<TabOptions> = {}): string {
  const o = { ...DEFAULT_OPTS, ...opts };
  const strings = tuning.length;
  const slot = 60 / o.tempo / o.subdivision;
  const slotsPerMeasure = o.beatsPerMeasure * o.subdivision;
  const lastSlot = events.reduce((m, e) => Math.max(m, Math.round(e.start / slot)), 0);
  const measures = Math.max(1, Math.ceil((lastSlot + 1) / slotsPerMeasure));
  const cell = 3;
  const grid: string[][] = Array.from({ length: strings }, () => Array(measures * slotsPerMeasure).fill('-'.repeat(cell)));
  const used = new Map<string, number>();
  for (const e of [...events].sort((a, b) => a.start - b.start)) {
    let s = Math.round(e.start / slot);
    // nudge forward if the cell on that string is taken (fast runs)
    while (used.has(`${e.string}:${s}`)) s++;
    if (s >= grid[0].length) continue;
    used.set(`${e.string}:${s}`, 1);
    const mark = `${e.fret}${articulationMark(e.articulation)}${e.confirmed ? '' : ''}`;
    grid[strings - 1 - e.string][s] = mark.padEnd(cell, '-').slice(0, cell);
  }
  const names = tuning.map((m) => midiToNoteName(m).replace(/\d+$/, '')).reverse();
  const width = Math.max(...names.map((n) => n.length));
  const lines: string[] = [];
  for (let m0 = 0; m0 < measures; m0 += o.measuresPerLine) {
    for (let r = 0; r < strings; r++) {
      let line = `${names[r].padStart(width)}|`;
      for (let m = m0; m < Math.min(measures, m0 + o.measuresPerLine); m++) {
        line += grid[r].slice(m * slotsPerMeasure, (m + 1) * slotsPerMeasure).join('') + '|';
      }
      lines.push(line);
    }
    lines.push('');
  }
  const estimated = events.some((e) => !e.confirmed && !e.edited);
  const header = `Fretboard Live tab · ${o.tempo} BPM · ${estimated ? 'ESTIMATED positions (audio)' : 'confirmed positions'}`;
  return [header, '', ...lines].join('\n').trimEnd() + '\n';
}

function articulationMark(a?: string): string {
  switch (a) {
    case 'hammer-on': return 'h';
    case 'pull-off': return 'p';
    case 'slide': return '/';
    case 'bend': return 'b';
    default: return '';
  }
}

export function toJson(events: TabEvent[], tuning: number[], tempo: number): string {
  return JSON.stringify({
    app: 'Fretboard Live', version: 1, tempo,
    tuning: tuning.map((m) => midiToNoteName(m)),
    notes: events.map((e) => ({ ...e, note: midiToNoteName(e.midi), stringNumber: tuning.length - e.string, positionSource: e.confirmed ? 'midi' : e.edited ? 'user' : 'estimated' })),
  }, null, 2);
}

/** Standard MIDI File (format 0). Each string goes on its own channel (string 1 → ch 1). */
export function toMidiFile(events: TabEvent[], tempo: number, stringCount = 6): Uint8Array {
  const ppq = 480;
  const tick = (sec: number) => Math.max(0, Math.round((sec * tempo * ppq) / 60));
  type Ev = { t: number; data: number[] };
  const evs: Ev[] = [];
  const usPerQ = Math.round(60000000 / tempo);
  evs.push({ t: 0, data: [0xff, 0x51, 0x03, (usPerQ >> 16) & 0xff, (usPerQ >> 8) & 0xff, usPerQ & 0xff] });
  evs.push({ t: 0, data: [0xff, 0x03, 14, ...Array.from('Fretboard Live').map((c) => c.charCodeAt(0))] });
  for (const e of events) {
    const ch = Math.max(0, Math.min(15, stringCount - 1 - e.string));
    const vel = Math.max(1, Math.min(127, Math.round((e.velocity ?? 0.7) * 127)));
    evs.push({ t: tick(e.start), data: [0x90 | ch, e.midi & 0x7f, vel] });
    evs.push({ t: tick(e.start + Math.max(0.05, e.duration)), data: [0x80 | ch, e.midi & 0x7f, 0] });
  }
  evs.sort((a, b) => a.t - b.t || (a.data[0] & 0xf0) - (b.data[0] & 0xf0));
  const track: number[] = [];
  let last = 0;
  for (const e of evs) {
    track.push(...varLen(e.t - last), ...e.data);
    last = e.t;
  }
  track.push(0x00, 0xff, 0x2f, 0x00);
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (ppq >> 8) & 0xff, ppq & 0xff];
  const len = track.length;
  const trk = [0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff, ...track];
  return new Uint8Array([...header, ...trk]);
}

function varLen(v: number): number[] {
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}
