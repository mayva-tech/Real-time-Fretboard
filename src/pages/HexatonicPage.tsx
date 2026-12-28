import { useMemo, useState } from 'react';
import { ArpeggioPlayer } from '../components/ArpeggioPlayer';
import { Field, Panel, Segmented, Select } from '../components/ui';
import { generateHexatonic, HEX_SCALES, HEX_SPAN, hexPositions, homePosition, type HexStyle } from '../practice/Hexatonic';
import { setSettings, settingsMaxFrets, useSettings } from '../store/AppStore';
import { KEY_NAMES } from '../theory/NoteUtils';
import { getScale, scaleContext, scaleNoteNames, spell } from '../theory/ScaleEngine';

/** Hexatonic arpeggio practice: pick a key, a six-note scale and a five-fret position; tab and neck show the exercise. */
export function HexatonicPage() {
  const s = useSettings((x) => x);
  const { hexKeyPc: rootPc, tuning, fretCount, capo } = s;
  const hex = HEX_SCALES.find((h) => h.id === s.hexScaleId) ?? HEX_SCALES[0];
  const [style, setStyle] = useState<HexStyle>('melodic');
  const [span, setSpan] = useState(HEX_SPAN);
  const [seed, setSeed] = useState(0);
  const [tempo, setTempo] = useState(70);
  // null: the home position of the key
  const [wanted, setWanted] = useState<number | null>(null);

  // a string, so that unrelated settings do not write a new exercise and stop the sound
  const limits = settingsMaxFrets(s)?.join() ?? '';
  const neck = useMemo(() => ({ rootPc, scaleId: hex.id, tuning, fretCount, capo, maxFrets: limits ? limits.split(',').map(Number) : null }), [rootPc, hex.id, tuning, fretCount, capo, limits]);
  const positions = useMemo(() => hexPositions(neck), [neck]);
  const position = wanted !== null && positions.includes(wanted) ? wanted : homePosition(positions, neck);
  const exercise = useMemo(() => generateHexatonic({ ...neck, position, span, style, seed, tempo }), [neck, position, span, style, seed, tempo]);

  const scale = getScale(hex.id);
  const ctx = useMemo(() => scaleContext(rootPc, scale), [rootPc, scale]);
  const name = `${KEY_NAMES[rootPc]} ${scale.label.toLowerCase()}`;

  return (
    <Panel title="Hexatonic arpeggios" testId="hex-panel">
      <div className="mb-3 grid gap-3 lg:grid-cols-[7rem_21rem_1fr]">
        <Field label="Key">
          <Select ariaLabel="Hexatonic key" testId="hex-key" value={rootPc} onChange={(v) => { setSettings({ hexKeyPc: Number(v) }); setWanted(null); }} options={KEY_NAMES.map((n, i) => ({ value: i, label: n }))} />
        </Field>
        <Field label="Six-note scale" hint={hex.about}>
          <Select ariaLabel="Hexatonic scale" testId="hex-scale-select" value={hex.id} onChange={(v) => setSettings({ hexScaleId: String(v) })} options={HEX_SCALES.map((h) => ({ value: h.id, label: getScale(h.id).label }))} />
        </Field>
        <div className="min-w-0">
          <div className="mb-1 text-xs text-zinc-400">Position on the neck (five frets)</div>
          <div className="flex flex-wrap gap-1.5" data-testid="hex-positions" role="group" aria-label="Position on the neck">
            {positions.map((lo) => (
              <button key={lo} type="button" aria-pressed={lo === position} data-position={lo} onClick={() => setWanted(lo)}
                className={`rounded-md px-2.5 py-1.5 text-xs ring-1 ${lo === position ? 'bg-emerald-500/25 text-white ring-emerald-400/60' : 'bg-ink-900 text-zinc-300 ring-white/10 hover:bg-white/5'}`}>
                {lo === capo + 1 ? capo : lo}–{lo + HEX_SPAN - 1}
              </button>
            ))}
          </div>
        </div>
      </div>
      <ArpeggioPlayer id="hex" exercise={exercise} title={`${name} arpeggios`} tempo={tempo} onTempo={setTempo} onNew={() => setSeed((x) => x + 1)} newDisabled={style === 'run'}
        scale={{ rootPc, scaleId: hex.id }} spell={(pc) => spell(ctx, pc)} selectionKey={`${rootPc} ${hex.id} ${style}`}
        scaleText={<b className="text-zinc-100">{name} <span className="font-normal text-zinc-300">({scaleNoteNames(ctx).join(' ')})</span></b>}
        empty="No playable line was found here in this tuning. Try another position."
        controls={<>
          <Segmented size="sm" testId="hex-style" value={style} onChange={setStyle} options={[
            { value: 'melodic', label: 'Melodic', title: 'Chord tones on the beat, other notes of the scale in between' },
            { value: 'chord-tones', label: 'Chord tones only', title: 'Pure arpeggios of the chords inside the scale' },
            { value: 'run', label: 'Six-note run', title: 'The notes of the scale one after another, up and down the position' }]} />
          <Segmented size="sm" testId="hex-span" value={span} onChange={setSpan} options={[
            { value: 4, label: '4 frets', title: 'One finger per fret, no stretching; some notes of the scale may be out of reach' },
            { value: 5, label: '5 frets', title: 'One-fret stretch; in standard tuning every note of the scale is within reach' }]} />
        </>}>
        <p className="mt-2 text-[11px] text-zinc-500">
          Every note belongs to {name}, and the hand stays in one position of {span} frets.
          {style === 'run' ? ' The run goes up from the lowest key note, down to the bottom and back.' : ' Each bar is a chord made from the six notes, and the last one ends on the key note.'}
        </p>
      </ArpeggioPlayer>
    </Panel>
  );
}
