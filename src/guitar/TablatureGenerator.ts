import { midiToNoteName } from '../utils/FrequencyUtils';
import { buildRingIndex, soundingAt, type RingIndex } from './TabTiming';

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
  /** true when the articulation (hammer-on, pull-off, slide, bend, vibrato…) was inferred from audio: a heuristic estimate */
  articulationEstimated?: boolean;
  /** true once the user set the articulation; says nothing about the position (that is `edited`) */
  articulationEdited?: boolean;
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
  source?: 'live' | 'simulation' | 'midi' | 'file';
  /** which stem was analysed (`guitar` after separation, `mix` otherwise) */
  sourceStem?: string;
  /** detector that produced the note (`mpm-mono`, `poly`, …) */
  engine?: string;
  /** largest bend while the note sounded (cents above the fretted note), when measured */
  bendCents?: number;
  /** pitch contour (cents from `midi`, every PITCH_STEP s from the start), when measured: bends, vibrato, slides as played */
  pitchCents?: number[];
  /** what the tab review changed: pitch moved an octave or a semitone, or the length */
  reviewed?: 'octave' | 'semitone' | 'length';
}

export interface TabOptions {
  tempo: number; // BPM
  /** grid resolution: 4 = sixteenth notes */
  subdivision: number;
  measuresPerLine: number;
  beatsPerMeasure: number;
}

const DEFAULT_OPTS: TabOptions = { tempo: 90, subdivision: 4, measuresPerLine: 4, beatsPerMeasure: 4 };

/** Ids of the notes sounding at time t, using the same ring model as the tab synth (see TabTiming). */
export function playingAt(tab: TabEvent[] | RingIndex, t: number): Set<number> {
  const index = Array.isArray(tab) ? buildRingIndex(tab) : tab;
  return new Set(soundingAt(index, t).map((n) => n.id));
}

/** One rendered tab line and where each note's mark sits in it (for highlighting). */
export interface TabLine {
  text: string;
  notes: { id: number; col: number; len: number }[];
}

/** Lay out six-string ASCII tablature (top line = highest string), keeping note positions. */
export function layoutAsciiTab(events: TabEvent[], tuning: number[], opts: Partial<TabOptions> = {}): TabLine[] {
  const o = { ...DEFAULT_OPTS, ...opts };
  const strings = tuning.length;
  const slot = 60 / o.tempo / o.subdivision;
  const slotsPerMeasure = o.beatsPerMeasure * o.subdivision;
  const lastSlot = events.reduce((m, e) => Math.max(m, Math.round(e.start / slot)), 0);
  const measures = Math.max(1, Math.ceil((lastSlot + 1) / slotsPerMeasure));
  const cell = 3;
  const grid: string[][] = Array.from({ length: strings }, () => Array(measures * slotsPerMeasure).fill('-'.repeat(cell)));
  const ids: (number | undefined)[][] = Array.from({ length: strings }, () => []);
  const used = new Map<string, number>();
  for (const e of [...events].sort((a, b) => a.start - b.start)) {
    let s = Math.round(e.start / slot);
    // nudge forward if the cell on that string is taken (fast runs)
    while (used.has(`${e.string}:${s}`)) s++;
    if (s >= grid[0].length) continue;
    used.set(`${e.string}:${s}`, 1);
    const mark = `${e.fret}${articulationMark(e.articulation)}`;
    grid[strings - 1 - e.string][s] = mark.padEnd(cell, '-').slice(0, cell);
    ids[strings - 1 - e.string][s] = e.id;
  }
  const names = tuning.map((m) => midiToNoteName(m).replace(/\d+$/, '')).reverse();
  const width = Math.max(...names.map((n) => n.length));
  const estimated = events.some((e) => !e.confirmed && !e.edited);
  const techniques = techniquesEstimated(events) ? ' · techniques (h p / b ~ m *) ESTIMATED from audio' : '';
  const lines: TabLine[] = [{ text: `Fretboard Live tab · ${o.tempo} BPM · ${estimated ? 'ESTIMATED positions (audio)' : 'confirmed positions'}${techniques}`, notes: [] }, { text: '', notes: [] }];
  for (let m0 = 0; m0 < measures; m0 += o.measuresPerLine) {
    for (let r = 0; r < strings; r++) {
      let text = `${names[r].padStart(width)}|`;
      const notes: TabLine['notes'] = [];
      for (let m = m0; m < Math.min(measures, m0 + o.measuresPerLine); m++) {
        for (let k = m * slotsPerMeasure; k < (m + 1) * slotsPerMeasure; k++) {
          const id = ids[r][k];
          if (id !== undefined) notes.push({ id, col: text.length, len: grid[r][k].replace(/-+$/, '').length });
          text += grid[r][k];
        }
        text += '|';
      }
      lines.push({ text, notes });
    }
    lines.push({ text: '', notes: [] });
  }
  while (lines.length && lines[lines.length - 1].text === '') lines.pop();
  return lines;
}

/** Render six-string ASCII tablature (top line = highest string). */
export function toAsciiTab(events: TabEvent[], tuning: number[], opts: Partial<TabOptions> = {}): string {
  return layoutAsciiTab(events, tuning, opts).map((l) => l.text).join('\n') + '\n';
}

function articulationMark(a?: string): string {
  switch (a) {
    case 'hammer-on': return 'h';
    case 'pull-off': return 'p';
    case 'slide': return '/';
    case 'bend': return 'b';
    case 'harmonic': return '*';
    case 'vibrato': return '~';
    case 'palm-mute': return 'm';
    default: return '';
  }
}

/** True when any technique label in the tab was inferred from audio (and not set by the user since). */
export function techniquesEstimated(events: TabEvent[]): boolean {
  return events.some((e) => e.articulationEstimated);
}

/** Where a note's articulation came from: set by the user, estimated from audio, or none recorded. */
function articulationSource(e: TabEvent): 'user' | 'estimated' | 'none' {
  return e.articulationEdited ? 'user' : e.articulationEstimated ? 'estimated' : 'none';
}

export function toJson(events: TabEvent[], tuning: number[], tempo: number): string {
  return JSON.stringify({
    app: 'Fretboard Live', version: 1, tempo,
    tuning: tuning.map((m) => midiToNoteName(m)),
    ...(techniquesEstimated(events) ? { techniques: 'Techniques marked articulationSource "estimated" were inferred from audio and are estimates.' } : {}),
    notes: events.map((e) => ({
      ...e, note: midiToNoteName(e.midi), stringNumber: tuning.length - e.string, positionSource: e.confirmed ? 'midi' : e.edited ? 'user' : 'estimated',
      articulationSource: articulationSource(e),
    })),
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

// ---------------------------------------------------------------------------
// MusicXML (Phase 7, §30): one guitar part on a TAB staff, 4/4, durations quantised
// to sixteenth notes at the given tempo. Simultaneous onsets become chords. Notes
// are cut at the barline (no ties) and each chord takes the shortest duration of
// its notes; a gap becomes a rest. Fine for import into notation editors; not a
// replacement for hand-made notation.
// ---------------------------------------------------------------------------

const STEP = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'];
const ALTER = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
const TYPE: Record<number, string> = { 1: '16th', 2: 'eighth', 3: 'eighth', 4: 'quarter', 6: 'quarter', 8: 'half', 12: 'half', 16: 'whole' };
const DOTTED = new Set([3, 6, 12]);

function splitDur(d: number): number[] {
  const out: number[] = [];
  for (const v of [16, 12, 8, 6, 4, 3, 2, 1]) while (d >= v) { out.push(v); d -= v; }
  return out;
}

/** Hammer-on / pull-off / slide: start on the previous note on the same string, stop on this one (KI-30). */
function legatoStartStop(events: TabEvent[]): Map<number, { start?: string; stop?: string }> {
  const marks = new Map<number, { start?: string; stop?: string }>();
  const sorted = [...events].sort((a, b) => a.start - b.start || a.id - b.id);
  for (const e of sorted) {
    const art = e.articulation;
    if (art !== 'hammer-on' && art !== 'pull-off' && art !== 'slide') continue;
    let prev: TabEvent | undefined;
    for (const p of sorted) if (p.string === e.string && p.start < e.start && (!prev || p.start > prev.start)) prev = p;
    const put = (id: number, patch: { start?: string; stop?: string }) => {
      const cur = marks.get(id) ?? {};
      marks.set(id, { ...cur, ...patch });
    };
    if (prev) {
      put(prev.id, { start: art });
      put(e.id, { stop: art });
    } else {
      put(e.id, { start: art, stop: art });
    }
  }
  return marks;
}

export function toMusicXml(events: TabEvent[], tuning: number[], tempo: number, title = 'Fretboard Live transcription'): string {
  const div = 4; // divisions per quarter = sixteenths
  const slot = 60 / tempo / div;
  const measureLen = 16;
  const sorted = [...events].sort((a, b) => a.start - b.start);
  // onset slot → notes
  const bySlot = new Map<number, TabEvent[]>();
  for (const e of sorted) {
    const s = Math.round(e.start / slot);
    const list = bySlot.get(s) ?? [];
    if (!list.some((x) => x.string === e.string)) list.push(e);
    bySlot.set(s, list);
  }
  const slots = [...bySlot.keys()].sort((a, b) => a - b);
  const endSlot = slots.length ? Math.max(...slots.map((s) => s + Math.max(1, Math.round(Math.min(...bySlot.get(s)!.map((e) => e.duration)) / slot)))) : measureLen;
  const measures = Math.max(1, Math.ceil(endSlot / measureLen));
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const legato = legatoStartStop(sorted);
  const noteXml = (e: TabEvent | null, dur: number, chord: boolean) => {
    const type = TYPE[dur] ?? '16th';
    if (!e) return `      <note><rest/><duration>${dur}</duration><voice>1</voice><type>${type}</type>${DOTTED.has(dur) ? '<dot/>' : ''}</note>`;
    const pc = ((e.midi % 12) + 12) % 12;
    const oct = Math.floor(e.midi / 12) - 1;
    const tech = [`<string>${tuning.length - e.string}</string>`, `<fret>${e.fret}</fret>`];
    const mark = legato.get(e.id);
    const slur = (tag: 'hammer-on' | 'pull-off', letter: string) => {
      if (mark?.start === tag) tech.push(`<${tag} type="start">${letter}</${tag}>`);
      if (mark?.stop === tag) tech.push(`<${tag} type="stop"/>`);
    };
    slur('hammer-on', 'H');
    slur('pull-off', 'P');
    if (e.articulation === 'bend') tech.push(`<bend><bend-alter>${Math.max(0.5, Math.round((e.bendCents ?? 200) / 50) / 2)}</bend-alter></bend>`);
    if (e.articulation === 'harmonic') tech.push('<harmonic><natural/></harmonic>');
    const orn = e.articulation === 'vibrato' ? '<ornaments><wavy-line type="start"/></ornaments>' : '';
    const slideStart = mark?.start === 'slide' ? '<slide type="start"/>' : '';
    const slideStop = mark?.stop === 'slide' ? '<slide type="stop"/>' : '';
    return `      <note>${chord ? '<chord/>' : ''}<pitch><step>${STEP[pc]}</step>${ALTER[pc] ? `<alter>${ALTER[pc]}</alter>` : ''}<octave>${oct}</octave></pitch><duration>${dur}</duration><voice>1</voice><type>${type}</type>${DOTTED.has(dur) ? '<dot/>' : ''}<notations>${slideStart}${slideStop}${orn}<technical>${tech.join('')}</technical></notations></note>`;
  };
  const parts: string[] = [];
  for (let m = 0; m < measures; m++) {
    const body: string[] = [];
    if (m === 0) {
      body.push(`      <attributes><divisions>${div}</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>TAB</sign><line>5</line></clef><staff-details><staff-lines>${tuning.length}</staff-lines>${tuning.map((t, i) => `<staff-tuning line="${i + 1}"><tuning-step>${STEP[((t % 12) + 12) % 12]}</tuning-step>${ALTER[((t % 12) + 12) % 12] ? `<tuning-alter>1</tuning-alter>` : ''}<tuning-octave>${Math.floor(t / 12) - 1}</tuning-octave></staff-tuning>`).join('')}</staff-details></attributes>`);
      body.push(`      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${tempo}</per-minute></metronome></direction-type><sound tempo="${tempo}"/></direction>`);
    }
    let pos = m * measureLen;
    const end = (m + 1) * measureLen;
    const inMeasure = slots.filter((s) => s >= pos && s < end);
    for (let i = 0; i < inMeasure.length; i++) {
      const s = inMeasure[i];
      if (s > pos) for (const d of splitDur(s - pos)) body.push(noteXml(null, d, false));
      const group = bySlot.get(s)!;
      const next = i + 1 < inMeasure.length ? inMeasure[i + 1] : end;
      const want = Math.max(1, Math.round(Math.min(...group.map((e) => e.duration)) / slot));
      const dur = Math.max(1, Math.min(want, next - s, end - s));
      // a chord shares one duration; split durations would need ties, so use the largest single value
      const d = splitDur(dur)[0];
      group.forEach((e, k) => body.push(noteXml(e, d, k > 0)));
      pos = s + d;
    }
    if (pos < end) for (const d of splitDur(end - pos)) body.push(noteXml(null, d, false));
    parts.push(`    <measure number="${m + 1}">\n${body.join('\n')}\n    </measure>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work><work-title>${esc(title)}</work-title></work>
  <identification><encoding><software>Fretboard Live</software></encoding><miscellaneous><miscellaneous-field name="positions">${events.some((e) => !e.confirmed && !e.edited) ? 'estimated from audio' : 'confirmed or edited'}</miscellaneous-field>${techniquesEstimated(events) ? '<miscellaneous-field name="techniques">estimated from audio</miscellaneous-field>' : ''}</miscellaneous></identification>
  <part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>
  <part id="P1">
${parts.join('\n')}
  </part>
</score-partwise>
`;
}

/** A printable HTML page with the ASCII tab (opened in a new window and printed by the browser). */
export function toPrintableHtml(ascii: string, title: string, notes: string): string {
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font-family:system-ui,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0 0 4px}p{font-size:12px;color:#444;margin:0 0 12px}
pre{font:12px/1.35 ui-monospace,Menlo,Consolas,monospace;white-space:pre;page-break-inside:auto}
@media print{body{margin:10mm}}</style></head><body><h1>${esc(title)}</h1><p>${esc(notes)}</p><pre>${esc(ascii)}</pre></body></html>`;
}

