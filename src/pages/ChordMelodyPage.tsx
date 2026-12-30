import { useMemo, useState } from 'react';
import { Mic, SkipForward, Square } from 'lucide-react';
import { ArpeggioPlayer } from '../components/ArpeggioPlayer';
import { GripDiagram } from '../components/GripDiagram';
import { Badge, Button, Field, Panel, Segmented, Select } from '../components/ui';
import { useChordMelodyTrainer, type ChordMelodyRun } from '../hooks/useChordMelodyTrainer';
import { arrange, partCount, toExercise, type ChordMelodyExercise, type ChordMelodyLevel } from '../practice/ChordMelody';
import { TUNES } from '../practice/Tunes';
import { setSettings, settingsMaxFrets, useLive, useSettings } from '../store/AppStore';
import { KEY_NAMES } from '../theory/NoteUtils';
import { getScale, scaleContext, scaleNoteNames, spell } from '../theory/ScaleEngine';
import { midiToNoteName } from '../utils/FrequencyUtils';

const ABOUT: Record<ChordMelodyLevel, string> = {
  melody: 'Step 1: the tune alone, already with the fingering the chords will need. Sing along until it sits in the hand.',
  bass: 'Step 2: the lowest note of each chord joins the melody. Thumb and finger, or pick and finger, together.',
  full: 'Step 3: the whole chord with the melody on top. Let it ring, and bring out the highest note.',
};

/** Chord melody practice: a tune on top of its chords, learned in three steps, played by the app or waited for by ear. */
export function ChordMelodyPage() {
  const s = useSettings((x) => x);
  const { tuning, fretCount, capo, cmLevel: level, cmArea: area } = s;
  const tune = TUNES.find((t) => t.id === s.cmTuneId) ?? TUNES[0];
  // null: the tune's own key and tempo
  const [key, setKey] = useState<number | null>(null);
  const [bpm, setBpm] = useState<number | null>(null);
  const [part, setPart] = useState<number | null>(0);
  const keyPc = key ?? tune.keyPc, tempo = bpm ?? tune.tempo;

  // a string, so that unrelated settings do not write a new exercise and stop the sound
  const limits = settingsMaxFrets(s)?.join() ?? '';
  const arrangement = useMemo(() => arrange(tune, { keyPc, area, tuning, fretCount, capo, maxFrets: limits ? limits.split(',').map(Number) : null }), [tune, keyPc, area, tuning, fretCount, capo, limits]);
  const parts = arrangement ? partCount(arrangement) : 0;
  const exercise = useMemo<ChordMelodyExercise>(() => (arrangement
    ? toExercise(arrangement, { level, part, tempo })
    : { events: [], bars: [], grips: [], steps: [], tempo }), [arrangement, level, part, tempo]);

  const ctx = useMemo(() => scaleContext(keyPc, getScale(tune.mode === 'minor' ? 'natural-minor' : 'major')), [keyPc, tune]);
  const run = useChordMelodyTrainer(exercise.steps, tune.title, ctx);
  const step = run.running ? exercise.steps[run.state.index] : undefined;
  const cursor = useMemo(() => (step ? { ids: step.ids, time: step.time } : null), [step]);
  const choose = (id: string) => { setSettings({ cmTuneId: id }); setKey(null); setBpm(null); setPart(0); };

  return (
    <Panel title="Chord melody" testId="cm-panel">
      <div className="mb-3 grid gap-3 sm:grid-cols-[1fr_7rem] lg:grid-cols-[20rem_7rem_1fr]">
        <Field label="Tune"><Select ariaLabel="Tune" testId="cm-tune" value={tune.id} onChange={choose} options={TUNES.map((t) => ({ value: t.id, label: t.title }))} /></Field>
        <Field label="Key"><Select ariaLabel="Key of the tune" testId="cm-key" value={keyPc} onChange={(v) => setKey(Number(v))} options={KEY_NAMES.map((n, i) => ({ value: i, label: tune.mode === 'minor' ? `${n} minor` : n }))} /></Field>
        <p className="self-end text-xs text-zinc-400 sm:col-span-2 lg:col-span-1">{tune.about}. <span className="text-zinc-500">{tune.source}.</span></p>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented testId="cm-level" value={level} onChange={(v) => setSettings({ cmLevel: v })} options={[
          { value: 'melody', label: '1 · Melody' }, { value: 'bass', label: '2 · Melody + bass' }, { value: 'full', label: '3 · Chord melody' }]} />
        <Segmented testId="cm-area" size="sm" value={area} onChange={(v) => setSettings({ cmArea: v })} options={[
          { value: 'low', label: 'Low frets', title: 'Near the nut, with open strings' }, { value: 'middle', label: 'Middle of the neck', title: 'Around the 5th to the 12th fret' }]} />
        <Segmented testId="cm-part" size="sm" value={part ?? -1} onChange={(v) => setPart(v < 0 ? null : v)} options={[
          ...Array.from({ length: parts }, (_, i) => ({ value: i, label: `Part ${i + 1}`, title: 'Four bars, to repeat on their own' })), { value: -1, label: 'Whole tune' }]} />
      </div>
      <p className="mb-3 text-xs text-zinc-300" data-testid="cm-about">{ABOUT[level]}</p>
      {exercise.steps.length > 0 && <Trainer run={run} exercise={exercise} level={level} flats={ctx.flats} />}
      <ArpeggioPlayer id="cm" exercise={exercise} title={`${tune.title} chord melody`} tempo={tempo} onTempo={setBpm} beatsPerBar={tune.beatsPerBar} ring
        cursor={cursor} suspended={run.running} onPlay={() => run.running && run.end()}
        scale={{ rootPc: keyPc, scaleId: ctx.scale.id }} spell={(pc) => spell(ctx, pc)} selectionKey={`${tune.id} ${keyPc} ${area} ${part}`}
        scaleText={<b className="text-zinc-100">{KEY_NAMES[keyPc]} {ctx.scale.label.toLowerCase()} <span className="font-normal text-zinc-300">({scaleNoteNames(ctx).join(' ')})</span></b>}
        empty="This tune does not fit on the neck in this tuning. Try another key."
        chordInfo={(i) => (exercise.bars[i] ? <GripDiagram testId="cm-grip" grip={exercise.grips[i]} frets={exercise.bars[i].frets} /> : null)}>
        <p className="mt-2 text-[11px] text-zinc-500">
          Every chord fits one hand within four frets, open strings aside, and the melody is always its highest note (yellow in the chord box). The fingering stays the same in all three steps.
        </p>
      </ArpeggioPlayer>
    </Panel>
  );
}

/** Listen-and-wait practice: the tune moves on when the melody note is heard. Fixed height, so that nothing jumps while playing. */
function Trainer({ run, exercise, level, flats }: { run: ChordMelodyRun; exercise: ChordMelodyExercise; level: ChordMelodyLevel; flats: boolean }) {
  const mode = useSettings((x) => x.detectionMode);
  const error = useLive((l) => l.error);
  const { state, last } = run;
  const { steps } = exercise;
  const step = run.running ? steps[state.index] : undefined;
  const name = (m: number) => midiToNoteName(m, flats);
  const summary = `${state.melodyHeard} of ${steps.length} melody notes heard${state.chordTotal ? `, ${state.chordHeard} of ${state.chordTotal} notes under them` : ''}${state.other ? `, ${state.other} other note${state.other === 1 ? '' : 's'}` : ''}`;
  return (
    <div className="mb-3 min-h-28 rounded-lg bg-ink-900/70 p-3 ring-1 ring-white/5 sm:min-h-20" data-testid="cm-trainer">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-zinc-400">
        {run.running
          ? <><Button testId="cm-stop" variant="danger" className="!py-1" onClick={run.end}><Square size={12} /> Stop</Button>
            <Button testId="cm-skip" className="!py-1" onClick={run.skip}><SkipForward size={12} /> Skip note</Button></>
          : <Button testId="cm-listen" variant="primary" className="!py-1" onClick={() => void run.begin()} title="The tune waits until it hears your melody note"><Mic size={12} /> Play it yourself</Button>}
        {step ? <>
          <span data-testid="cm-progress" data-step={state.index}>Note {state.index + 1} of {steps.length}</span>
          <span className="flex items-center gap-1.5" data-testid="cm-now">
            {step.midis.map((m, i) => <Badge key={m} tone={state.heard.includes(m) ? 'green' : i === step.midis.length - 1 ? 'amber' : 'zinc'}>{name(m)}</Badge>)}
          </span>
          <span className="w-44" data-testid="cm-last">{last ? <>Heard <b className={last.ok ? 'text-emerald-300' : 'text-zinc-200'}>{name(last.midi)}</b>{last.ok ? '' : ', not in this step'}</> : 'Listening…'}</span>
        </> : state.index > 0
          ? <span data-testid="cm-summary">{state.index >= steps.length ? <b className="text-emerald-300">Finished: </b> : 'Stopped: '}{summary}.{run.saved ? ' Saved in Progress & Analytics.' : ''}</span>
          : <span>The app listens to your guitar and waits for each melody note (yellow) before it moves on.</span>}
      </div>
      {error && !run.running && <p className="mt-2 text-[11px] text-amber-300">{error}</p>}
      {level !== 'melody' && mode === 'mono' && (
        <p className="mt-2 text-[11px] text-zinc-500">
          Single-note detection hears one note at a time: roll each chord slowly from the bass up to the melody.{' '}
          <button type="button" className="text-sky-300 hover:underline" data-testid="cm-auto" onClick={() => setSettings({ detectionMode: 'auto' })}>Switch to Auto (experimental)</button> to strum.
        </p>
      )}
    </div>
  );
}
