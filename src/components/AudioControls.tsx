import { AlertTriangle, Mic, MicOff, Square, FlaskConical, ShieldCheck, ShieldAlert, Info, Piano, Play } from 'lucide-react';
import type { InputChannel } from '../audio/AudioEngine';
import { controller } from '../store/LiveController';
import { setSettings, useLive, useSettings } from '../store/AppStore';
import { ConfidenceMeter, InputMeter } from './InputMeter';
import { Badge, Button, Field, Panel, Select, Slider } from './ui';
import { gainToDb } from '../utils/FrequencyUtils';

function signalQuality(rmsDb: number, clarity: number, clipping: boolean): { label: string; tone: 'green' | 'amber' | 'red' | 'zinc' } {
  if (clipping) return { label: 'Clipping — lower gain', tone: 'red' };
  if (rmsDb < -70) return { label: 'No signal', tone: 'zinc' };
  if (rmsDb < -50) return { label: 'Weak', tone: 'amber' };
  if (clarity > 0.9) return { label: 'Excellent', tone: 'green' };
  if (clarity > 0.75) return { label: 'Good', tone: 'green' };
  return { label: 'Noisy / unclear', tone: 'amber' };
}

export function AudioControls() {
  const listening = useLive((l) => l.listening);
  const source = useLive((l) => l.source);
  const status = useLive((l) => l.status);
  const error = useLive((l) => l.error);
  const permission = useLive((l) => l.permission);
  const devices = useLive((l) => l.devices);
  const diag = useLive((l) => l.diag);
  const s = useSettings((x) => x);
  const phase = useLive((l) => l.input.phase);
  const channelCount = useLive((l) => l.channelInfo.count);
  const activeChannel = useLive((l) => l.channelInfo.active);
  const midiMode = s.detectionMode === 'midi';
  const paused = listening === false && phase === 'running' && source !== 'midi';
  const channelOptions: { value: string; label: string }[] = [
    { value: 'auto', label: 'Automatic (follow the guitar)' },
    { value: '0', label: 'Left / input 1' },
    { value: '1', label: 'Right / input 2' },
    ...Array.from({ length: Math.max(0, channelCount - 2) }, (_, i) => ({ value: String(i + 2), label: `Input ${i + 3}` })),
    { value: 'mix', label: 'Stereo / all-channel mix' },
  ];
  const q = signalQuality(gainToDb(diag.rms), diag.clarity, diag.clipping);
  const estLatency = diag.sampleRate ? diag.baseLatencyMs + (diag.hop / diag.sampleRate) * 1000 + diag.windowLatencyMs * 0.5 + diag.procMs + 16 : 0;
  const isSim = listening && source === 'simulation';

  return (
    <Panel
      title="Audio input"
      testId="audio-controls"
      right={
        <span className="flex items-center gap-1.5">
          {isSim ? <Badge tone="purple">SIMULATION</Badge> : listening ? <Badge tone="green">● LIVE</Badge> : <Badge>Idle</Badge>}
        </span>
      }
    >
      <div className="flex flex-wrap gap-2">
        {paused ? (
          <Button variant="primary" testId="resume-audio" onClick={() => void controller.resumeAudio()}>
            <Play size={16} /> Resume audio
          </Button>
        ) : !listening || isSim ? (
          <Button variant="primary" testId="start-listening" onClick={() => void controller.start('live')}>
            {midiMode ? <><Piano size={16} /> Start MIDI</> : <><Mic size={16} /> Start Listening</>}
          </Button>
        ) : (
          <Button variant="danger" testId="stop-listening" onClick={() => void controller.stop()}>
            <Square size={14} /> Stop Listening
          </Button>
        )}
        {isSim ? (
          <Button testId="stop-sim" onClick={() => void controller.stop()}><MicOff size={14} /> Stop simulation</Button>
        ) : (
          !listening && (
            <Button testId="start-sim" title="Test without a guitar: synthetic tones are analysed by the real detector" onClick={() => void controller.start('simulation')}>
              <FlaskConical size={14} /> Simulation
            </Button>
          )
        )}
      </div>
      <p className="mt-2 text-xs text-zinc-400" data-testid="engine-status">{status}</p>
      {midiMode && !listening && (
        <p className="mt-1 text-[11px] text-sky-300/80">MIDI mode listens to the MIDI guitar only — the microphone is not opened.</p>
      )}
      {error && (
        <div className="mt-2 flex gap-2 rounded-lg bg-rose-500/10 p-2 text-xs text-rose-200 ring-1 ring-rose-400/30" role="alert">
          <AlertTriangle size={16} className="shrink-0" /> {error}
        </div>
      )}

      <div className="mt-3 grid gap-3">
        <Field label="Input device">
          <Select
            ariaLabel="Audio input device"
            value={s.deviceId}
            onChange={(v) => setSettings({ deviceId: v })}
            options={[{ value: '', label: 'System default input' }, ...devices.map((d, i) => ({ value: d.deviceId, label: d.label || `Input ${i + 1}` }))]}
          />
        </Field>
        <Field
          label="Input channel"
          hint={listening && channelCount > 1 ? `${channelCount} ch · using ${activeChannel < 0 ? 'mix' : `input ${activeChannel + 1}`}` : listening && channelCount === 1 ? 'mono input' : undefined}
        >
          <Select
            ariaLabel="Input channel"
            testId="input-channel"
            value={String(s.inputChannel)}
            onChange={(v) => setSettings({ inputChannel: (v === 'auto' || v === 'mix' ? v : Number(v)) as InputChannel })}
            options={channelOptions}
          />
        </Field>
        <Field label="Input level" hint={<Badge tone={q.tone}>{q.label}</Badge>}>
          <InputMeter gateDb={s.gateDb} />
        </Field>
        <Field label="Detection confidence">
          <ConfidenceMeter />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Sensitivity (gain)" hint={`${s.inputGainDb > 0 ? '+' : ''}${s.inputGainDb} dB`}>
            <Slider ariaLabel="Input sensitivity" value={s.inputGainDb} min={-12} max={30} onChange={(v) => setSettings({ inputGainDb: v })} />
          </Field>
          <Field label="Noise gate" hint={`${s.gateDb} dB`}>
            <Slider ariaLabel="Noise gate" testId="gate-slider" value={s.gateDb} min={-80} max={-20} onChange={(v) => setSettings({ gateDb: v })} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
          <span className="inline-flex items-center gap-1">
            {permission === 'granted' ? <ShieldCheck size={13} className="text-emerald-400" /> : <ShieldAlert size={13} className="text-amber-400" />}
            Mic permission: <b className="text-zinc-300">{permission}</b>
          </span>
          <span title="Estimate: output-side base latency + hop + half analysis window + processing + one display frame. Hardware input latency is not exposed by browsers.">
            Processing delay ≈ <b className="font-mono text-zinc-300">{estLatency ? `${estLatency.toFixed(0)} ms` : '—'}</b> (est.)
          </span>
          {diag.measuredDetectMs !== null && (
            <span>
              Measured (test tone): <b className="font-mono text-emerald-300" data-testid="measured-latency">{diag.measuredDetectMs.toFixed(0)} ms</b>
            </span>
          )}
        </div>
        {permission === 'insecure' && (
          <p className="flex gap-1.5 text-[11px] text-amber-300"><Info size={13} className="shrink-0" />Microphone access needs HTTPS or http://localhost.</p>
        )}
        {permission === 'denied' && (
          <p className="flex gap-1.5 text-[11px] text-amber-300"><Info size={13} className="shrink-0" />Allow the microphone in your browser’s site settings (lock icon in the address bar), then reload.</p>
        )}
        <p className="text-[11px] leading-snug text-zinc-500">
          Audio is analysed locally on this device and never uploaded or recorded. The input is not sent to your speakers (no feedback).
        </p>
      </div>
    </Panel>
  );
}
