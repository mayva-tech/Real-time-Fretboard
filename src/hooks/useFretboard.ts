import { useMemo } from 'react';
import { computeMarkers, type ModelSettings } from '../guitar/FretboardModel';
import { useLive, useSettings, type ActiveNote, type PositionMode, type Settings } from '../store/AppStore';
import { useNow } from './useNow';

export function pickModelSettings(s: Settings): ModelSettings {
  return {
    tuning: s.tuning, capo: s.capo, fretCount: s.fretCount, positionMode: s.positionMode, playRange: s.playRange, showScale: s.showScale,
    keyPc: s.keyPc, scaleId: s.scaleId, customScale: s.customScale, scalePattern: s.scalePattern, chordRootPc: s.chordRootPc,
    chordTypeId: s.chordTypeId, showChord: s.showChord, labelMode: s.labelMode, a4: s.a4, viewRange: s.viewRange,
    showAlternatives: s.showAlternatives, showRecent: s.showRecent, fadeSec: s.fadeSec,
  };
}

export interface FretboardOverrides {
  targets?: number[];
  showHeat?: boolean;
  modeOverride?: PositionMode;
  extraActive?: ActiveNote[];
  settingsPatch?: Partial<ModelSettings>;
  hideLive?: boolean;
  heatOverride?: Record<string, number>;
  /** only show suggestion markers (targets, chord tones) within these frets */
  suggestWindow?: [number, number] | null;
  /** draw the scale as a backdrop: only the chord's root is red */
  scaleBackdrop?: boolean;
  /** only show the scale within these frets */
  scaleWindow?: [number, number] | null;
}

/** Markers for the main fretboard from the current settings and live notes. */
export function useFretboardMarkers(o: FretboardOverrides = {}) {
  const settings = useSettings((s) => s);
  const active = useLive((l) => l.activeNotes);
  const released = useLive((l) => l.released);
  const heat = useLive((l) => l.heat);
  const now = useNow(released.length > 0, 100);
  const ms = useMemo(() => ({ ...pickModelSettings(settings), ...o.settingsPatch }), [settings, o.settingsPatch]);
  return useMemo(
    () =>
      computeMarkers({
        s: ms,
        active: [...(o.hideLive ? [] : active), ...(o.extraActive ?? [])],
        released: o.hideLive ? [] : released,
        now,
        targets: o.targets,
        heat: o.heatOverride ?? heat,
        showHeat: o.showHeat,
        modeOverride: o.modeOverride,
        suggestWindow: o.suggestWindow ?? undefined,
        scaleBackdrop: o.scaleBackdrop,
        scaleWindow: o.scaleWindow ?? undefined,
      }),
    [ms, active, released, now, o.targets, heat, o.showHeat, o.modeOverride, o.extraActive, o.hideLive, o.heatOverride, o.suggestWindow, o.scaleBackdrop, o.scaleWindow],
  );
}
