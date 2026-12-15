/* global currentTime, sampleRate, registerProcessor, AudioWorkletProcessor */
/**
 * Fretboard Live capture worklet.
 * Collects 128-sample render quanta into hops and forwards them, with the audio
 * clock time, over a MessagePort that is connected directly to the analysis worker.
 * Never writes to its output, so nothing is routed to the speakers.
 */
class CaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.hop = (options && options.processorOptions && options.processorOptions.hop) || 512;
    this.buf = new Float32Array(this.hop);
    this.idx = 0;
    this.out = null;
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'port') this.out = e.data.port;
      if (e.data && e.data.type === 'hop') {
        this.hop = e.data.hop;
        this.buf = new Float32Array(this.hop);
        this.idx = 0;
      }
    };
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !this.out) return true;
    const ch0 = input[0];
    let src = ch0;
    if (input.length > 1) {
      // USB interfaces often put the guitar on one channel only: use the louder one
      let e0 = 0, e1 = 0;
      const ch1 = input[1];
      for (let i = 0; i < ch0.length; i++) { e0 += ch0[i] * ch0[i]; e1 += ch1[i] * ch1[i]; }
      if (e1 > e0 * 1.5) src = ch1;
    }
    for (let i = 0; i < src.length; i++) {
      this.buf[this.idx++] = src[i];
      if (this.idx === this.hop) {
        const t = currentTime + i / sampleRate;
        this.out.postMessage({ samples: this.buf, time: t }, [this.buf.buffer]);
        this.buf = new Float32Array(this.hop);
        this.idx = 0;
      }
    }
    return true;
  }
}

registerProcessor('fretboard-capture', CaptureProcessor);
