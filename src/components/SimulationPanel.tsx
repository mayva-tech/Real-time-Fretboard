import { useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { controller } from '../store/LiveController';
import { setSettings, useLive, useSettings } from '../store/AppStore';
import { TEST_SEQUENCES } from '../audio/ToneGenerator';
import { midiToFreq, midiToNoteName, noteNameToMidi } from '../utils/FrequencyUtils';
import { Badge, Button, Field, Panel, Slider } from './ui';

const REF = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4', 'A4', 'C5', 'E5', 'E6'];
const CHORDS: [string, string[]][] = [
  ['E5 power chord', ['E2', 'B2', 'E3']],
  ['C major', ['C3', 'E3', 'G3', 'C4', 'E4']],
  ['A minor', ['A2', 'E3', 'A3', 'C4', 'E4']],
  ['G7', ['G2', 'B2', 'D3', 'G3', 'B3', 'F4']],
  ['Am7', ['A2', 'E3', 'G3', 'C4', 'E4']],
];

export function SimulationPanel() {
  const listening = useLive((l) => l.listening);
  const source = useLive((l) => l.source);
  const mode = useSettings((s) => s.detectionMode);
  const a4 = useSettings((s) => s.a4);
  const [freq, setFreq] = useState(110);
  const simOn = listening && source === 'simulation';
  const liveOn = listening && source !== 'simulation';

  const ensure = async () => {
    if (liveOn) return false;
    if (!simOn) await controller.start('simulation');
    return true;
  };
  const run = async (fn: () => void) => {
    if (await ensure()) fn();
  };

  return (
    <Panel title={<span className="inline-flex items-center gap-1.5"><FlaskConical size={13} /> Simulation & test mode</span>} testId="simulation-panel"
      right={simOn ? <Badge tone="purple">SIMULATION ACTIVE</Badge> : <Badge>off</Badge>}>
      {liveOn ? (
        <p className="text-xs text-amber-300">Live detection is running. Stop listening to use simulated test tones — simulated notes are never mixed into live detection.</p>
      ) : (
        <div className="grid gap-3 text-xs">
          <p className="text-zinc-400">Synthetic guitar tones are played through the <b>real</b> detection engine (no microphone), and to your speakers. Click any fret on the neck to pluck it.</p>
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">Reference notes</div>
            <div className="flex flex-wrap gap-1">
              {REF.map((n) => (
                <Button key={n} testId={`sim-${n}`} className="!px-2 !py-0.5 font-mono text-xs" onClick={() => void run(() => controller.tone?.pluck(noteNameToMidi(n), { a4 }))}>
                  {n} <span className="text-zinc-500">{midiToFreq(noteNameToMidi(n), a4).toFixed(1)}</span>
                </Button>
              ))}
            </div>
          </div>
          <Field label="Test tone frequency" hint={`${freq.toFixed(1)} Hz · ${midiToNoteName(Math.round(69 + 12 * Math.log2(freq / a4)))}`}>
            <div className="flex items-center gap-2">
              <Slider ariaLabel="Test tone frequency" value={freq} min={70} max={1400} step={0.5} onChange={setFreq} />
              <Button className="!py-0.5" onClick={() => void run(() => controller.tone?.tone(freq, 1.5))}>Play</Button>
            </div>
          </Field>
          <div className="flex flex-wrap gap-1">
            <Button className="!py-0.5" testId="sim-chromatic" onClick={() => void run(() => controller.tone?.sequence(TEST_SEQUENCES.chromatic, 150, { a4 }))}>Chromatic E2→E3</Button>
            <Button className="!py-0.5" onClick={() => void run(() => controller.tone?.sequence(TEST_SEQUENCES.major, 120, { a4 }))}>C major scale</Button>
            <Button className="!py-0.5" onClick={() => void run(() => controller.tone?.sequence(TEST_SEQUENCES['minor-pentatonic'], 140, { a4 }))}>A minor pentatonic</Button>
            <Button className="!py-0.5" onClick={() => void run(() => controller.tone?.tone(midiToFreq(69, a4), 2.4, midiToFreq(71, a4)))}>Whole-step bend A4→B4</Button>
            <Button className="!py-0.5" onClick={() => void run(() => controller.tone?.tone(midiToFreq(64, a4), 2.2, undefined, { rate: 5.5, depthCents: 25 }))}>Vibrato on E4</Button>
          </div>
          <div>
            <div className="mb-1 flex items-center gap-2 text-[10px] uppercase tracking-wider text-zinc-500">
              Chord tests
              {mode !== 'poly' && mode !== 'auto' && <button className="normal-case tracking-normal text-sky-300 hover:underline" onClick={() => setSettings({ detectionMode: 'poly' })}>switch to Polyphonic mode to detect chords</button>}
            </div>
            <div className="flex flex-wrap gap-1">
              {CHORDS.map(([name, notes]) => (
                <Button key={name} className="!py-0.5" onClick={() => void run(() => controller.tone?.chord(notes.map(noteNameToMidi), { a4 }))}>{name}</Button>
              ))}
            </div>
          </div>
          {simOn && <Button className="justify-self-start !py-1" onClick={() => void controller.stop()}>Leave simulation</Button>}
        </div>
      )}
    </Panel>
  );
}

export function DiagnosticsPanel() {
  const d = useLive((l) => l.diag);
  const active = useLive((l) => l.activeNotes);
  const history = useLive((l) => l.history);
  const poly = useLive((l) => l.polyNotes);
  const s = useSettings((x) => x);
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex justify-between gap-2 border-b border-white/5 py-0.5"><span className="text-zinc-500">{k}</span><span className="font-mono text-zinc-200">{v}</span></div>
  );
  return (
    <Panel title="Diagnostics" testId="diagnostics">
      <div className="grid gap-x-6 text-[11px] sm:grid-cols-2">
        <div>
          {row('Input RMS', `${(20 * Math.log10(Math.max(d.rms, 1e-9))).toFixed(1)} dBFS`)}
          {row('Peak', d.peak.toFixed(3))}
          {row('Gate', d.gateOpen ? 'open' : 'closed')}
          {row('Raw frequency', d.rawFreq ? `${d.rawFreq.toFixed(2)} Hz` : '—')}
          {row('Clarity', d.clarity.toFixed(3))}
          {row('Octave corrected', d.octaveCorrected ? 'yes' : 'no')}
          {row('Algorithm', s.algorithm.toUpperCase())}
        </div>
        <div>
          {row('Sample rate', d.sampleRate ? `${d.sampleRate} Hz` : '—')}
          {row('Buffer / hop', `${d.bufferSize || s.bufferSize} / ${d.hop || 512}`)}
          {row('Processing / frame', `${d.procMs.toFixed(2)} ms`)}
          {row('Poly processing', d.polyMs ? `${d.polyMs.toFixed(1)} ms` : '—')}
          {row('Frames / s', d.framesPerSec.toFixed(0))}
          {row('Audio capture', d.capture === 'script-processor' ? 'ScriptProcessor (fallback)' : d.capture === 'worklet' ? 'AudioWorklet' : '—')}
          {row('Worker→UI delay', `${d.pipelineMs.toFixed(1)} ms`)}
          {row('Window length', d.windowLatencyMs ? `${d.windowLatencyMs.toFixed(1)} ms` : '—')}
        </div>
      </div>
      <div className="mt-2 text-[11px] text-zinc-400">
        <div>Active notes: <span className="font-mono text-emerald-300" data-testid="diag-active">{active.map((a) => midiToNoteName(a.midi)).join(' ') || '—'}</span></div>
        {(s.detectionMode === 'poly' || s.detectionMode === 'auto') && <div>Polyphonic set: <span className="font-mono text-sky-300">{poly.map((m) => midiToNoteName(m)).join(' ') || '—'}</span></div>}
        <div>Estimated positions: <span className="font-mono text-zinc-300">{active.map((a) => (a.estimate ? `S${6 - a.estimate.string}/F${a.estimate.fret} (score ${Math.round(a.estimate.probability * 100)}%)` : a.string !== undefined ? `S${6 - a.string}/F${a.fret} (MIDI)` : '—')).join(', ') || '—'}</span></div>
        <div className="mt-1">Recent events: <span className="font-mono text-zinc-400">{history.slice(-8).map((h) => `${h.name}${h.articulation && h.articulation !== 'picked' ? `(${h.articulation[0]})` : ''}`).join(' → ') || '—'}</span></div>
      </div>
    </Panel>
  );
}
