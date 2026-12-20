import { useMemo } from 'react';
import { AudioControls } from '../components/AudioControls';
import { FretboardView } from '../components/FretboardView';
import { LiveNoteDisplay } from '../components/LiveNoteDisplay';
import { ScaleSelector } from '../components/ScaleSelector';
import { KeyHarmonySuggest } from '../components/KeyHarmonySuggest';
import { TechniquePanel } from '../components/TechniquePanel';
import { NoteHistory } from '../components/NoteHistory';
import { TabView } from '../components/TabView';
import { ImprovPanel, useImprovTargets } from '../components/ImprovPanel';
import { DiagnosticsPanel, SimulationPanel } from '../components/SimulationPanel';
import { Panel, Segmented } from '../components/ui';
import { BackingTrackPanel } from '../components/BackingTrackPanel';
import { controller } from '../store/LiveController';
import { liveStore, setSettings, useLive, useSettings } from '../store/AppStore';

export function onFretboardClick(string: number, fret: number) {
  const l = liveStore.get();
  if (l.listening && l.source !== 'simulation') return; // never inject simulated notes into live detection
  void controller.pluckPosition(string, fret);
}

function DetectionModeSelector() {
  const mode = useSettings((s) => s.detectionMode);
  return (
    <Panel title="Detection mode" testId="detection-mode">
      <Segmented
        value={mode}
        onChange={(v) => setSettings({ detectionMode: v, ...(v === 'midi' ? { positionMode: 'midi' as const } : {}) })}
        options={[
          { value: 'mono', label: 'Single note · fast', title: 'Monophonic MPM/YIN — lowest latency, most reliable' },
          { value: 'poly', label: 'Polyphonic · chords', title: 'Experimental multi-pitch — ~170 ms extra latency' },
          { value: 'auto', label: 'Auto · hybrid', title: 'Experimental: fast single-note detection, switches to polyphonic when you play chords' },
          { value: 'midi', label: 'MIDI · per-string', title: 'Exact string/fret from a MIDI guitar' },
        ]}
      />
      <p className="mt-2 text-[11px] leading-snug text-zinc-500">
        {mode === 'mono' && 'Monophonic detection: one note at a time with the lowest latency. It cannot recognise chords.'}
        {mode === 'auto' && 'EXPERIMENTAL hybrid: single notes come from the fast detector (shown immediately, marked provisional until the polyphonic detector agrees); when two or more notes ring, the polyphonic detector takes over.'}
        {mode === 'poly' && 'EXPERIMENTAL multi-pitch detection (harmonic summation). Uses a ~170 ms window, so it reacts more slowly and can miss or add notes in dense chords.'}
        {mode === 'midi' && 'Connect a MIDI guitar / pickup (e.g. per-string mode). Map channels to strings in Settings → MIDI.'}
      </p>
    </Panel>
  );
}

export function LivePage() {
  const orientation = useSettings((s) => s.orientation);
  const pcHistogram = useLive((l) => l.pcHistogram);
  const { targets, chord, window: suggestWindow } = useImprovTargets();
  const patch = useMemo(() => (chord ? { chordRootPc: chord.rootPc, chordTypeId: chord.typeId, showChord: true } : undefined), [chord]);
  const vertical = orientation === 'vertical';

  const fretboard = <FretboardView onPositionClick={onFretboardClick} targets={targets} settingsPatch={patch} suggestWindow={suggestWindow} />;

  return (
    <div className={`grid gap-4 ${vertical ? 'lg:grid-cols-[320px_1fr_minmax(320px,400px)]' : 'lg:grid-cols-[320px_1fr]'}`}>
      <aside className="grid content-start gap-4">
        <AudioControls />
        <DetectionModeSelector />
        <Panel title="Key & scale"><ScaleSelector compact /></Panel>
        <KeyHarmonySuggest histogram={pcHistogram} sourceLabel="detected notes" testId="live-key-suggest" />
        <BackingTrackPanel />
        <SimulationPanel />
      </aside>
      {vertical ? (
        <>
          <div className="grid content-start gap-4">
            <LiveNoteDisplay />
            <ImprovPanel />
            <TechniquePanel />
            <NoteHistory />
            <TabView />
            <DiagnosticsPanel />
          </div>
          <div className="lg:sticky lg:top-4 lg:self-start">{fretboard}</div>
        </>
      ) : (
        <div className="grid min-w-0 content-start gap-4">
          {fretboard}
          <div className="grid gap-4 xl:grid-cols-2">
            <LiveNoteDisplay />
            <div className="grid content-start gap-4">
              <ImprovPanel />
              <TechniquePanel />
            </div>
          </div>
          <NoteHistory />
          <TabView />
          <DiagnosticsPanel />
        </div>
      )}
    </div>
  );
}
