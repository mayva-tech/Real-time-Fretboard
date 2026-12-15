/// <reference lib="webworker" />
import { AudioProcessor, type ProcessorConfig } from '../audio/AudioProcessor';

/**
 * Off-main-thread analysis. Audio arrives straight from the AudioWorklet over a
 * dedicated MessagePort, so the UI thread never touches raw samples.
 */
let processor: AudioProcessor | null = null;
let audioPort: MessagePort | null = null;

type InMsg =
  | { type: 'init'; config: ProcessorConfig; port: MessagePort }
  | { type: 'config'; config: Partial<ProcessorConfig> }
  | { type: 'reset' }
  | { type: 'dispose' };

self.onmessage = (e: MessageEvent<InMsg>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    processor = new AudioProcessor(msg.config);
    audioPort?.close();
    audioPort = msg.port;
    audioPort.onmessage = (ev: MessageEvent<{ samples: Float32Array; time: number }>) => {
      if (!processor) return;
      const frame = processor.push(ev.data.samples, ev.data.time);
      (self as unknown as Worker).postMessage({ type: 'frame', frame });
    };
  } else if (msg.type === 'config' && processor) {
    const events = processor.configure(msg.config);
    if (events.length) (self as unknown as Worker).postMessage({ type: 'events', events });
  } else if (msg.type === 'reset' && processor) {
    const events = processor.reset();
    (self as unknown as Worker).postMessage({ type: 'events', events });
  } else if (msg.type === 'dispose') {
    audioPort?.close();
    audioPort = null;
    processor = null;
  }
};
