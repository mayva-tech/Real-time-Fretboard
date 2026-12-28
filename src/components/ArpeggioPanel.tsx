import { useMemo, useState } from 'react';
import { useSettings, settingsMaxFrets } from '../store/AppStore';
import { chordsFromTab, generateArpeggios, tabKey, type ArpeggioStyle } from '../practice/ArpeggioGenerator';
import { getScale } from '../theory/ScaleEngine';
import { pcName, prefersFlats } from '../theory/NoteUtils';
import type { TabEvent } from '../guitar/TablatureGenerator';
import { ArpeggioPlayer } from './ArpeggioPlayer';
import { Badge, Panel, Segmented, Select } from './ui';

/** chords per exercise; a longer tab is practised in parts */
const PART = 8;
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
  const [style, setStyle] = useState<ArpeggioStyle>('melodic');
  const [span, setSpan] = useState(4);
  const [seed, setSeed] = useState(0);
  const [tempo, setTempo] = useState(70);
  const [partSel, setPart] = useState(0);

  const chords = useMemo(() => chordsFromTab(tab, { tempo: tabTempo, capo: s.capo }), [tab, tabTempo, s.capo]);
  const key = useMemo(() => tabKey(tab), [tab]);
  const parts = Math.ceil(chords.length / PART);
  const part = Math.min(partSel, Math.max(0, parts - 1));
  const exercise = useMemo(() => generateArpeggios(chords.slice(part * PART, (part + 1) * PART), {
    tuning: s.tuning, fretCount: s.fretCount, capo: s.capo, maxFrets: settingsMaxFrets(s), span, style, seed, tempo, key,
  }), [chords, part, s, span, style, seed, tempo, key]);
  const scaleId = key?.mode === 'minor' ? 'natural-minor' : 'major';
  const flats = !!key && prefersFlats(key.rootPc, key.mode === 'minor');
  const spell = (pc: number) => pcName(pc, flats);

  return (
    <Panel title="Practice arpeggios" testId="arpeggio-panel" right={<Badge tone="amber">chords estimated from the tab</Badge>}>
      <ArpeggioPlayer id="arpeggio" exercise={exercise} title={`${name} arpeggios`} tempo={tempo} onTempo={setTempo} onNew={() => setSeed((x) => x + 1)}
        suspended={suspended} onPlay={onPlay} onChordPart={onChordPart} selectionKey={part} spell={spell}
        scale={key ? { rootPc: key.rootPc, scaleId } : null}
        scaleText={key
          ? <b className="text-zinc-100">{key.name} <span className="font-normal text-zinc-300">({getScale(scaleId).semitones.map((x) => spell(key.rootPc + x)).join(' ')})</span></b>
          : 'not clear from this tab'}
        empty="No playable line was found for these chords in this tuning. Try 5 frets."
        controls={<>
          <Segmented size="sm" testId="arpeggio-style" value={style} onChange={setStyle} options={[
          { value: 'melodic', label: 'Melodic', title: 'Chord tones on the beat, scale notes in between' },
          { value: 'chord-tones', label: 'Chord tones only', title: 'Pure arpeggios' }]} />
          <Segmented size="sm" testId="arpeggio-span" value={span} onChange={setSpan} options={[
          { value: 4, label: '4 frets', title: 'One finger per fret, no stretching' },
          { value: 5, label: '5 frets', title: 'One-fret stretch' }]} />
        </>}
        extra={parts > 1 && <Select ariaLabel="Part of the tab" testId="arpeggio-part" className="!w-36 !py-0.5 !text-xs" value={part} onChange={(v) => setPart(Number(v))}
          options={Array.from({ length: parts }, (_, i) => ({ value: i, label: `Part ${i + 1} (${mmss(chords[i * PART].start)}–${mmss(chords[Math.min(chords.length, (i + 1) * PART) - 1].end)})` }))} />}>
        <p className="mt-2 text-[11px] text-zinc-500">
          One bar per chord, near where the tab is played. Each chord stays inside {span} frets, the hand moves at most 2 frets between chords, and every note is on the same or the next string.
          {key ? ` Passing notes come from ${key.name}, the key that fits the tab best.` : ' The tab has too few different notes to tell its key, so only chord tones are used.'}
        </p>
      </ArpeggioPlayer>
    </Panel>
  );
}
