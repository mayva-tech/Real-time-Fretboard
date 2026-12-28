import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, Printer, Repeat, Shuffle } from 'lucide-react';
import { useLive, useSettings, settingsMaxFrets } from '../store/AppStore';
import { chordsFromTab, generateArpeggios, scaleFrets, tabKey, type ArpeggioStyle } from '../practice/ArpeggioGenerator';
import { CHORD_BY_ID, chordPcs } from '../theory/ChordEngine';
import { getScale } from '../theory/ScaleEngine';
import { mod12, pcName, prefersFlats } from '../theory/NoteUtils';
import { playingAt, toAsciiTab, toMidiFile, toMusicXml, toPrintableHtml, type TabEvent } from '../guitar/TablatureGenerator';
import { renderTab } from '../analysis/TabSynth';
import { encodeWav16 } from '../benchmarks/dataset';
import { download, printHtml } from '../utils/download';
import { DistortionToggle } from './DistortionToggle';
import { TabFretboard } from './TabFretboard';
import { Badge, Button, Panel, Segmented, Select, Slider, Toggle } from './ui';

const SR = 48000;
/** chords per exercise; a longer tab is practised in parts */
const PART = 8;
const EMPTY: ReadonlySet<number> = new Set();
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/**
 * Practice arpeggios written from a tab (see practice/ArpeggioGenerator): one bar per
 * chord of the tab, inside a small fret box, with playback, tab and fretboard.
 */
export function ArpeggioPanel({ tab, tabTempo, name, suspended, onPlay, onChordPart }: {
  tab: TabEvent[]; tabTempo: number; name: string;
  /** something else on the page is playing: stop */
  suspended: boolean;
  /** called before the exercise plays, to stop the page's own playback */
  onPlay: () => void;
  /** the part of the tab (s) behind the chord being shown, null when none is */
  onChordPart: (part: [number, number] | null) => void;
}) {
  const s = useSettings((x) => x);
  const micOn = useLive((l) => l.listening && l.source !== 'simulation');
  const [style, setStyle] = useState<ArpeggioStyle>('melodic');
  const [span, setSpan] = useState(4);
  const [seed, setSeed] = useState(0);
  const [tempo, setTempo] = useState(70);
  const [partSel, setPart] = useState(0);
  const [loop, setLoop] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  // the chord tapped in the list; while playing, the shown chord follows the music
  const [selected, setSelected] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement>(null);

  const chords = useMemo(() => chordsFromTab(tab, { tempo: tabTempo, capo: s.capo }), [tab, tabTempo, s.capo]);
  const key = useMemo(() => tabKey(tab), [tab]);
  const parts = Math.ceil(chords.length / PART);
  const part = Math.min(partSel, Math.max(0, parts - 1));
  const exercise = useMemo(() => generateArpeggios(chords.slice(part * PART, (part + 1) * PART), {
    tuning: s.tuning, fretCount: s.fretCount, capo: s.capo, maxFrets: settingsMaxFrets(s), span, style, seed, tempo, key,
  }), [chords, part, s, span, style, seed, tempo, key]);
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
    onPlay();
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

  const glowing = useMemo(() => (playing ? playingAt(events, time) : EMPTY), [playing, events, time]);
  const at = Math.max(0, bars.findIndex((b) => time >= b.start && time < b.end));
  const picked = selected !== null && selected < bars.length ? selected : null;
  const shown = playing ? at : picked;
  const bar = bars[shown ?? 0];
  const marked = useMemo(() => {
    const b = shown === null ? undefined : bars[shown];
    return new Set(b ? events.filter((n) => n.start >= b.start - 1e-6 && n.start < b.end - 1e-6).map((n) => n.id) : []);
  }, [bars, events, shown]);
  const from = shown === null ? null : bars[shown].chord.start, to = shown === null ? null : bars[shown].chord.end;
  useEffect(() => { onChordPart(from === null || to === null ? null : [from, to]); }, [from, to, onChordPart]);
  useEffect(() => () => onChordPart(null), [onChordPart]);
  const tapChord = (i: number) => {
    if (playing) { if (audio.current) audio.current.currentTime = bars[i].start; setSelected(i); } else setSelected(picked === i ? null : i);
  };
  // the scale behind the chord: the key the passing notes come from
  const scaleId = key?.mode === 'minor' ? 'natural-minor' : 'major';
  const scaleOn = !!key;
  const keyPc = key?.rootPc;
  // the neck shows scale and chord in the five frets around the hand
  const around = useMemo<[number, number] | null>(() => (bar
    ? scaleFrets(bar.frets, new Set(keyPc === undefined ? chordPcs(bar.chord.rootPc, CHORD_BY_ID[bar.chord.typeId]) : getScale(scaleId).semitones.map((x) => mod12(keyPc + x))), { tuning: s.tuning, fretCount: s.fretCount, capo: s.capo })
    : null), [bar, keyPc, scaleId, s.tuning, s.fretCount, s.capo]);
  const patch = useMemo(() => (bar ? {
    showScale: scaleOn, showChord: true, chordRootPc: bar.chord.rootPc, chordTypeId: bar.chord.typeId, scalePattern: 'full' as const,
    ...(keyPc === undefined ? {} : { keyPc, scaleId }),
  } : undefined), [bar, scaleOn, keyPc, scaleId]);

  const flats = !!key && prefersFlats(key.rootPc, key.mode === 'minor');
  const title = `${name} arpeggios`;
  const ascii = () => toAsciiTab(events, s.tuning, { tempo });

  return (
    <Panel title="Practice arpeggios" testId="arpeggio-panel" right={<Badge tone="amber">chords estimated from the tab</Badge>}>
      <audio ref={audio} loop={loop} data-testid="arpeggio-audio" onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-zinc-400">
        <Button testId="arpeggio-play" variant={playing ? 'default' : 'primary'} className="!py-1" disabled={micOn || !events.length} onClick={() => (playing ? stop() : void play())}
          title={micOn ? 'Stop listening first: the speakers would be heard by the microphone' : 'Play the exercise'}>{playing ? <><Pause size={12} /> Stop</> : <><Play size={12} /> Play</>}</Button>
        <Button testId="arpeggio-new" className="!py-1" onClick={() => setSeed((x) => x + 1)} title="Another melody over the same chords"><Shuffle size={12} /> New variation</Button>
        <Segmented size="sm" testId="arpeggio-style" value={style} onChange={setStyle} options={[
          { value: 'melodic', label: 'Melodic', title: 'Chord tones on the beat, scale notes in between' },
          { value: 'chord-tones', label: 'Chord tones only', title: 'Pure arpeggios' }]} />
        <Segmented size="sm" testId="arpeggio-span" value={span} onChange={setSpan} options={[
          { value: 4, label: '4 frets', title: 'One finger per fret, no stretching' },
          { value: 5, label: '5 frets', title: 'One-fret stretch' }]} />
        <label className="flex w-44 items-center gap-2">{tempo} BPM<Slider ariaLabel="Arpeggio tempo" testId="arpeggio-tempo" value={tempo} min={40} max={160} step={5} onChange={setTempo} /></label>
        <Toggle testId="arpeggio-loop" checked={loop} onChange={setLoop} label={<span className="inline-flex items-center gap-1"><Repeat size={12} /> Loop</span>} />
        <DistortionToggle testId="arpeggio-distortion" />
        {parts > 1 && <Select ariaLabel="Part of the tab" testId="arpeggio-part" className="!w-36 !py-0.5 !text-xs" value={part} onChange={(v) => { setPart(Number(v)); setSelected(null); }}
          options={Array.from({ length: parts }, (_, i) => ({ value: i, label: `Part ${i + 1} (${mmss(chords[i * PART].start)}–${mmss(chords[Math.min(chords.length, (i + 1) * PART) - 1].end)})` }))} />}
      </div>
      {events.length > 0 ? <>
        <div className="mb-2 flex flex-wrap gap-1.5" data-testid="arpeggio-chords">
          {bars.map((b, i) => (
            <button key={i} type="button" data-frets={b.frets.join('-')} aria-pressed={i === shown} onClick={() => tapChord(i)}
              title={playing ? 'Jump to this chord' : 'Show the notes of this chord and its part of the tab'}
              className={`rounded-md px-2.5 py-1.5 text-xs ring-1 ${i === shown ? 'bg-sky-500/30 text-white ring-sky-400/60' : 'bg-ink-900 text-zinc-300 ring-white/10 hover:bg-white/5'}`}>
              <b>{b.chord.symbol}</b> <span className="text-zinc-400">frets {b.frets[0]}–{b.frets[1]}</span>
            </button>
          ))}
        </div>
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-400">
          <span data-testid="arpeggio-scale">Scale: {key
            ? <b className="text-zinc-100">{key.name} <span className="font-normal text-zinc-300">({[...getScale(scaleId).semitones].map((x) => pcName(key.rootPc + x, flats)).join(' ')})</span></b>
            : 'not clear from this tab'}</span>
          <span data-testid="arpeggio-chord-notes">Chord: <b className="text-zinc-100">{bar.chord.symbol} <span className="font-normal text-zinc-300">({chordPcs(bar.chord.rootPc, CHORD_BY_ID[bar.chord.typeId]).map((pc) => pcName(pc, flats)).join(' ')})</span></b></span>
        </div>
        <TabFretboard tab={events} tempo={tempo} playing={glowing} marked={marked} tabTestId="arpeggio-tab" neckTestId="arpeggio-fretboard" settingsPatch={patch} suggestWindow={around} scaleBackdrop scaleWindow={around} />
        <NeckKey scale={scaleOn} />
        <div className="mt-3 flex flex-wrap items-center gap-1 text-xs">
          <Button className="!py-1" onClick={() => download(`${title}.txt`, ascii(), 'text/plain')}><Download size={12} />TXT</Button>
          <Button className="!py-1" onClick={() => download(`${title}.mid`, toMidiFile(events, tempo, s.tuning.length) as Uint8Array<ArrayBuffer>, 'audio/midi')}><Download size={12} />MIDI</Button>
          <Button className="!py-1" onClick={() => download(`${title}.musicxml`, toMusicXml(events, s.tuning, tempo, title), 'application/vnd.recordare.musicxml+xml')}><Download size={12} />MusicXML</Button>
          <Button className="!py-1" onClick={() => printHtml(toPrintableHtml(ascii(), title, `${bars.map((b) => b.chord.symbol).join(' – ')} · ${tempo} BPM`))}><Printer size={12} />Print</Button>
        </div>
        <p className="mt-2 text-[11px] text-zinc-500">
          One bar per chord, near where the tab is played. Each chord stays inside {span} frets, the hand moves at most 2 frets between chords, and every note is on the same or the next string.
          {key ? ` Passing notes come from ${key.name}, the key that fits the tab best.` : ' The tab has too few different notes to tell its key, so only chord tones are used.'}
        </p>
      </> : <p className="text-xs text-zinc-400" data-testid="arpeggio-empty">No playable line was found for these chords in this tuning. Try 5 frets.</p>}
    </Panel>
  );
}

/** What the colours on the neck mean here. */
function NeckKey({ scale }: { scale: boolean }) {
  const c = useSettings((s) => s.colors);
  const items: [string, string, boolean][] = [[c.live, 'Playing now', true], [c.root, 'Chord root', true], [c.chord, 'Chord note', true], ...(scale ? [[c.scale, 'Scale note', false] as [string, string, boolean]] : [])];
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
