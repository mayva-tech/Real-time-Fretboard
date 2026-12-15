/**
 * Unified input state machine for audio, MIDI and simulation.
 *
 * One state describes which input is active and which detector interprets it.
 * Every start/stop bumps `generation`; asynchronous callbacks (engine start,
 * worker frames, MIDI messages) carry the generation they were created under and
 * are ignored once it is stale. This is what prevents:
 *  - MIDI notes appearing while the microphone is the active input (and vice versa),
 *  - notes arriving after Stop,
 *  - a slow, superseded start (device switch, double click) taking over the session.
 *
 * Pure module: no DOM, no Web Audio, unit-tested in Node.
 */

export type InputPhase = 'idle' | 'initializing' | 'running' | 'error' | 'stopping';
export type InputKind = 'microphone' | 'usb-audio' | 'midi' | 'simulation';
export type DetectionKind = 'mono' | 'poly' | 'auto' | 'midi';
export type NoteOrigin = 'audio' | 'midi' | 'simulation';

export interface InputState {
  phase: InputPhase;
  input: InputKind | null;
  detection: DetectionKind | null;
  generation: number;
  error: string | null;
}

export type InputEvent =
  | { type: 'START'; input: InputKind; detection: DetectionKind }
  | { type: 'READY'; generation: number }
  | { type: 'FAIL'; generation: number; error: string }
  | { type: 'INPUT_LOST'; generation: number; error: string }
  | { type: 'INPUT_RESTORED'; generation: number }
  | { type: 'SET_DETECTION'; detection: DetectionKind }
  /** relabel an audio input once device labels are known (microphone ↔ usb-audio only) */
  | { type: 'SET_INPUT_KIND'; input: 'microphone' | 'usb-audio' }
  | { type: 'STOP' }
  | { type: 'STOPPED'; generation: number };

export const INITIAL_INPUT_STATE: InputState = { phase: 'idle', input: null, detection: null, generation: 0, error: null };

/** Detection modes that are valid for an input. MIDI input only uses the MIDI interpreter, and vice versa. */
export function detectionAllowed(input: InputKind, detection: DetectionKind): boolean {
  return input === 'midi' ? detection === 'midi' : detection !== 'midi';
}

export function transition(s: InputState, e: InputEvent): InputState {
  switch (e.type) {
    case 'START':
      if (!detectionAllowed(e.input, e.detection)) {
        return { ...s, phase: 'error', generation: s.generation + 1, error: `Detection mode "${e.detection}" cannot be used with ${e.input} input.` };
      }
      return { phase: 'initializing', input: e.input, detection: e.detection, generation: s.generation + 1, error: null };
    case 'READY':
      if (e.generation !== s.generation || s.phase !== 'initializing') return s;
      return { ...s, phase: 'running' };
    case 'FAIL':
      if (e.generation !== s.generation || (s.phase !== 'initializing' && s.phase !== 'running')) return s;
      return { ...s, phase: 'error', error: e.error };
    case 'INPUT_LOST':
      if (e.generation !== s.generation || s.phase !== 'running') return s;
      return { ...s, phase: 'error', error: e.error };
    case 'INPUT_RESTORED':
      if (e.generation !== s.generation || s.phase !== 'error' || s.input === null) return s;
      return { ...s, phase: 'running', error: null };
    case 'SET_DETECTION':
      if (s.input === null || !detectionAllowed(s.input, e.detection)) return s;
      return { ...s, detection: e.detection };
    case 'SET_INPUT_KIND':
      if (s.input !== 'microphone' && s.input !== 'usb-audio') return s;
      return { ...s, input: e.input };
    case 'STOP':
      if (s.phase === 'idle') return s;
      return { ...s, phase: 'stopping', generation: s.generation + 1 };
    case 'STOPPED':
      if (e.generation !== s.generation || s.phase !== 'stopping') return s;
      return { ...INITIAL_INPUT_STATE, generation: s.generation };
  }
}

/**
 * May a note from `origin`, created under `generation`, enter the session?
 * Only the running input of the current generation can inject notes.
 */
export function acceptsNote(s: InputState, origin: NoteOrigin, generation: number): boolean {
  if (s.phase !== 'running' || generation !== s.generation || s.input === null) return false;
  switch (origin) {
    case 'midi':
      return s.input === 'midi' && s.detection === 'midi';
    case 'simulation':
      return s.input === 'simulation' && s.detection !== 'midi';
    case 'audio':
      return (s.input === 'microphone' || s.input === 'usb-audio') && s.detection !== 'midi';
  }
}

/** Is an audio engine (mic or simulation) needed for this state? */
export function needsAudioEngine(s: Pick<InputState, 'input'>): boolean {
  return s.input === 'microphone' || s.input === 'usb-audio' || s.input === 'simulation';
}

const INPUT_LABEL: Record<InputKind, string> = {
  microphone: 'Microphone listening', 'usb-audio': 'USB audio listening', midi: 'MIDI detection', simulation: 'Simulation',
};
const DETECTION_LABEL: Record<DetectionKind, string> = {
  mono: 'Monophonic detection', poly: 'Polyphonic detection', auto: 'Automatic detection', midi: 'MIDI detection',
};

/** Human-readable status, e.g. "USB audio listening · Polyphonic detection". */
export function describeInputState(s: InputState): string {
  switch (s.phase) {
    case 'idle':
      return 'Idle';
    case 'initializing':
      return s.input === 'midi' ? 'Initializing MIDI…' : s.input === 'simulation' ? 'Starting simulation…' : 'Initializing audio…';
    case 'stopping':
      return 'Stopping…';
    case 'error':
      return `Error${s.error ? `: ${s.error}` : ''}`;
    case 'running': {
      if (!s.input) return 'Idle';
      if (s.input === 'midi') return INPUT_LABEL.midi;
      return `${INPUT_LABEL[s.input]} · ${DETECTION_LABEL[s.detection ?? 'mono']}`;
    }
  }
}

/**
 * Guess whether an audio input is an external interface from its label. Browsers do
 * not expose the transport, so this is a label heuristic only (used for display).
 */
export function looksLikeUsbInterface(label: string): boolean {
  return /usb|interface|scarlett|focusrite|presonus|audient|motu|steinberg|ur\d{2}|behringer|umc\d|irig|line ?6|helix|boss|zoom|rme|apollo|universal audio|ssl|arturia|minifuse|guitar link/i.test(label);
}
