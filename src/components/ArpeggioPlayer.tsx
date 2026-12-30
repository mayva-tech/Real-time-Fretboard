import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Download, Pause, Play, Printer, Repeat, Shuffle } from 'lucide-react';
import { useLive, useSettings } from '../store/AppStore';
import { scaleFrets, type ArpeggioExercise } from '../practice/ArpeggioGenerator';
import { CHORD_BY_ID, chordPcs } from '../theory/ChordEngine';
import { getScale } from '../theory/ScaleEngine';
import { mod12 } from '../theory/NoteUtils';
import { playingAt, toAsciiTab, toMidiFile, toMusicXml, toPrintableHtml } from '../guitar/TablatureGenerator';
import { renderTab } from '../analysis/TabSynth';
import { encodeWav16 } from '../benchmarks/dataset';
import { download, printHtml } from '../utils/download';
import { DistortionToggle } from './DistortionToggle';
import { TabFretboard } from './TabFretboard';
import { Button, Slider, Toggle } from './ui';

const SR = 48000;
const EMPTY: ReadonlySet<number> = new Set();

/**
 * An arpeggio exercise to practise: playback, tappable chords, the tab with the neck under
 * it, and exports. The neck shows the scale and the chord only in the five frets around
 * the hand. Used by Practice arpeggios (from a tab), the Hexatonic page and Chord Melody.
 */
export function ArpeggioPlayer({ id, exercise, title, tempo, onTempo, onNew, newDisabled = false, controls, extra, scale, scaleText, spell, suspended = false, onPlay, onChordPart, selectionKey, empty, beatsPerBar = 4, ring = false, cursor = null, chordInfo, children }: {
  /** prefix of the test ids */
  id: string;
  exercise: ArpeggioExercise; title: string;
  tempo: number; onTempo: (bpm: number) => void;
  /** write another melody over the same chords; without it there is no such button */
  onNew?: () => void; newDisabled?: boolean;
  controls?: ReactNode; extra?: ReactNode;
  /** the scale behind the chords, null when it is not known */
  scale: { rootPc: number; scaleId: string } | null;
  scaleText: ReactNode;
  spell: (pc: number) => string;
  /** something else on the page is playing: stop */
  suspended?: boolean;
  /** called before the exercise plays, to stop the page's own playback */
  onPlay?: () => void;
  /** the part of the source tab (s) behind the chord being shown, null when none is */
  onChordPart?: (part: [number, number] | null) => void;
  /** another value clears the tapped chord */
  selectionKey?: string | number;
  /** shown when the exercise has no notes */
  empty: string;
  beatsPerBar?: number;
  /** chords are held: their notes stay lit while the melody moves on */
  ring?: boolean;
  /** the notes to play now, when the exercise waits for the player instead of playing */
  cursor?: { ids: number[]; time: number } | null;
  /** more about the chord being shown, next to its name */
  chordInfo?: (index: number) => ReactNode;
  children?: ReactNode;
}) {
  const s = useSettings((x) => x);
  const micOn = useLive((l) => l.listening && l.source !== 'simulation');
  const [loop, setLoop] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  // the chord tapped in the list; while playing, the shown chord follows the music
  const [tapped, setTapped] = useState<{ index: number; key: string | number | undefined } | null>(null);
  const selected = tapped && tapped.key === selectionKey ? tapped.index : null;
  const setSelected = (index: number | null) => setTapped(index === null ? null : { index, key: selectionKey });
  const audio = useRef<HTMLAudioElement>(null);

  const { events, bars } = exercise;
  const length = bars.length ? bars[bars.length - 1].end : 0;

  const stop = useCallback(() => audio.current?.pause(), []);
  // a changed exercise, other playback on the page or a live microphone stops the sound
  useEffect(() => stop, [events, stop]);
  useEffect(() => { if (suspended || micOn) stop(); }, [suspended, micOn, stop]);

  const url = useRef<string | null>(null);
  useEffect(() => () => { if (url.current) URL.revokeObjectURL(url.current); }, []);
  const play = async () => {
    const el = audio.current;
    if (!el || micOn || !events.length) return;
    onPlay?.();
    const pcm = renderTab(events, { sampleRate: SR, duration: length, a4: s.a4, tone: s.tabDistortion ? s.tabDistortionStyle : 'clean' });
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = URL.createObjectURL(new Blob([encodeWav16(pcm, SR) as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }));
    el.src = url.current;
    el.currentTime = selected !== null ? bars[selected]?.start ?? 0 : 0;
    await el.play().catch(() => undefined);
  };
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => { if (audio.current) setTime(audio.current.currentTime); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const glowing = useMemo(() => (cursor ? new Set(cursor.ids) : playing ? playingAt(events, time, ring) : EMPTY), [cursor, playing, events, time, ring]);
  const now = cursor ? cursor.time + 1e-3 : time;
  const at = Math.max(0, bars.findIndex((b) => now >= b.start && now < b.end));
  const picked = selected !== null && selected < bars.length ? selected : null;
  const shown = playing || cursor ? at : picked;
  const bar = bars[shown ?? 0];
  const marked = useMemo(() => {
    const b = shown === null ? undefined : bars[shown];
    return new Set(b ? events.filter((n) => n.start >= b.start - 1e-6 && n.start < b.end - 1e-6).map((n) => n.id) : []);
  }, [bars, events, shown]);
  const from = shown === null ? null : bars[shown].chord.start, to = shown === null ? null : bars[shown].chord.end;
  useEffect(() => { onChordPart?.(from === null || to === null ? null : [from, to]); }, [from, to, onChordPart]);
  useEffect(() => () => onChordPart?.(null), [onChordPart]);
  const tapChord = (i: number) => {
    if (playing) { if (audio.current) audio.current.currentTime = bars[i].start; setSelected(i); } else setSelected(picked === i ? null : i);
  };
  const keyPc = scale?.rootPc, scaleId = scale?.scaleId ?? 'major';
  const scaleOn = scale !== null;
  // the neck shows scale and chord in the five frets around the hand
  const around = useMemo<[number, number] | null>(() => (bar
    ? scaleFrets(bar.frets, new Set(keyPc === undefined ? chordPcs(bar.chord.rootPc, CHORD_BY_ID[bar.chord.typeId]) : getScale(scaleId).semitones.map((x) => mod12(keyPc + x))), { tuning: s.tuning, fretCount: s.fretCount, capo: s.capo })
    : null), [bar, keyPc, scaleId, s.tuning, s.fretCount, s.capo]);
  const patch = useMemo(() => (bar ? {
    showScale: scaleOn, showChord: true, chordRootPc: bar.chord.rootPc, chordTypeId: bar.chord.typeId, scalePattern: 'full' as const,
    ...(keyPc === undefined ? {} : { keyPc, scaleId }),
  } : undefined), [bar, scaleOn, keyPc, scaleId]);

  const ascii = () => toAsciiTab(events, s.tuning, { tempo, beatsPerMeasure: beatsPerBar });

  return (
    <>
      <audio ref={audio} loop={loop} data-testid={`${id}-audio`} onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-zinc-400">
        <Button testId={`${id}-play`} variant={playing ? 'default' : 'primary'} className="!py-1" disabled={micOn || !events.length} onClick={() => (playing ? stop() : void play())}
          title={micOn ? 'Stop listening first: the speakers would be heard by the microphone' : 'Play the exercise'}>{playing ? <><Pause size={12} /> Stop</> : <><Play size={12} /> Play</>}</Button>
        {onNew && <Button testId={`${id}-new`} className="!py-1" disabled={newDisabled} onClick={onNew} title="Another melody over the same chords"><Shuffle size={12} /> New variation</Button>}
        {controls}
        <label className="flex w-48 items-center gap-2"><span className="shrink-0">{tempo} BPM</span><Slider ariaLabel="Exercise tempo" testId={`${id}-tempo`} value={tempo} min={40} max={160} step={5} onChange={onTempo} /></label>
        <Toggle testId={`${id}-loop`} checked={loop} onChange={setLoop} label={<span className="inline-flex items-center gap-1"><Repeat size={12} /> Loop</span>} />
        <DistortionToggle testId={`${id}-distortion`} />
        {extra}
      </div>
      {events.length > 0 ? <>
        <div className="mb-2 flex flex-wrap gap-1.5" data-testid={`${id}-chords`}>
          {bars.map((b, i) => (
            <button key={i} type="button" data-frets={b.frets.join('-')} aria-pressed={i === shown} onClick={() => tapChord(i)}
              title={playing ? 'Jump to this chord' : 'Show the notes of this chord and its part of the tab'}
              className={`rounded-md px-2.5 py-1.5 text-xs ring-1 ${i === shown ? 'bg-sky-500/30 text-white ring-sky-400/60' : 'bg-ink-900 text-zinc-300 ring-white/10 hover:bg-white/5'}`}>
              <b>{b.label ?? b.chord.symbol}</b> <span className="text-zinc-400">frets {b.frets[0]}–{b.frets[1]}</span>
            </button>
          ))}
        </div>
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-400">
          <span data-testid={`${id}-scale`}>Scale: {scaleText}</span>
          <span data-testid={`${id}-chord-notes`}>Chord: <b className="text-zinc-100">{bar.chord.symbol} <span className="font-normal text-zinc-300">({chordPcs(bar.chord.rootPc, CHORD_BY_ID[bar.chord.typeId]).map(spell).join(' ')})</span></b></span>
          {chordInfo?.(shown ?? 0)}
        </div>
        <TabFretboard tab={events} tempo={tempo} beatsPerBar={beatsPerBar} playing={glowing} marked={marked} tabTestId={`${id}-tab`} neckTestId={`${id}-fretboard`} settingsPatch={patch} suggestWindow={around} scaleBackdrop scaleWindow={around} />
        <NeckKey scale={scaleOn} waiting={cursor !== null} />
        <div className="mt-3 flex flex-wrap items-center gap-1 text-xs">
          <Button className="!py-1" onClick={() => download(`${title}.txt`, ascii(), 'text/plain')}><Download size={12} />TXT</Button>
          <Button className="!py-1" onClick={() => download(`${title}.mid`, toMidiFile(events, tempo, s.tuning.length) as Uint8Array<ArrayBuffer>, 'audio/midi')}><Download size={12} />MIDI</Button>
          <Button className="!py-1" onClick={() => download(`${title}.musicxml`, toMusicXml(events, s.tuning, tempo, title, beatsPerBar), 'application/vnd.recordare.musicxml+xml')}><Download size={12} />MusicXML</Button>
          <Button className="!py-1" onClick={() => printHtml(toPrintableHtml(ascii(), title, `${bars.map((b) => b.chord.symbol).join(' – ')} · ${tempo} BPM`))}><Printer size={12} />Print</Button>
        </div>
        {children}
      </> : <p className="text-xs text-zinc-400" data-testid={`${id}-empty`}>{empty}</p>}
    </>
  );
}

/** What the colours on the neck mean here. */
function NeckKey({ scale, waiting }: { scale: boolean; waiting: boolean }) {
  const c = useSettings((s) => s.colors);
  const items: [string, string, boolean][] = [[c.live, waiting ? 'Play this now' : 'Playing now', true], [c.root, 'Chord root', true], [c.chord, 'Chord note', true], ...(scale ? [[c.scale, 'Scale note', false] as [string, string, boolean]] : [])];
  return (
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-400">
      {items.map(([col, label, fill]) => (
        <span key={label} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-full" style={fill ? { background: col } : { border: `2px solid ${col}` }} />{label}
        </span>
      ))}
    </div>
  );
}
