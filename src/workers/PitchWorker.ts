/// <reference lib="webworker" />
import { AudioProcessor, type ProcessorConfig } from '../audio/AudioProcessor';

/**
 * Off-main-thread analysis. Audio arrives straight from the AudioWorklet over a
 * dedicated MessagePort, so the UI thread never touches raw samples.
 *
 * Protocol (worker → main): 'ready' after init (acknowledgement, with the effective
 * window size), 'frame' per hop, 'events' for notes released by a reset/config change,
 * 'error' when initialisation or processing throws (the engine decides on recovery).
 */
let processor: AudioProcessor | null = null;
let audioPort: MessagePort | null = null;
let errorCount = 0;

type InMsg =
  | { type: 'init'; config: ProcessorConfig; port: MessagePort }
  | { type: 'config'; config: Partial<ProcessorConfig> }
  | { type: 'reset' }
  | { type: 'ping'; id: number }
  | { type: 'dispose' };

const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<InMsg>) => {
  const msg = e.data;
  try {
    if (msg.type === 'init') {
      processor = new AudioProcessor(msg.config);
      audioPort?.close();
      audioPort = msg.port;
      errorCount = 0;
      audioPort.onmessage = (ev: MessageEvent<{ samples: Float32Array; time: number }>) => {
        if (!processor) return;
        try {
          const frame = processor.push(ev.data.samples, ev.data.time);
          post({ type: 'frame', frame });
        } catch (err) {
          // one bad hop must not kill the session; repeated failures are reported as fatal
          errorCount++;
          if (errorCount === 1 || errorCount % 50 === 0) post({ type: 'error', message: String((err as Error)?.message ?? err), fatal: errorCount >= 50 });
        }
      };
      post({ type: 'ready', windowSize: processor.windowSize, range: processor.range });
    } else if (msg.type === 'config' && processor) {
      const events = processor.configure(msg.config);
      if (events.length) post({ type: 'events', events });
      post({ type: 'configured', windowSize: processor.windowSize });
    } else if (msg.type === 'reset' && processor) {
      const events = processor.reset();
      post({ type: 'events', events });
    } else if (msg.type === 'ping') {
      post({ type: 'pong', id: msg.id, initialised: !!processor });
    } else if (msg.type === 'dispose') {
      audioPort?.close();
      audioPort = null;
      processor = null;
    }
  } catch (err) {
    post({ type: 'error', message: String((err as Error)?.message ?? err), fatal: msg.type === 'init' });
  }
};
