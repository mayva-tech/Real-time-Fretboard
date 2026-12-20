/// <reference lib="webworker" />
import { renderTab } from '../analysis/TabSynth';
import { encodeWav16 } from '../utils/Wav';
import type { TabWavReply, TabWavRequest } from '../analysis/TabSynthClient';

/** Renders a tab to a WAV file off the main thread (see TabSynthClient). */
self.onmessage = (e: MessageEvent<TabWavRequest>) => {
  const { id, tab, options } = e.data;
  let reply: TabWavReply;
  try {
    reply = { id, wav: encodeWav16(renderTab(tab, options), options.sampleRate) };
  } catch (err) {
    reply = { id, error: err instanceof Error ? err.message : String(err) };
  }
  (self as unknown as Worker).postMessage(reply, 'wav' in reply ? [reply.wav.buffer] : []);
};
