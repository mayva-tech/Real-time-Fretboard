import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Follows static relative imports from a module and returns every reachable file. */
function importGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/^\s*import\s+(?!type\b)[^'"]*?from\s+['"](\.[^'"]+)['"]/gm)) {
      const base = resolve(dirname(f), m[1]);
      const cand = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((p) => existsSync(p) && !p.endsWith('/'));
      if (cand && !cand.endsWith('.css')) stack.push(cand);
    }
  }
  return seen;
}

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('architecture guarantees', () => {
  it('the overlay never imports the audio engine or opens the microphone (acceptance 12)', () => {
    const files = [...importGraph(resolve(SRC, 'components/OverlayView.tsx'))];
    const names = files.map((f) => f.replace(SRC, ''));
    expect(names.some((n) => /AudioEngine|LiveController|AudioInputManager|PitchWorker/.test(n))).toBe(false);
    for (const f of files) expect(readFileSync(f, 'utf8')).not.toMatch(/getUserMedia/);
  });

  it('stopping the engine stops every microphone track and closes the AudioContext (acceptance 11, static check)', () => {
    const src = readFileSync(resolve(SRC, 'audio/AudioEngine.ts'), 'utf8');
    const stop = src.slice(src.indexOf('async stop()'));
    expect(stop).toMatch(/getTracks\(\)\.forEach\([^)]*\)\s*=>\s*{[\s\S]*?t\.stop\(\)/);
    expect(stop).toMatch(/ctx\.close\(\)/);
    expect(stop).toMatch(/worker\.terminate\(\)/);
  });

  it('voice-processing is disabled and the mic is never routed to the speakers', () => {
    const inp = readFileSync(resolve(SRC, 'audio/AudioInputManager.ts'), 'utf8');
    expect(inp).toMatch(/echoCancellation: false/);
    expect(inp).toMatch(/autoGainControl: false/);
    expect(inp).toMatch(/noiseSuppression: false/);
    const eng = readFileSync(resolve(SRC, 'audio/AudioEngine.ts'), 'utf8');
    expect(eng).not.toMatch(/mic\??\.connect\(\s*(this\.)?ctx\.destination/);
    expect(eng).toMatch(/sink\.gain\.value = 0/);
  });

  it('analysis and live tab playback refuse while the microphone is live (KI-56)', () => {
    const analysis = readFileSync(resolve(SRC, 'pages/AnalysisPage.tsx'), 'utf8');
    const tabView = readFileSync(resolve(SRC, 'components/TabView.tsx'), 'utf8');
    const store = readFileSync(resolve(SRC, 'store/AppStore.ts'), 'utf8');
    expect(store).toMatch(/export function liveMicWouldHearSpeakers/);
    expect(analysis).toMatch(/liveMicWouldHearSpeakers\(\)/);
    expect(tabView).toMatch(/liveMicWouldHearSpeakers\(\)/);
  });

  it('simulated tones are refused while live detection runs (acceptance 13, static check)', () => {
    const c = readFileSync(resolve(SRC, 'store/LiveController.ts'), 'utf8');
    expect(c).toMatch(/never inject notes while live detection is running/);
    // the tone generator is only reachable while the unified input state says "simulation"
    // (behavioural coverage: src/tests/input-state.test.ts)
    expect(c).toMatch(/get tone\(\)\s*{\s*return liveStore\.get\(\)\.input\.input === 'simulation'/);
  });
});
