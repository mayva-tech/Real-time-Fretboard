import { useState } from 'react';
import { Download, ExternalLink, RotateCcw } from 'lucide-react';
import { Badge, Button, Field, Panel, Segmented, Select, Slider, Toggle } from '../components/ui';
import { DEFAULT_COLORS, DEFAULT_SETTINGS, setSettings, useLive, useSettings, type NoteColors } from '../store/AppStore';
import { STANDARD, TUNINGS, describeTuning, matchPreset } from '../guitar/TuningManager';
import { CALIBRATION_STEPS } from '../guitar/TimbreModel';
import { midiToNoteName } from '../utils/FrequencyUtils';
import { controller } from '../store/LiveController';
import { compatibility } from '../audio/AudioInputManager';
import { applyUpdate, promptInstall, pwaStore } from '../pwa/registerSW';
import { calibrateNoiseFloor } from '../audio/Calibration';
import { openOverlayWindow } from '../components/FretboardToolbar';
import { bridgeStatus } from '../store/OverlayBridge';
import { useStore } from '../store/createStore';
import { DEFAULT_TRACKER_PARAMS, PROFILES, PROFILE_LIST, profileSettings, type TrackerParams } from '../audio/DetectionProfiles';

const TRACKER_FIELDS: [keyof TrackerParams, string, number, number, number, (v: number) => string][] = [
  ['stableFrames', 'Frames to confirm a note', 1, 6, 1, (v) => `${v}`],
  ['releaseSec', 'Release after silence', 0.03, 0.2, 0.01, (v) => `${Math.round(v * 1000)} ms`],
  ['onsetRatio', 'Loudness attack ratio', 1.3, 3, 0.1, (v) => `×${v.toFixed(1)}`],
  ['onsetThreshold', 'Pick-attack sensitivity', 2, 20, 1, (v) => `${v}`],
  ['stabilityMargin', 'Stable-pitch clarity margin', 0, 0.25, 0.01, (v) => v.toFixed(2)],
  ['maxLegatoSemis', 'Max legato jump', 3, 12, 1, (v) => `${v} st`],
  ['restartBlockSec', 'Block ringing re-trigger', 0, 2, 0.1, (v) => `${v.toFixed(1)} s`],
  ['minRepickSec', 'Fastest re-pick', 0.03, 0.2, 0.005, (v) => `${Math.round(v * 1000)} ms`],
];

const NOTE_RANGE = Array.from({ length: 49 }, (_, i) => 28 + i); // E1..E5

/** EXPERIMENTAL: record the same pitch on different strings so timbre can support the position estimate. */
function TimbreCalibration() {
  const s = useSettings((x) => x);
  const samples = useLive((l) => l.timbreSamples);
  const waiting = useLive((l) => l.timbreCapture);
  const listening = useLive((l) => l.listening);
  const standard = s.tuning.join() === STANDARD.strings.join() && s.capo === 0;
  return (
    <div className="grid gap-2 rounded-lg p-2 ring-1 ring-white/5" data-testid="timbre-calibration">
      <div className="flex items-center gap-2 text-xs">
        <span className="font-medium text-zinc-300">String timbre calibration</span><Badge tone="amber">experimental</Badge>
        <span className="ml-auto text-zinc-500">{samples} samples</span>
      </div>
      <p className="text-[11px] text-zinc-500">Start listening, press a step, then play that note on that string (twice per step is best). Timbre is used only as extra evidence, and only near the calibrated pitches. Not validated on a real guitar yet; stored on this device only.</p>
      {!standard && <p className="text-[11px] text-amber-300/80">The steps assume standard tuning without capo.</p>}
      <div className="flex flex-wrap gap-1">
        {CALIBRATION_STEPS.map((st) => {
          const active = waiting?.midi === st.midi && waiting.string === st.string;
          return (
            <button key={`${st.midi}:${st.string}`} disabled={!listening || !standard} onClick={() => controller.captureTimbre(st.midi, st.string)}
              className={`rounded px-2 py-0.5 font-mono text-[11px] ring-1 disabled:opacity-40 ${active ? 'bg-amber-500/20 ring-amber-400/50 text-amber-100' : 'ring-white/10 hover:bg-white/5'}`}>
              {midiToNoteName(st.midi)} · string {s.tuning.length - st.string}, fret {st.fret} ({controller.timbre.count(st.midi, st.string)})
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <Toggle checked={s.timbreEvidence} onChange={(v) => setSettings({ timbreEvidence: v })} label="Use timbre as position evidence" testId="timbre-evidence" />
        <Button variant="ghost" className="ml-auto !py-0.5 text-xs" disabled={!samples} onClick={() => controller.clearTimbre()}><RotateCcw size={12} /> Clear</Button>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const s = useSettings((x) => x);
  const midiStatus = useLive((l) => l.midiStatus);
  const midiInputs = useLive((l) => l.midiInputs);
  const listening = useLive((l) => l.listening);
  const learned = useLive((l) => l.learnedCorrections);
  const [cal, setCal] = useState<string | null>(null);
  const compat = compatibility();
  const preset = matchPreset(s.tuning);
  const colorKeys: [keyof NoteColors, string][] = [
    ['live', 'Currently played'], ['root', 'Root notes'], ['chord', 'Chord tones'], ['scale', 'Scale notes (outline)'],
    ['target', 'Target notes'], ['outside', 'Outside the scale'], ['recent', 'Recently played'],
  ];
  const overlayUrl = `${location.origin}${location.pathname}?overlay=1`;
  const prof = s.detectionProfile === 'custom' ? null : PROFILES[s.detectionProfile];
  const profileModified = !!prof && (Object.entries(profileSettings(prof)) as [keyof typeof s, unknown][]).some(([k, v]) => s[k] !== v);

  return (
    <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
      <Panel title="Tuning & capo" testId="settings-tuning">
        <div className="grid gap-3">
          <Field label="Preset">
            <Select ariaLabel="Tuning preset" testId="tuning-select" value={preset?.id ?? 'custom'} onChange={(id) => { const t = TUNINGS.find((x) => x.id === id); if (t) setSettings({ tuningId: t.id, tuning: t.strings }); }}
              options={[...TUNINGS.map((t) => ({ value: t.id, label: `${t.name} — ${describeTuning(t.strings)}` })), { value: 'custom', label: 'Custom' }]} />
          </Field>
          <div className="grid grid-cols-6 gap-1">
            {s.tuning.map((m, i) => (
              <label key={i} className="flex flex-col items-center gap-0.5 text-[10px] text-zinc-500">
                Str {s.tuning.length - i}
                <select aria-label={`String ${s.tuning.length - i} tuning`} className="w-full rounded bg-ink-800 px-0.5 py-1 text-xs text-zinc-100" value={m}
                  onChange={(e) => setSettings({ tuningId: 'custom', tuning: s.tuning.map((x, j) => (j === i ? +e.target.value : x)) })}>
                  {NOTE_RANGE.map((n) => <option key={n} value={n}>{midiToNoteName(n)}</option>)}
                </select>
              </label>
            ))}
          </div>
          <Field label="Capo" hint={s.capo ? `fret ${s.capo}` : 'none'}>
            <Slider ariaLabel="Capo" value={s.capo} min={0} max={12} onChange={(v) => setSettings({ capo: v })} />
          </Field>
          <Field label="Reference pitch (A4)" hint={`${s.a4} Hz`}>
            <div className="flex items-center gap-2">
              <Segmented size="sm" value={[432, 440, 442].includes(s.a4) ? s.a4 : 0} onChange={(v) => v && setSettings({ a4: v })} options={[{ value: 432, label: '432' }, { value: 440, label: '440' }, { value: 442, label: '442' }, { value: 0, label: 'Custom' }]} />
              <input type="number" aria-label="Custom reference frequency" min={400} max={480} step={0.1} value={s.a4} onChange={(e) => setSettings({ a4: Math.min(480, Math.max(400, +e.target.value || 440)) })} className="w-20 rounded bg-ink-900 px-1.5 py-1 text-sm" />
            </div>
          </Field>
        </div>
      </Panel>

      <Panel title="Audio engine" testId="settings-audio" right={profileModified ? <Badge tone="amber">profile modified</Badge> : undefined}>
        <div className="grid gap-3">
          <Field label="Detection profile" hint={s.detectionProfile === 'custom' ? 'your settings' : undefined}>
            <Select ariaLabel="Detection profile" testId="detection-profile" value={s.detectionProfile}
              onChange={(v) => (v === 'custom' ? setSettings({ detectionProfile: 'custom', customTracker: { ...DEFAULT_TRACKER_PARAMS, ...s.customTracker } }) : setSettings(profileSettings(PROFILES[v])))}
              options={[...PROFILE_LIST.map((p) => ({ value: p.id, label: p.label })), { value: 'custom' as const, label: 'Custom (advanced)' }]} />
          </Field>
          <p className="-mt-1 text-[11px] text-zinc-500">{s.detectionProfile === 'custom' ? 'Every parameter below is yours, including the note-tracker settings. Saved in this browser.' : PROFILES[s.detectionProfile].description}</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Pitch algorithm">
              <Select ariaLabel="Pitch algorithm" value={s.algorithm} onChange={(v) => setSettings({ algorithm: v })} options={[{ value: 'mpm', label: 'McLeod (Pitchy) — default' }, { value: 'yin', label: 'YIN' }]} />
            </Field>
            <Field label="Buffer size">
              <Select ariaLabel="Buffer size" value={s.bufferSize} onChange={(v) => setSettings({ bufferSize: v })} options={[
                { value: 1024, label: '1024 — fastest (≥ ~110 Hz reliable)' }, { value: 2048, label: '2048 — balanced (default)' }, { value: 4096, label: '4096 — most stable' }]} />
            </Field>
          </div>
          <Field label="High-pass filter" hint={`${s.highPassHz} Hz`}><Slider ariaLabel="High-pass" value={s.highPassHz} min={20} max={120} onChange={(v) => setSettings({ highPassHz: v })} /></Field>
          <Field label="Low-pass filter" hint={`${s.lowPassHz} Hz`}><Slider ariaLabel="Low-pass" value={s.lowPassHz} min={1500} max={12000} step={100} onChange={(v) => setSettings({ lowPassHz: v })} /></Field>
          <Field label="Pitch clarity threshold" hint={s.clarityThreshold.toFixed(2)}><Slider ariaLabel="Clarity threshold" value={s.clarityThreshold} min={0.6} max={0.98} step={0.01} onChange={(v) => setSettings({ clarityThreshold: v })} /></Field>
          <Field label="Noise gate" hint={`${s.gateDb} dB`}><Slider ariaLabel="Gate" value={s.gateDb} min={-80} max={-20} onChange={(v) => setSettings({ gateDb: v })} /></Field>
          <div className="flex items-center gap-2">
            <Button disabled={!listening} onClick={async () => { setCal('Mute your strings… measuring for 2 s'); const r = await calibrateNoiseFloor(); setSettings({ gateDb: r.gateDb }); setCal(`Noise floor ${r.floorDb.toFixed(0)} dB → gate set to ${r.gateDb} dB`); }}>Calibrate noise gate</Button>
            <span className="text-[11px] text-zinc-400">{cal ?? (listening ? 'Mute the strings, then calibrate.' : 'Start listening first.')}</span>
          </div>
          {s.detectionProfile === 'custom' && (
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-ink-900/60 p-2 ring-1 ring-white/5" data-testid="custom-tracker">
              {TRACKER_FIELDS.map(([key, label, min, max, step, fmt]) => {
                const v = s.customTracker[key] ?? DEFAULT_TRACKER_PARAMS[key];
                return (
                  <Field key={key} label={label} hint={fmt(v)}>
                    <Slider ariaLabel={label} value={Number.isFinite(v) ? v : max} min={min} max={max} step={step} onChange={(x) => setSettings({ customTracker: { ...s.customTracker, [key]: x } })} />
                  </Field>
                );
              })}
            </div>
          )}
          <p className="text-[11px] text-zinc-500">Buffer trade-off: 1024 samples ≈ 21 ms at 48 kHz but cannot resolve low E (82 Hz) with YIN; 2048 ≈ 43 ms handles the whole guitar range; 4096 ≈ 85 ms is the most stable for drop tunings.</p>
          <Button variant="ghost" className="justify-self-start" onClick={() => setSettings({ algorithm: DEFAULT_SETTINGS.algorithm, bufferSize: DEFAULT_SETTINGS.bufferSize, highPassHz: DEFAULT_SETTINGS.highPassHz, lowPassHz: DEFAULT_SETTINGS.lowPassHz, clarityThreshold: DEFAULT_SETTINGS.clarityThreshold, gateDb: DEFAULT_SETTINGS.gateDb, inputGainDb: 0, detectionProfile: DEFAULT_SETTINGS.detectionProfile, customTracker: {} })}><RotateCcw size={13} /> Reset audio defaults</Button>
        </div>
      </Panel>

      <Panel title="Position estimation" testId="position-settings">
        <div className="grid gap-3">
          <Field label="Engine">
            <Select ariaLabel="Position engine" testId="position-engine" value={s.positionEngine} onChange={(v) => setSettings({ positionEngine: v })} options={[
              { value: 'beam', label: 'Multi-hypothesis (V2)' }, { value: 'greedy', label: 'Greedy (V1, fallback)' }]} />
          </Field>
          {s.positionEngine === 'beam' && (
            <Field label="Fingering paths kept" hint={String(s.positionHypotheses)}>
              <Slider ariaLabel="Fingering paths kept" testId="position-hypotheses" value={s.positionHypotheses} min={1} max={32} step={1} onChange={(v) => setSettings({ positionHypotheses: v })} />
            </Field>
          )}
          <Field label="Playable hand span" hint={s.handSpanLimit ? `${s.handSpanFrets} frets` : 'off'}>
            <div className="flex flex-wrap items-center gap-2">
              <Select ariaLabel="Hand span limit" testId="hand-span" value={s.handSpanLimit ? s.handSpanStrictness : 'off'} onChange={(v) => setSettings(v === 'off' ? { handSpanLimit: false } : { handSpanLimit: true, handSpanStrictness: v })} options={[
                { value: 'normal', label: 'On — normal (notes within 0.6 s)' }, { value: 'strict', label: 'On — strict (within 1 s)' }, { value: 'fast', label: 'On — fast runs only (0.35 s)' }, { value: 'off', label: 'Off' }]} />
              {s.handSpanLimit && <div className="w-40"><Slider ariaLabel="Maximum fret stretch" testId="hand-span-frets" value={s.handSpanFrets} min={3} max={6} step={1} onChange={(v) => setSettings({ handSpanFrets: v })} /></div>}
            </div>
          </Field>
          <Field label="Hard-to-press frets on thick strings" hint={s.comfortLimit ? `lowest ≤ ${s.comfortLowFret}, next two ≤ ${s.comfortMidFret}` : 'off'}>
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <Select ariaLabel="Thick-string fret limit" testId="comfort-limit" value={s.comfortLimit ? 'on' : 'off'} onChange={(v) => setSettings({ comfortLimit: v === 'on' })} options={[{ value: 'on', label: 'Avoid' }, { value: 'off', label: 'Allow' }]} />
              {s.comfortLimit && <>
                <label className="flex w-44 items-center gap-2">Low string ≤ {s.comfortLowFret}<Slider ariaLabel="Highest fret on the lowest string" testId="comfort-low" value={s.comfortLowFret} min={10} max={s.fretCount} step={1} onChange={(v) => setSettings({ comfortLowFret: v })} /></label>
                <label className="flex w-44 items-center gap-2">Next two ≤ {s.comfortMidFret}<Slider ariaLabel="Highest fret on the next two strings" testId="comfort-mid" value={s.comfortMidFret} min={10} max={s.fretCount} step={1} onChange={(v) => setSettings({ comfortMidFret: v })} /></label>
              </>}
            </div>
          </Field>
          <p className="text-[11px] text-zinc-500">Hand span: generated tab keeps fretted notes played close together within this many frets, so it can be fingered without impossible stretches; open strings are exempt and a slide on one string may travel. A real jump is still allowed when no in-span fingering exists. Applies to the beam engine (live tab and recording analysis). Thick-string limit: the tab plays those notes on a thinner string instead (standard tuning: low E up to fret 17, A and D up to 19); it applies to every engine, chords and the tab review.</p>
          <p className="text-[11px] text-zinc-500">Positions are estimates from pitch and phrase continuity. With several paths kept, later notes can revise the tablature of earlier ones; the live display is never moved backwards.</p>
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <span data-testid="learned-count">Learned corrections: {learned}</span>
            <Button variant="ghost" className="!py-0.5 text-xs" disabled={!learned} onClick={() => controller.clearLearnedPositions()}><RotateCcw size={12} /> Forget</Button>
          </div>
          <TimbreCalibration />
        </div>
      </Panel>

      <Panel title="Fretboard appearance">
        <div className="grid gap-3">
          <Field label="Wood"><Segmented size="sm" value={s.theme} onChange={(v) => setSettings({ theme: v })} options={[{ value: 'rosewood', label: 'Rosewood' }, { value: 'ebony', label: 'Ebony' }, { value: 'maple', label: 'Maple' }, { value: 'studio', label: 'Studio (video)' }, { value: 'minimal', label: 'Minimalist' }]} /></Field>
          <Field label="Fret spacing"><Segmented size="sm" value={s.spacing} onChange={(v) => setSettings({ spacing: v })} options={[{ value: 'realistic', label: 'Realistic' }, { value: 'equal', label: 'Equal (readable)' }]} /></Field>
          <Field label="Marker size" hint={`${Math.round(s.markerScale * 100)}%`}><Slider ariaLabel="Marker size" value={s.markerScale} min={0.6} max={1.4} step={0.05} onChange={(v) => setSettings({ markerScale: v })} /></Field>
          <Field label="Smart-position playing style">
            <Select ariaLabel="Playing style" value={s.playingStyle} onChange={(v) => setSettings({ playingStyle: v })} options={[
              { value: 'balanced', label: 'Balanced' }, { value: 'lead', label: 'Lead (higher positions)' }, { value: 'open-position', label: 'Open position / chords' }, { value: 'low-frets', label: 'Beginner (low frets)' }]} />
          </Field>
          <Toggle checked={s.showFretNumbers} onChange={(v) => setSettings({ showFretNumbers: v })} label="Fret numbers" />
          <Toggle checked={s.showAlternatives} onChange={(v) => setSettings({ showAlternatives: v })} label="Show alternative positions (smart mode)" />
          <Toggle checked={s.showRecent} onChange={(v) => setSettings({ showRecent: v })} label="Show recently played notes (purple)" />
        </div>
      </Panel>

      <Panel title="Note colours" right={<Button variant="ghost" className="!py-0.5 text-xs" onClick={() => setSettings({ colors: DEFAULT_COLORS })}><RotateCcw size={12} /> Reset</Button>}>
        <div className="grid grid-cols-2 gap-2">
          {colorKeys.map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 text-xs text-zinc-300">
              <input type="color" aria-label={label} value={s.colors[k]} onChange={(e) => setSettings({ colors: { ...s.colors, [k]: e.target.value } })} className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent" />
              {label}
            </label>
          ))}
        </div>
      </Panel>

      <Panel title="MIDI guitar (per-string)" testId="settings-midi" right={<Badge tone={midiStatus === 'Connected' ? 'green' : 'zinc'}>{midiStatus}</Badge>}>
        <div className="grid gap-3">
          <div className="flex gap-2">
            <Button onClick={() => void controller.connectMidi()}>Connect MIDI</Button>
            <Select ariaLabel="MIDI input" value={s.midiInputId} onChange={(v) => setSettings({ midiInputId: v })} options={[{ value: '', label: 'First available input' }, ...midiInputs.map((i) => ({ value: i.id, label: i.name }))]} />
          </div>
          <div className="grid grid-cols-6 gap-1">
            {s.tuning.map((_, i) => (
              <label key={i} className="flex flex-col items-center gap-0.5 text-[10px] text-zinc-500">
                Str {s.tuning.length - i}
                <select aria-label={`MIDI channel for string ${s.tuning.length - i}`} className="w-full rounded bg-ink-800 px-0.5 py-1 text-xs text-zinc-100" value={s.midiChannelMap[i]}
                  onChange={(e) => setSettings({ midiChannelMap: s.midiChannelMap.map((c, j) => (j === i ? +e.target.value : c)) })}>
                  {Array.from({ length: 16 }, (_, c) => <option key={c} value={c + 1}>ch {c + 1}</option>)}
                </select>
              </label>
            ))}
          </div>
          <Field label="Pitch-bend range" hint={`±${s.midiBendRange} semitones`}>
            <Segmented size="sm" value={s.midiBendRange} onChange={(v) => setSettings({ midiBendRange: v })} options={[{ value: 2, label: '±2' }, { value: 12, label: '±12' }, { value: 24, label: '±24' }, { value: 48, label: '±48' }]} />
          </Field>
          <p className="text-[11px] text-zinc-500">Set your converter to per-string (mono) mode. Default: string 1 → channel 1 … string 6 → channel 6. Note On/Off (incl. velocity-0 Note On), velocity, pitch bend, All Notes Off (CC 123) and All Sound Off (CC 120) are supported. Match the pitch-bend range to your converter. Select “MIDI · per-string” detection on the Live page and press Start MIDI — the microphone is not used.</p>
        </div>
      </Panel>

      <Panel title="YouTube / OBS overlay" testId="settings-overlay">
        <div className="grid gap-3">
          <Field label="Background"><Segmented size="sm" value={s.overlay.background} onChange={(v) => setSettings({ overlay: { ...s.overlay, background: v } })} options={[{ value: 'transparent', label: 'Transparent' }, { value: 'dark', label: 'Dark' }, { value: 'green', label: 'Green screen' }]} /></Field>
          <Field label="Orientation"><Segmented size="sm" value={s.overlay.orientation} onChange={(v) => setSettings({ overlay: { ...s.overlay, orientation: v } })} options={[{ value: 'vertical', label: 'Vertical' }, { value: 'horizontal', label: 'Horizontal' }]} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Width" hint={`${s.overlay.width}px`}><Slider ariaLabel="Overlay width" value={s.overlay.width} min={200} max={1920} step={10} onChange={(v) => setSettings({ overlay: { ...s.overlay, width: v } })} /></Field>
            <Field label="Height" hint={`${s.overlay.height}px`}><Slider ariaLabel="Overlay height" value={s.overlay.height} min={150} max={1080} step={10} onChange={(v) => setSettings({ overlay: { ...s.overlay, height: v } })} /></Field>
          </div>
          <Field label="Text size" hint={`${Math.round(s.overlay.textScale * 100)}%`}><Slider ariaLabel="Overlay text size" value={s.overlay.textScale} min={0.6} max={1.6} step={0.05} onChange={(v) => setSettings({ overlay: { ...s.overlay, textScale: v } })} /></Field>
          <Toggle checked={s.overlay.showFretNumbers} onChange={(v) => setSettings({ overlay: { ...s.overlay, showFretNumbers: v } })} label="Fret numbers" />
          <Toggle checked={s.overlay.showScale} onChange={(v) => setSettings({ overlay: { ...s.overlay, showScale: v } })} label="Show scale / chord background" />
          <Field label="Note size" hint={`${Math.round(s.overlay.noteScale * 100)}%`}><Slider ariaLabel="Overlay note size" value={s.overlay.noteScale} min={0.6} max={1.8} step={0.05} onChange={(v) => setSettings({ overlay: { ...s.overlay, noteScale: v } })} /></Field>
          <Field label="Visual delay" hint={`${s.overlay.delayMs} ms`}><Slider ariaLabel="Overlay visual delay" value={s.overlay.delayMs} min={0} max={1000} step={10} onChange={(v) => setSettings({ overlay: { ...s.overlay, delayMs: v } })} /></Field>
          <p className="-mt-2 text-[11px] text-zinc-500">Delays the overlay so the notes line up with a camera that lags behind the audio.</p>
          <Toggle checked={s.overlay.fretRange !== null} onChange={(v) => setSettings({ overlay: { ...s.overlay, fretRange: v ? [0, Math.min(12, s.fretCount)] : null } })} label="Own fret range (otherwise mirrors the app's view)" />
          {s.overlay.fretRange && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="From fret" hint={s.overlay.fretRange[0]}><Slider ariaLabel="Overlay first fret" value={s.overlay.fretRange[0]} min={0} max={s.fretCount - 1} onChange={(v) => setSettings({ overlay: { ...s.overlay, fretRange: [v, Math.max(v + 1, s.overlay.fretRange![1])] } })} /></Field>
              <Field label="To fret" hint={s.overlay.fretRange[1]}><Slider ariaLabel="Overlay last fret" value={s.overlay.fretRange[1]} min={1} max={s.fretCount} onChange={(v) => setSettings({ overlay: { ...s.overlay, fretRange: [Math.min(s.overlay.fretRange![0], v - 1), v] } })} /></Field>
            </div>
          )}
          <Toggle checked={s.overlay.showChordName} onChange={(v) => setSettings({ overlay: { ...s.overlay, showChordName: v } })} label="Key / scale and chord name" />
          <Toggle checked={s.overlay.trails} onChange={(v) => setSettings({ overlay: { ...s.overlay, trails: v } })} label="Note trails (previous notes fade out)" />
          <Toggle checked={s.overlay.hideStatus} onChange={(v) => setSettings({ overlay: { ...s.overlay, hideStatus: v } })} label="Hide status messages (clean capture)" />
          <OverlayLinkStatus />
          <p className="text-[11px] leading-relaxed text-zinc-500">
            The overlay mirrors the main app’s visible fret range, tuning, colours and live notes. It never opens the microphone.
          </p>
          <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-relaxed text-zinc-400">
            <li><b className="text-zinc-200">Recommended:</b> click “Open overlay window”, choose <i>Green screen</i> (or <i>Dark</i>), then in OBS add a <b>Window Capture</b> of that window and apply a Chroma Key filter.</li>
            <li><b className="text-zinc-200">Browser Source:</b> notes travel over BroadcastChannel, which only connects pages in the <i>same</i> browser. An OBS Browser Source runs inside OBS’s own browser, so it only receives notes if Fretboard Live itself also runs inside OBS (e.g. as a Custom Browser Dock) — this depends on your OBS setup.</li>
          </ol>
          <code className="break-all rounded bg-ink-950 px-2 py-1 text-[11px] text-emerald-300">{overlayUrl}</code>
          <p className="text-[11px] text-zinc-500">URL options: <code>&amp;bg=green|dark|transparent</code>, <code>&amp;orientation=vertical|horizontal</code>, <code>&amp;from=5&amp;to=17</code>, <code>&amp;delay=120</code>, <code>&amp;controls=0</code>, <code>&amp;session={controller.overlay.session}</code> (follow this tab only). Double-click the overlay for full screen.</p>
          <Field label="Local bridge for an OBS Browser Source (optional)">
            <input aria-label="Bridge URL" data-testid="bridge-url" type="text" placeholder="ws://127.0.0.1:8787/ws" value={s.bridgeUrl}
              onChange={(e) => setSettings({ bridgeUrl: e.target.value.trim() })} className="rounded-lg border border-white/10 bg-ink-800 px-2.5 py-1.5 text-sm" />
          </Field>
          <p className="text-[11px] leading-relaxed text-zinc-500">Run <code>npm run build &amp;&amp; npm run bridge</code> on this computer, enter <code>ws://127.0.0.1:8787/ws</code> above, then use <code>http://127.0.0.1:8787/?overlay=1&amp;ws=auto&amp;bg=transparent</code> as the OBS Browser Source. The bridge only listens on this computer and relays note events, never audio. Without it, the overlay window + Window Capture works with no extra software.</p>
          <Button className="justify-self-start" onClick={() => { (window as unknown as { __fbOverlaySize: [number, number] }).__fbOverlaySize = [s.overlay.width, s.overlay.height]; openOverlayWindow(); }}><ExternalLink size={14} /> Open overlay window</Button>
        </div>
      </Panel>

      <AppInstallPanel />
      <Panel title="Browser compatibility">
        <ul className="grid gap-1 text-xs">
          {([
            ['Secure context (HTTPS/localhost)', compat.secureContext, 'needed for the microphone'],
            ['Microphone (getUserMedia)', compat.getUserMedia, 'use Simulation, MIDI or file analysis'],
            ['AudioWorklet', compat.audioWorklet, 'fallback: ScriptProcessor capture (more latency)'],
            ['Web MIDI', compat.webMidi, 'MIDI guitars unavailable'],
            ['BroadcastChannel (overlay)', compat.broadcastChannel, 'use the WebSocket bridge'],
            ['IndexedDB (history)', compat.indexedDb, 'sessions are not saved'],
            ['WebAssembly (hand tracking)', compat.webAssembly, 'camera tracking unavailable'],
            ['Video frame callback', compat.videoFrameCallback, 'fallback: animation frames'],
            ['Service worker (offline)', compat.serviceWorker, 'no offline mode'],
          ] as [string, boolean, string][]).map(([k, v, fb]) => (
            <li key={k} className="flex items-center justify-between gap-2" data-testid="compat-row" data-ok={v}>
              <span className="text-zinc-400">{k}{!v && <span className="block text-[10px] text-zinc-500">{fb}</span>}</span>
              <Badge tone={v ? 'green' : 'red'}>{v ? 'available' : 'missing'}</Badge>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] text-zinc-500">Privacy: all processing is local. Nothing is recorded or uploaded; practice statistics stay in this browser.</p>
      </Panel>
    </div>
  );
}

function OverlayLinkStatus() {
  const b = useStore(bridgeStatus, (x) => x);
  return (
    <div className="flex flex-wrap gap-2 text-[11px]" data-testid="overlay-link">
      <Badge tone={b.overlays ? 'green' : 'zinc'}>{b.overlays} overlay{b.overlays === 1 ? '' : 's'} connected (this browser)</Badge>
      {b.ws !== 'off' && <Badge tone={b.ws === 'open' ? 'green' : b.ws === 'connecting' ? 'amber' : 'red'}>bridge {b.ws}</Badge>}
      {b.otherTabs > 0 && <Badge tone="amber">{b.otherTabs} other app tab{b.otherTabs > 1 ? 's' : ''} broadcasting</Badge>}
    </div>
  );
}

function AppInstallPanel() {
  const p = useStore(pwaStore, (x) => x);
  return (
    <Panel title="App & offline use" testId="pwa-panel">
      <ul className="grid gap-1 text-xs">
        <li className="flex justify-between"><span className="text-zinc-400">Works offline</span><Badge tone={p.installed ? 'green' : 'zinc'}>{p.installed ? 'yes (cached on this device)' : p.supported ? 'after the first load' : 'not available'}</Badge></li>
        <li className="flex justify-between"><span className="text-zinc-400">Version</span><span className="font-mono text-zinc-300" data-testid="pwa-version">{p.version ?? '—'}</span></li>
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {p.canInstall && <Button testId="pwa-install" variant="primary" className="!py-1 text-xs" onClick={() => void promptInstall()}><Download size={13} /> Install app</Button>}
        {p.updateReady && <Button className="!py-1 text-xs" onClick={applyUpdate}>Reload to update</Button>}
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">
        Installing adds Fretboard Live to your apps and dock; it opens in its own window and runs without a connection (camera hand tracking works offline after its first use).
        {!p.canInstall && ' If no install button shows, use your browser’s menu (Install app / Add to Home Screen).'}
      </p>
    </Panel>
  );
}
