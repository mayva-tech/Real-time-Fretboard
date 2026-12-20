import { useMemo, useState } from 'react';
import { Badge, Button, Panel, Segmented } from './ui';
import { setSettings, useSettings } from '../store/AppStore';
import { estimateKey } from '../theory/KeyDetector';
import { diatonicChords, MAJOR_PROGRESSIONS, MINOR_PROGRESSIONS } from '../theory/CircleOfFifths';
import { KEY_NAMES } from '../theory/NoteUtils';

/**
 * Suggested key (estimate) and diatonic chords to play. Shared by Live, Analysis and Circle.
 * Never auto-applies the key — "Use" commits it to settings; chord clicks only preview tones.
 */
export function KeyHarmonySuggest({
  histogram,
  sourceLabel = 'detected notes',
  testId = 'key-harmony-suggest',
  showProgressions = true,
}: {
  histogram: number[];
  sourceLabel?: string;
  testId?: string;
  showProgressions?: boolean;
}) {
  const keyPc = useSettings((s) => s.keyPc);
  const chordRootPc = useSettings((s) => s.chordRootPc);
  const chordTypeId = useSettings((s) => s.chordTypeId);
  const showChord = useSettings((s) => s.showChord);
  const [sevenths, setSevenths] = useState(false);

  const total = useMemo(() => histogram.reduce((a, b) => a + b, 0), [histogram]);
  const est = useMemo(() => estimateKey(histogram), [histogram]);
  const top = est[0] ?? null;
  const chords = useMemo(
    () => (top ? diatonicChords(top.rootPc, top.mode, sevenths) : []),
    [top, sevenths],
  );
  const progs = top ? (top.mode === 'major' ? MAJOR_PROGRESSIONS : MINOR_PROGRESSIONS).slice(0, 3) : [];

  const applyKey = (rootPc: number, mode: 'major' | 'minor') =>
    setSettings({
      keyPc: rootPc,
      scaleId: mode === 'major' ? 'major' : 'natural-minor',
      scalePattern: 'full',
      showScale: true,
      showChord: false,
    });

  return (
    <Panel
      title="Suggested key & chords"
      testId={testId}
      right={<Badge tone="amber">estimate</Badge>}
    >
      {est.length ? (
        <div className="grid gap-3 text-xs">
          <div className="grid gap-1.5">
            {est.map((k, i) => (
              <div key={k.name} className="flex items-center gap-2">
                <span className={`w-24 ${i === 0 ? 'font-bold text-zinc-100' : 'text-zinc-400'}`}>{k.name}</span>
                <div className="h-1.5 flex-1 rounded bg-ink-950">
                  <div className="h-full rounded bg-emerald-400" style={{ width: `${Math.max(4, k.correlation * 100)}%` }} />
                </div>
                <span className="w-10 text-right font-mono text-zinc-400">{k.correlation.toFixed(2)}</span>
                {i === 0 && (
                  <Button
                    testId={`${testId}-use`}
                    className="!px-2 !py-0.5 text-[11px]"
                    onClick={() => applyKey(k.rootPc, k.mode)}
                    title="Set this as the active key and show its scale on the neck"
                  >
                    {keyPc === k.rootPc ? 'Active' : 'Use'}
                  </Button>
                )}
              </div>
            ))}
            <p className="text-[11px] text-zinc-500">
              Based on {Math.round(total)} {sourceLabel} (Krumhansl–Schmuckler). Relative major/minor keys share notes, so the top two are often close. Nothing is applied until you press Use.
            </p>
          </div>

          {top && (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-zinc-300">
                  Chords to play · {KEY_NAMES[top.rootPc]} {top.mode}
                </span>
                <Segmented
                  size="sm"
                  value={sevenths ? 7 : 3}
                  onChange={(v) => setSevenths(v === 7)}
                  options={[
                    { value: 3, label: 'Triads' },
                    { value: 7, label: '7ths' },
                  ]}
                />
              </div>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7" data-testid={`${testId}-chords`}>
                {chords.map((c) => {
                  const active = showChord && chordRootPc === c.rootPc && chordTypeId === c.type.id;
                  return (
                    <button
                      key={c.roman}
                      type="button"
                      data-testid={`${testId}-chord-${c.roman}`}
                      onClick={() =>
                        setSettings({
                          chordRootPc: c.rootPc,
                          chordTypeId: c.type.id,
                          showChord: true,
                        })
                      }
                      className={`rounded-lg px-1 py-2 text-center ring-1 transition hover:bg-white/5 ${
                        active ? 'bg-blue-500/25 ring-blue-400/50' : 'bg-ink-900 ring-white/10'
                      }`}
                      title={`Show ${c.symbol} tones on the fretboard`}
                    >
                      <div className="text-[10px] text-zinc-500">{c.roman}</div>
                      <div className="text-sm font-bold text-zinc-100">{c.symbol}</div>
                      <div
                        className={`text-[9px] ${
                          c.function === 'tonic'
                            ? 'text-emerald-400'
                            : c.function === 'dominant'
                              ? 'text-rose-400'
                              : 'text-sky-400'
                        }`}
                      >
                        {c.function}
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] text-zinc-500">
                Click a chord to highlight its tones (blue, root red) on the neck. These are the diatonic chords of the suggested key — not chords detected from your audio.
              </p>
            </div>
          )}

          {showProgressions && top && progs.length > 0 && (
            <div>
              <div className="mb-1 text-[11px] font-semibold text-zinc-300">Try these progressions</div>
              <div className="grid gap-1">
                {progs.map((p) => (
                  <div
                    key={p.name}
                    className="flex items-center gap-2 rounded-lg bg-ink-900 px-2 py-1.5 ring-1 ring-white/5"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-mono text-[11px] text-zinc-400">{p.name}</span>
                      <span className="ml-2 text-[11px] font-semibold text-zinc-100">
                        {p.degrees.map((d) => chords[d]?.symbol).join(' → ')}
                      </span>
                      <span className="ml-2 text-[10px] text-zinc-500">{p.style}</span>
                    </div>
                    <Button
                      className="!px-2 !py-0.5 text-[11px]"
                      onClick={() =>
                        setSettings({
                          keyPc: top.rootPc,
                          scaleId: top.mode === 'major' ? 'major' : 'natural-minor',
                          scalePattern: 'full',
                          showScale: true,
                          progression: p.degrees.map((d) => ({
                            rootPc: chords[d].rootPc,
                            typeId: chords[d].type.id,
                          })),
                          improvEnabled: true,
                        })
                      }
                    >
                      Jam
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="text-xs text-zinc-500" data-testid={`${testId}-empty`}>
          Play or analyse at least a few different notes — a key can’t be identified from a single pitch class. (
          {Math.round(total)} {sourceLabel} so far)
        </p>
      )}
    </Panel>
  );
}
