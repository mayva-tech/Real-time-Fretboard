import { Zap } from 'lucide-react';
import { setSettings, useSettings } from '../store/AppStore';
import { Button, Select } from './ui';

/** Tab playback tone: clean, or through a distorted amp (blues overdrive / metal high gain). */
export function DistortionToggle({ testId = 'tab-distortion' }: { testId?: string }) {
  const on = useSettings((s) => s.tabDistortion);
  const style = useSettings((s) => s.tabDistortionStyle);
  return (
    <span className="flex items-center gap-1">
      <Button testId={testId} variant={on ? 'primary' : 'default'} className="!py-1" onClick={() => setSettings({ tabDistortion: !on })}
        title="Play the tab through a distorted electric guitar amp">
        <Zap size={12} className={on ? 'fill-current' : ''} /> Distortion {on ? 'on' : 'off'}
      </Button>
      {on && <Select ariaLabel="Distortion tone" testId={`${testId}-style`} className="!w-24 !py-0.5 !text-xs" value={style} onChange={(v) => setSettings({ tabDistortionStyle: v })}
        options={[{ value: 'blues', label: 'Blues' }, { value: 'metal', label: 'Metal' }]} />}
    </span>
  );
}
