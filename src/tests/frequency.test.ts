import { describe, expect, it } from 'vitest';
import { analyzeFrequency, centsOff, freqToMidi, midiToFreq, midiToNoteName, noteNameToMidi } from '../utils/FrequencyUtils';

const TABLE: [string, number][] = [
  ['E2', 82.41], ['A2', 110.0], ['D3', 146.83], ['G3', 196.0], ['B3', 246.94],
  ['E4', 329.63], ['A4', 440.0], ['C5', 523.25], ['E5', 659.26], ['E6', 1318.51],
];

describe('frequency → note conversion (MIDI = 69 + 12·log2(f/440))', () => {
  it.each(TABLE)('%s at %f Hz', (name, f) => {
    const info = analyzeFrequency(f);
    expect(info.fullName).toBe(name);
    expect(Math.abs(info.cents)).toBeLessThan(1);
    expect(midiToFreq(noteNameToMidi(name))).toBeCloseTo(f, 1);
  });

  it('A4 = MIDI 69, E2 = MIDI 40', () => {
    expect(freqToMidi(440)).toBe(69);
    expect(Math.round(freqToMidi(82.41))).toBe(40);
    expect(midiToNoteName(40)).toBe('E2');
  });

  it('supports alternative reference pitches (A432 / A442 / custom)', () => {
    expect(analyzeFrequency(432, 432).fullName).toBe('A4');
    expect(Math.abs(analyzeFrequency(432, 432).cents)).toBeLessThan(0.01);
    expect(analyzeFrequency(442, 442).fullName).toBe('A4');
    // 432 Hz measured against A440 is ~31.8 cents flat
    expect(centsOff(432, 440)).toBeCloseTo(-31.77, 1);
    expect(midiToFreq(69, 435)).toBe(435);
  });

  it('reports cents deviation', () => {
    expect(analyzeFrequency(440 * Math.pow(2, 10 / 1200)).cents).toBeCloseTo(10, 5);
    expect(analyzeFrequency(110 * Math.pow(2, -20 / 1200)).cents).toBeCloseTo(-20, 5);
  });
});
