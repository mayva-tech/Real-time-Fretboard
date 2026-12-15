import type { Phrase } from './positionCorpus';
import type { FingerFrame, FingertipEstimate, FingerName } from '../vision/FingerEstimator';
import { visionContext, visionEvidence, type FusionOptions } from '../vision/VisionFusion';

/**
 * SIMULATED camera observations for the fusion benchmark (Phase 9).
 *
 * No recorded guitar video with ground-truth tablature is available, so this does not
 * measure real computer-vision accuracy. It answers a narrower question: if the camera
 * delivered fingertip positions with a given noise, detection rate, latency or
 * calibration error, would fusing them with audio improve string/fret choice, and how
 * badly does a wrong camera hurt? Real-world gain stays unmeasured until real videos
 * with known fingerings are benchmarked.
 *
 * Hand model: the fretting finger sits on the true (string, fret); the other three
 * fingers rest on neighbouring frets of random strings (one finger per fret around
 * the hand). For open-string notes the hand stays where the last fretted note was.
 */
export interface CameraScenario {
  name: string;
  /** true landmark noise in fret / string units */
  noiseFret: number;
  noiseString: number;
  /** chance a frame has a usable hand */
  detect: number;
  /** frame shows the hand of the previous note (camera/processing latency) */
  lagged?: boolean;
  /** calibration error: every fret reading shifted by this many frets */
  fretOffset?: number;
  /** chance the fretting fingertip itself is hidden (occluded) */
  occludeTip?: number;
  /** the sigmas the estimator reports (what the fusion believes); default = true noise */
  assumedFret?: number;
  assumedString?: number;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(r: () => number): number {
  const u = Math.max(1e-9, r()), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const NAMES: FingerName[] = ['index', 'middle', 'ring', 'pinky'];

/** One simulated frame per note of the phrase. */
export function simulateFrames(p: Phrase, sc: CameraScenario, seed = 1): (FingerFrame | null)[] {
  const r = rng(seed);
  const strings = p.tuning.length;
  let handFret = 0; // index-finger fret
  let lastString = 0;
  const truth = p.notes.map((n) => {
    if (n.fret > 0) {
      // keep the index finger so the note falls under one of the four fingers
      if (n.fret < handFret || n.fret > handFret + 3) handFret = Math.max(1, n.fret - Math.floor(r() * 3));
      lastString = n.string;
    }
    return { fretting: n.fret > 0 ? { string: n.string, fret: n.fret } : null, handFret, lastString };
  });
  return p.notes.map((_, i) => {
    const t = sc.lagged ? truth[Math.max(0, i - 1)] : truth[i];
    if (r() > sc.detect || t.handFret === 0) return null;
    const tips: FingertipEstimate[] = [];
    for (let k = 0; k < 4; k++) {
      const fret = t.handFret + k;
      const isTip = !!t.fretting && t.fretting.fret === fret;
      if (isTip && sc.occludeTip && r() < sc.occludeTip) continue;
      const string = isTip ? t.fretting!.string : Math.min(strings - 1, Math.max(0, Math.round(t.lastString + gauss(r) * 1.5)));
      const fretPos = fret - 0.3 + gauss(r) * sc.noiseFret + (sc.fretOffset ?? 0);
      const stringPos = string + gauss(r) * sc.noiseString;
      tips.push({
        finger: NAMES[k], px: { x: 0, y: 0 }, fretPos, stringPos, fret: Math.ceil(fretPos - 0.15),
        sigmaFret: Math.max(0.25, sc.assumedFret ?? sc.noiseFret), sigmaString: Math.max(0.3, sc.assumedString ?? sc.noiseString), onBoard: true,
      });
    }
    return { time: 0, handScore: 0.9, tips, span: null };
  });
}

/** Evidence function per note index, for `scorePhrase(..., { evidence })`. */
export function simulatedEvidence(p: Phrase, sc: CameraScenario, fusion: Partial<FusionOptions> = {}, seed = 1, useHand = true) {
  const frames = simulateFrames(p, sc, seed);
  return (i: number) => {
    if (useHand) return visionContext(frames[i], 0, 0, fusion);
    const ev = visionEvidence(frames[i], 0, 0, fusion);
    return ev ? { positionEvidence: ev } : null;
  };
}

export const SCENARIOS: CameraScenario[] = [
  { name: 'good camera (σ 0.25 fret, 0.35 string, 95% frames)', noiseFret: 0.25, noiseString: 0.35, detect: 0.95 },
  { name: 'typical (σ 0.5 fret, 0.7 string, 85% frames)', noiseFret: 0.5, noiseString: 0.7, detect: 0.85 },
  { name: 'poor (σ 1 fret, 1.2 strings, 60% frames)', noiseFret: 1, noiseString: 1.2, detect: 0.6 },
  { name: 'typical, fretting tip occluded 30%', noiseFret: 0.5, noiseString: 0.7, detect: 0.85, occludeTip: 0.3 },
  { name: 'typical, one note of latency', noiseFret: 0.5, noiseString: 0.7, detect: 0.85, lagged: true },
  { name: 'typical, calibration off by +1 fret', noiseFret: 0.5, noiseString: 0.7, detect: 0.85, fretOffset: 1 },
  { name: 'typical, over-confident model (assumes σ 0.25/0.3)', noiseFret: 0.5, noiseString: 0.7, detect: 0.85, assumedFret: 0.25, assumedString: 0.3 },
];
