import { setSettings, useSettings, type ScalePattern } from '../store/AppStore';
import { KEY_NAMES } from '../theory/NoteUtils';
import { SCALES, getScale, parallelOf, relativeOf } from '../theory/ScaleEngine';
import { Field, Select, Toggle, Button } from './ui';

export function patternOptions(size: number): { value: ScalePattern; label: string }[] {
  const out: { value: ScalePattern; label: string }[] = [{ value: 'full', label: 'Full fretboard' }];
  if (size === 5 || size === 6) for (let i = 1; i <= 5; i++) out.push({ value: `box${i}` as ScalePattern, label: `Pentatonic box ${i}` });
  if (size >= 7) for (let i = 1; i <= 7; i++) out.push({ value: `nps${i}` as ScalePattern, label: `3-notes-per-string ${i}` });
  for (const sh of ['C', 'A', 'G', 'E', 'D'] as const) out.push({ value: `caged-${sh}` as ScalePattern, label: `CAGED · ${sh} shape` });
  return out;
}

export function ScaleSelector({ compact = false }: { compact?: boolean }) {
  const s = useSettings((x) => x);
  const scale = getScale(s.scaleId, s.customScale);
  const rel = relativeOf(s.keyPc, s.scaleId);
  const par = parallelOf(s.scaleId);
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-2">
        <Field label="Key">
          <Select ariaLabel="Key" testId="key-select" value={s.keyPc} onChange={(v) => setSettings({ keyPc: v })} options={KEY_NAMES.map((n, i) => ({ value: i, label: n }))} />
        </Field>
        <Field label="Scale">
          <Select ariaLabel="Scale" testId="scale-select" value={s.scaleId} onChange={(v) => setSettings({ scaleId: v, scalePattern: 'full' })}
            options={[...SCALES.map((x) => ({ value: x.id, label: x.label })), { value: 'custom', label: 'Custom…' }]} />
        </Field>
      </div>
      <Field label="Pattern">
        <Select ariaLabel="Scale pattern" value={s.scalePattern} onChange={(v) => setSettings({ scalePattern: v })} options={patternOptions(scale.semitones.length)} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Toggle checked={s.showScale} onChange={(v) => setSettings({ showScale: v })} label="Show scale" testId="toggle-scale" />
        {!compact && rel && <Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => setSettings({ keyPc: rel.rootPc, scaleId: rel.scaleId, scalePattern: 'full' })}>Relative: {KEY_NAMES[rel.rootPc]} {getScale(rel.scaleId).label.toLowerCase()}</Button>}
        {!compact && par && <Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => setSettings({ scaleId: par, scalePattern: 'full' })}>Parallel: {KEY_NAMES[s.keyPc]} {getScale(par).label.toLowerCase()}</Button>}
      </div>
    </div>
  );
}
