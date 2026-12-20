import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveMicWouldHearSpeakers, liveStore } from '../store/AppStore';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('tab playback vs live microphone (KI-56)', () => {
  it('blocks speaker playback only while a live microphone (not MIDI or simulation) is listening', () => {
    const prev = liveStore.get();
    try {
      liveStore.set({ listening: false, source: 'live' });
      expect(liveMicWouldHearSpeakers()).toBe(false);
      liveStore.set({ listening: true, source: 'live' });
      expect(liveMicWouldHearSpeakers()).toBe(true);
      liveStore.set({ listening: true, source: 'midi' });
      expect(liveMicWouldHearSpeakers()).toBe(false);
      liveStore.set({ listening: true, source: 'simulation' });
      expect(liveMicWouldHearSpeakers()).toBe(false);
    } finally {
      liveStore.set({ listening: prev.listening, source: prev.source });
    }
  });

  it('AnalysisPage and TabView both call the shared guard', () => {
    const analysis = readFileSync(resolve(SRC, 'pages/AnalysisPage.tsx'), 'utf8');
    const tabView = readFileSync(resolve(SRC, 'components/TabView.tsx'), 'utf8');
    expect(analysis).toMatch(/liveMicWouldHearSpeakers\(\)/);
    expect(analysis).toMatch(/data-testid="tab-play-blocked"/);
    expect(tabView).toMatch(/liveMicWouldHearSpeakers\(\)/);
  });
});
