import { describe, expect, it } from 'vitest';
import { renderTab } from '../analysis/TabSynth';
import { analyzeRecording, toTabEvents } from '../analysis/OfflineAnalyzer';
import { applyEdit } from '../guitar/TabEditor';
import { toAsciiTab, toJson, toMusicXml, type TabEvent } from '../guitar/TablatureGenerator';
import { buildPitchMap, reviewTab } from '../analysis/TabReview';

const SR = 48000;
const STD = [40, 45, 50, 55, 59, 64];
const ev = (id: number, extra: Partial<TabEvent> = {}): TabEvent =>
  ({ id, midi: 57, string: 2, fret: 7, start: id * 0.5, duration: 0.4, confirmed: false, ...extra });

describe('techniques from audio are labelled as estimates (KI-11)', () => {
  it('analysing a synthesised bent note marks its bend as estimated', async () => {
    const rise = Array.from({ length: 70 }, (_, i) => Math.round(200 * Math.min(1, Math.max(0, (i - 5) / 15))));
    const played = renderTab([ev(1, { start: 0.2, duration: 1.4, articulation: 'bend', pitchCents: rise })], { sampleRate: SR, duration: 2.2 });
    const r = await analyzeRecording(played, { sampleRate: SR, tuning: STD, fretCount: 22, capo: 0, a4: 440, profile: 'clean', mode: 'mono' });
    const main = toTabEvents(r.notes).find((t) => t.midi === 57)!;
    expect(main.articulation).toBe('bend');
    expect(main.articulationEstimated).toBe(true);
  });

  it('a plainly picked note carries no technique estimate', () => {
    const [t] = toTabEvents([{ id: 1, midi: 57, start: 0, end: 0.5, velocity: 0.6, confidence: 0.9, articulation: 'picked', bendCents: 0, vibrato: false, string: 2, fret: 7 } as never]);
    expect(t.articulationEstimated).toBe(false);
  });

  it('exports say when techniques are estimated, and not otherwise', () => {
    const est = [ev(1, { articulation: 'hammer-on', articulationEstimated: true }), ev(2)];
    const plain = [ev(1, { articulation: 'hammer-on', articulationEdited: true }), ev(2)];
    expect(toAsciiTab(est, STD).split('\n')[0]).toMatch(/techniques .*ESTIMATED from audio/);
    expect(toAsciiTab(plain, STD).split('\n')[0]).not.toMatch(/techniques/);
    const j = JSON.parse(toJson(est, STD, 90));
    expect(j.techniques).toMatch(/estimate/);
    expect(j.notes[0]).toMatchObject({ articulation: 'hammer-on', articulationEstimated: true, articulationSource: 'estimated' });
    expect(j.notes[1].articulationSource).toBe('none');
    expect(JSON.parse(toJson(plain, STD, 90)).notes[0].articulationSource).toBe('user');
    expect(JSON.parse(toJson(plain, STD, 90)).techniques).toBeUndefined();
    expect(toMusicXml(est, STD, 90)).toContain('<miscellaneous-field name="techniques">estimated from audio</miscellaneous-field>');
    expect(toMusicXml(plain, STD, 90)).not.toContain('name="techniques"');
  });
});

describe('editing an articulation does not mark the position as user-edited (KI-12)', () => {
  it('sets articulationEdited, clears the estimate, leaves edited/positionSource alone', () => {
    const [t] = applyEdit([ev(1, { articulation: 'slide', articulationEstimated: true })], { kind: 'articulation', id: 1, articulation: 'hammer-on' });
    expect(t).toMatchObject({ articulation: 'hammer-on', articulationEdited: true, articulationEstimated: false });
    expect(t.edited).toBeUndefined();
    const j = JSON.parse(toJson([t], STD, 90));
    expect(j.notes[0].positionSource).toBe('estimated');
    expect(j.notes[0].articulationSource).toBe('user');
    expect(toAsciiTab([t], STD)).toMatch(/ESTIMATED positions/);
  });

  it('a position move still marks edited, and keeps a user-set technique', () => {
    let tab = applyEdit([ev(1)], { kind: 'articulation', id: 1, articulation: 'vibrato' });
    tab = applyEdit(tab, { kind: 'move', id: 1, string: 3, fret: 2 });
    expect(tab[0]).toMatchObject({ edited: true, articulation: 'vibrato', articulationEdited: true });
  });

  it('the tab review never deletes a note whose technique the user set', async () => {
    // the recording plays E4 at each onset; the tab says Bb3 there, which the recording never sounds (an "extra" note)
    const heardNotes = [1, 2, 3, 4].map((id) => ({ ...ev(id), midi: 64, string: 5, fret: 0 }));
    const map = await buildPitchMap(renderTab(heardNotes, { sampleRate: SR, duration: 3 }), SR);
    const o = { tuning: STD, fretCount: 22, capo: 0, span: null };
    const plain = [1, 2, 3, 4].map((id) => ev(id, { midi: 58, fret: 8 }));
    const kept = (tab: TabEvent[]) => reviewTab(map, tab, o).tab.map((t) => t.id);
    const removed = plain.map((t) => t.id).filter((id) => !kept(plain).includes(id));
    expect(removed.length).toBeGreaterThan(0); // control: without protection the review does delete them
    const userSet = plain.map((t) => (removed.includes(t.id) ? applyEdit([t], { kind: 'articulation', id: t.id, articulation: 'bend' })[0] : t));
    expect(kept(userSet)).toEqual(expect.arrayContaining(removed));
    // an estimated technique is no reason to keep a note the recording does not play
    const estimated = plain.map((t) => (removed.includes(t.id) ? { ...t, articulation: 'slide', articulationEstimated: true } : t));
    for (const id of removed) expect(kept(estimated)).not.toContain(id);
  });
});
