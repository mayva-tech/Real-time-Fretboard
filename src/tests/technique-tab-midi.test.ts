import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyseVibrato, classifyBend, TechniqueDetector } from '../guitar/TechniqueDetector';
import { toAsciiTab, toJson, toMidiFile, type TabEvent } from '../guitar/TablatureGenerator';
import { MidiEngine, type MidiNoteEvent } from '../midi/MidiEngine';
import { STANDARD } from '../guitar/TuningManager';

describe('technique detection', () => {
  it('vibrato: rate and depth from a pitch track', () => {
    const track = Array.from({ length: 100 }, (_, i) => ({ t: i * 0.0116, c: 3 + 25 * Math.sin(2 * Math.PI * 5.5 * i * 0.0116) }));
    const v = analyseVibrato(track);
    expect(v.detected).toBe(true);
    expect(v.rateHz).toBeGreaterThan(5);
    expect(v.rateHz).toBeLessThan(6);
    expect(v.depthCents).toBeGreaterThan(17);
    expect(v.depthCents).toBeLessThan(30);
    expect(v.consistency).toBeGreaterThan(0.8);
  });
  it('a steady note has no vibrato', () => {
    expect(analyseVibrato(Array.from({ length: 80 }, (_, i) => ({ t: i * 0.0116, c: 2 }))).detected).toBe(false);
  });
  it('bend classes', () => {
    expect(classifyBend(10).step).toBe('none');
    expect(classifyBend(48).step).toBe('quarter');
    expect(classifyBend(104).step).toBe('half');
    expect(classifyBend(190).step).toBe('whole');
    expect(classifyBend(290).step).toBe('1½ step');
  });
  it('tracks a whole-step bend from the fretted note', () => {
    const d = new TechniqueDetector();
    d.noteOn(69, 0, 'picked', false);
    let st = d.state;
    for (let i = 0; i <= 40; i++) st = d.update(i * 0.01, Math.min(200, i * 8));
    expect(st.bend.active).toBe(true);
    expect(st.bend.step).toBe('whole');
    expect(st.bend.targetMidi).toBe(71);
  });
});

describe('tablature', () => {
  const ev = (id: number, s: number, f: number, t: number, confirmed = false): TabEvent => ({ id, midi: STANDARD.strings[s] + f, string: s, fret: f, start: t, duration: 0.3, confirmed });
  const events = [ev(1, 1, 5, 0), ev(2, 1, 7, 0.33), ev(3, 2, 5, 0.66), ev(4, 2, 7, 1.0)];
  it('renders six-string ASCII tab with the right frets on the right strings', () => {
    const t = toAsciiTab(events, STANDARD.strings, { tempo: 90 });
    const lines = t.split('\n');
    const a = lines.find((l) => l.startsWith('A|'))!;
    const d = lines.find((l) => l.startsWith('D|'))!;
    expect(a).toMatch(/5.*7/);
    expect(d).toMatch(/5.*7/);
    expect(t).toMatch(/ESTIMATED/);
    expect(toAsciiTab(events.map((e) => ({ ...e, confirmed: true })), STANDARD.strings)).toMatch(/confirmed positions/);
  });
  it('JSON export distinguishes estimated vs MIDI-confirmed', () => {
    const j = JSON.parse(toJson([events[0], { ...events[1], confirmed: true }], STANDARD.strings, 100));
    expect(j.notes[0].positionSource).toBe('estimated');
    expect(j.notes[1].positionSource).toBe('midi');
    expect(j.tuning).toEqual(['E2', 'A2', 'D3', 'G3', 'B3', 'E4']);
  });
  it('MIDI export writes a valid SMF header and per-string channels', () => {
    const bytes = toMidiFile(events, 120);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('MThd');
    expect(String.fromCharCode(...bytes.slice(14, 18))).toBe('MTrk');
    // string index 1 (A string = string 5) → channel 5 → status 0x94
    expect([...bytes]).toContain(0x94);
  });
});

describe('Web MIDI input', () => {
  it('parses note on/off, velocity-0 note-off, pitch bend and channel→string mapping', () => {
    const m = new MidiEngine([6, 5, 4, 3, 2, 1]);
    const got: MidiNoteEvent[] = [];
    m.onEvent = (e) => got.push(e);
    m.handle({ data: new Uint8Array([0x90, 64, 100]), timeStamp: 0 }); // ch1 → string 1 (index 5)
    m.handle({ data: new Uint8Array([0x95, 40, 90]), timeStamp: 1 }); // ch6 → string 6 (index 0)
    m.handle({ data: new Uint8Array([0x90, 64, 0]), timeStamp: 2 });
    m.handle({ data: new Uint8Array([0xe0, 0x00, 0x60]), timeStamp: 3 }); // bend up
    m.handle({ data: new Uint8Array([0x85, 40, 0]), timeStamp: 4 });
    expect(got.map((g) => g.type)).toEqual(['noteOn', 'noteOn', 'noteOff', 'bend', 'noteOff']);
    expect(got[0].string).toBe(5);
    expect(got[1].string).toBe(0);
    expect(got[3].bendSemis).toBeCloseTo(1, 1);
    expect(MidiEngine.supported).toBe(false); // node: graceful fallback path
  });
});

describe('MIDI attach lifecycle (KI-27)', () => {
  afterEach(() => vi.unstubAllGlobals());

  function fakeAccess() {
    const port = {
      id: 'g',
      name: 'Fake',
      type: 'input' as const,
      state: 'connected',
      onmidimessage: null as ((m: unknown) => void) | null,
    };
    const access = {
      inputs: new Map([['g', port]]),
      onstatechange: null as ((e: { port: typeof port }) => void) | null,
    };
    vi.stubGlobal('navigator', { requestMIDIAccess: async () => access });
    return { port, access };
  }

  it('select → detach → replug does not re-attach', async () => {
    const { port, access } = fakeAccess();
    const m = new MidiEngine([1, 2, 3, 4, 5, 6]);
    await m.init();
    expect(m.select('g')).toBe(true);
    expect(m.attached).toBe(true);
    m.detach();
    expect(m.attached).toBe(false);
    port.state = 'disconnected';
    access.onstatechange?.({ port });
    port.state = 'connected';
    access.onstatechange?.({ port });
    expect(m.attached).toBe(false);
  });

  it('replug while still selected re-attaches', async () => {
    const { port, access } = fakeAccess();
    const m = new MidiEngine([1, 2, 3, 4, 5, 6]);
    await m.init();
    expect(m.select('g')).toBe(true);
    port.state = 'disconnected';
    access.onstatechange?.({ port });
    expect(m.attached).toBe(false);
    port.state = 'connected';
    access.onstatechange?.({ port });
    expect(m.attached).toBe(true);
  });
});
