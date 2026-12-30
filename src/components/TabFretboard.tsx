import { useMemo } from 'react';
import type { ModelSettings } from '../guitar/FretboardModel';
import type { TabEvent } from '../guitar/TablatureGenerator';
import { useSettings, type ActiveNote } from '../store/AppStore';
import { AsciiTab } from './AsciiTab';
import { FretboardView } from './FretboardView';

const CLEAN: Partial<ModelSettings> = { showScale: false, showChord: false };

/**
 * A tab with the neck right under it: the notes in `playing` (by id) glow in the tab
 * and light up on the neck at the same string and fret. The neck lies horizontally,
 * low string at the bottom like the tab, and shows only the tab's notes unless
 * `settingsPatch` adds chord tones.
 */
export function TabFretboard({ tab, tempo, beatsPerBar, playing, marked, tabTestId, neckTestId, tabClassName = '', settingsPatch = CLEAN, suggestWindow = null, scaleBackdrop, scaleWindow }: {
  tab: TabEvent[]; tempo: number; beatsPerBar?: number; playing: ReadonlySet<number>;
  /** notes whose part of the tab is shaded */
  marked?: ReadonlySet<number>;
  tabTestId: string; neckTestId: string; tabClassName?: string;
  settingsPatch?: Partial<ModelSettings>; suggestWindow?: [number, number] | null; scaleBackdrop?: boolean; scaleWindow?: [number, number] | null;
}) {
  const tuning = useSettings((s) => s.tuning);
  const ids = [...playing].join(',');
  const active = useMemo<ActiveNote[]>(() => {
    const on = new Set(ids.split(',').filter(Boolean).map(Number));
    if (!on.size) return [];
    return tab.filter((n) => on.has(n.id)).map((n) => ({
      id: n.id, midi: n.midi, freq: 0, cents: 0, confidence: 1, start: 0, source: 'live' as const, velocity: n.velocity,
      estimate: { string: n.string, fret: n.fret, probability: 1, alternatives: [] },
    }));
  }, [tab, ids]);
  return (
    <div className="grid min-w-0 gap-3">
      <AsciiTab tab={tab} tuning={tuning} tempo={tempo} beatsPerBar={beatsPerBar} playing={playing} marked={marked} testId={tabTestId} className={tabClassName} />
      {tab.length > 0 && <FretboardView testId={neckTestId} hideLive orientation="horizontal" extraActive={active} settingsPatch={settingsPatch} suggestWindow={suggestWindow} scaleBackdrop={scaleBackdrop} scaleWindow={scaleWindow} modeOverride="smart" toolbar={false} legend={false} />}
    </div>
  );
}
