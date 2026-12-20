import { stringForChannel } from './MidiChannelMapper';

export interface MidiNoteEvent {
  /** allNotesOff covers CC 123 (All Notes Off) and CC 120 (All Sound Off), for one channel */
  type: 'noteOn' | 'noteOff' | 'bend' | 'allNotesOff';
  channel: number; // 1..16
  note: number;
  velocity: number; // 0..1
  /** string index (0 = lowest) when the channel is mapped */
  string: number | null;
  /** pitch bend in semitones, scaled by `bendRange` (configurable, default ±2) */
  bendSemis?: number;
  time: number;
}

/**
 * Web MIDI input. Handles Note On/Off (incl. velocity-0 note-offs), pitch bend
 * and per-channel string mapping. Degrades gracefully when Web MIDI is absent.
 */
export class MidiEngine {
  private access: MIDIAccess | null = null;
  private input: MIDIInput | null = null;
  channelMap: number[];
  bendRange = 2;
  onEvent: ((e: MidiNoteEvent) => void) | null = null;
  onInputsChanged: ((inputs: { id: string; name: string }[]) => void) | null = null;
  /** the selected input was unplugged */
  onDisconnected: ((name: string) => void) | null = null;
  /** the previously selected input came back */
  onReconnected: ((name: string) => void) | null = null;
  private selectedId: string | null = null;
  private lost = false;
  /** true after select(), false after detach() — replug must not attach when the user stopped (KI-27). */
  private wantAttached = false;

  constructor(channelMap: number[]) {
    this.channelMap = channelMap;
  }

  static get supported(): boolean {
    return typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;
  }

  async init(): Promise<{ id: string; name: string }[]> {
    if (!MidiEngine.supported) throw new Error('Web MIDI is not supported in this browser (try Chrome or Edge).');
    this.access = await navigator.requestMIDIAccess({ sysex: false });
    this.access.onstatechange = (e) => {
      this.onInputsChanged?.(this.inputs());
      const port = (e as MIDIConnectionEvent).port;
      if (!port || port.type !== 'input' || port.id !== this.selectedId) return;
      if (port.state === 'disconnected' && !this.lost) {
        this.lost = true;
        if (this.input) this.input.onmidimessage = null;
        this.input = null;
        this.onDisconnected?.(port.name ?? port.id);
      } else if (port.state === 'connected' && this.lost) {
        this.lost = false;
        if (!this.wantAttached) return;
        this.select(port.id);
        this.onReconnected?.(port.name ?? port.id);
      }
    };
    return this.inputs();
  }

  inputs(): { id: string; name: string }[] {
    if (!this.access) return [];
    return [...this.access.inputs.values()].map((i) => ({ id: i.id, name: i.name ?? i.id }));
  }

  select(id: string): boolean {
    this.releasePort();
    this.wantAttached = true;
    if (!this.access) return false;
    const inp = this.access.inputs.get(id) ?? [...this.access.inputs.values()][0];
    if (!inp) return false;
    this.input = inp;
    this.selectedId = inp.id;
    this.lost = false;
    inp.onmidimessage = (m) => this.handle(m);
    return true;
  }

  /** Stop listening to the selected input (MIDI access stays open so the device list keeps updating). */
  detach(): void {
    this.wantAttached = false;
    this.releasePort();
  }

  private releasePort(): void {
    if (this.input) this.input.onmidimessage = null;
    this.input = null;
  }

  get attached(): boolean {
    return !!this.input;
  }

  handle(m: { data: Uint8Array | null; timeStamp: number }): void {
    const d = m.data;
    if (!d || d.length < 2) return;
    const status = d[0] & 0xf0;
    const channel = (d[0] & 0x0f) + 1;
    const string = stringForChannel(channel, this.channelMap);
    if (status === 0x90 && d[2] > 0) this.onEvent?.({ type: 'noteOn', channel, note: d[1], velocity: d[2] / 127, string, time: m.timeStamp });
    else if (status === 0x80 || (status === 0x90 && d[2] === 0)) this.onEvent?.({ type: 'noteOff', channel, note: d[1], velocity: 0, string, time: m.timeStamp });
    else if (status === 0xb0 && (d[1] === 123 || d[1] === 120)) this.onEvent?.({ type: 'allNotesOff', channel, note: -1, velocity: 0, string, time: m.timeStamp });
    else if (status === 0xe0) {
      const v = ((d[2] << 7) | d[1]) - 8192;
      this.onEvent?.({ type: 'bend', channel, note: -1, velocity: 0, string, bendSemis: (v / 8192) * this.bendRange, time: m.timeStamp });
    }
  }

  dispose(): void {
    this.detach();
    this.selectedId = null;
    if (this.access) this.access.onstatechange = null;
    this.access = null;
  }
}
