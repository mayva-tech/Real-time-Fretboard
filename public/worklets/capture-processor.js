/* global currentTime, sampleRate, registerProcessor, AudioWorkletProcessor */
/**
 * Fretboard Live capture worklet.
 * Collects 128-sample render quanta into hops and forwards them, with the audio
 * clock time, over a MessagePort that is connected directly to the analysis worker.
 * Never writes to its output, so nothing is routed to the speakers.
 *
 * Channel selection (processorOptions.channel or a {type:'channel'} message):
 *   'auto'  — follow the channel that carries the guitar, with hysteresis: it only
 *             switches while the current channel is quiet, or when another channel
 *             stays far louder for a sustained time. A ringing note is never cut off
 *             by a short burst on another channel.
 *   'mix'   — average of all input channels.
 *   number  — that input channel (0-based); falls back to channel 0 if absent.
 *
 * The worklet reports the channel count and the channel in use on its own port
 * ({type:'channel-info'}) whenever either changes.
 */
const QUIET = 1e-7; // mean-square below this (≈ -70 dBFS) counts as silent
const SWITCH_RATIO = 8; // another channel must be ~9 dB louder…
const SWITCH_HOLD_SEC = 0.3; // …for this long to steal a sounding channel

class CaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const po = (options && options.processorOptions) || {};
    this.hop = po.hop || 512;
    this.channelMode = po.channel === undefined ? 'auto' : po.channel;
    this.buf = new Float32Array(this.hop);
    this.idx = 0;
    this.out = null;
    this.env = [];
    this.cur = 0;
    this.louderSince = -1;
    this.reportedCount = -1;
    this.reportedCur = -1;
    this.mixBuf = new Float32Array(128);
    this.port.onmessage = (e) => {
      const d = e.data;
      if (!d) return;
      if (d.type === 'port') this.out = d.port;
      if (d.type === 'hop') {
        this.hop = d.hop;
        this.buf = new Float32Array(this.hop);
        this.idx = 0;
      }
      if (d.type === 'channel') {
        this.channelMode = d.channel;
        this.louderSince = -1;
      }
    };
  }

  pickChannel(input) {
    const n = input.length;
    if (this.env.length !== n) {
      this.env = new Array(n).fill(0);
      if (this.cur >= n) this.cur = 0;
    }
    for (let c = 0; c < n; c++) {
      const ch = input[c];
      let e = 0;
      for (let i = 0; i < ch.length; i++) e += ch[i] * ch[i];
      e /= ch.length;
      // fast attack, ~100 ms release
      this.env[c] = e > this.env[c] ? e : this.env[c] * 0.97 + e * 0.03;
    }
    if (this.channelMode === 'mix') return -1;
    if (typeof this.channelMode === 'number') return this.channelMode < n ? this.channelMode : 0;
    // auto
    let best = 0;
    for (let c = 1; c < n; c++) if (this.env[c] > this.env[best]) best = c;
    if (best === this.cur) {
      this.louderSince = -1;
    } else if (this.env[this.cur] < QUIET) {
      if (this.env[best] >= QUIET) this.cur = best; // nothing sounding on the current channel
      this.louderSince = -1;
    } else if (this.env[best] > this.env[this.cur] * SWITCH_RATIO) {
      if (this.louderSince < 0) this.louderSince = currentTime;
      else if (currentTime - this.louderSince >= SWITCH_HOLD_SEC) {
        this.cur = best;
        this.louderSince = -1;
      }
    } else this.louderSince = -1;
    return this.cur;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !this.out) return true;
    let src = input[0];
    let used = 0;
    if (input.length > 1) {
      const c = this.pickChannel(input);
      if (c < 0) {
        if (this.mixBuf.length !== src.length) this.mixBuf = new Float32Array(src.length);
        this.mixBuf.fill(0);
        for (let k = 0; k < input.length; k++) for (let i = 0; i < src.length; i++) this.mixBuf[i] += input[k][i] / input.length;
        src = this.mixBuf;
        used = -1;
      } else {
        src = input[c];
        used = c;
      }
    }
    if (input.length !== this.reportedCount || used !== this.reportedCur) {
      this.reportedCount = input.length;
      this.reportedCur = used;
      this.port.postMessage({ type: 'channel-info', count: input.length, active: used });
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
