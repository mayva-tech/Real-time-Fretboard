import { describe, expect, it } from 'vitest';
import {
  applyH, buildBoardMap, fretStringToImage, fretX, imageToFretString, rescaleCalibration, solveHomography, xToFret,
  type BoardMap, type FretboardCalibration, type Homography, type Pt,
} from '../vision/FretboardCalibration';
import { estimateFingers, pickFrettingHand, type DetectedHand } from '../vision/FingerEstimator';
import { visionEvidence } from '../vision/VisionFusion';
import { PositionTracker } from '../guitar/PositionTracker';
import { STANDARD } from '../guitar/TuningManager';
import { HAND_WRITTEN } from '../benchmarks/positionCorpus';
import { scorePhrase, sumPosition } from '../benchmarks/positionBenchmark';
import { SCENARIOS, simulatedEvidence } from '../benchmarks/visionSim';

const W = 1280, H = 720;
// a "true" camera: board (x along the neck, y across) → image, with perspective
const TRUE: Homography = (() => {
  const board = [{ x: 0, y: 0 }, { x: 0.9, y: 0 }, { x: 0.9, y: 1 }, { x: 0, y: 1 }];
  const img = [{ x: 120, y: 470 }, { x: 1150, y: 520 }, { x: 1170, y: 400 }, { x: 110, y: 380 }];
  return solveHomography(board, img)!;
})();
const truePx = (fret: number, string: number): Pt => applyH(TRUE, { x: fretX(fret), y: string / 5 });

function calibration(ref = 12): FretboardCalibration {
  return {
    points: { nutLow: truePx(0, 0), nutHigh: truePx(0, 5), refLow: truePx(ref, 0), refHigh: truePx(ref, 5) },
    refFret: ref, width: W, height: H, strings: 6, at: 1,
  };
}

function hand(tips: [number, number][], score = 0.9): DetectedHand {
  const lms = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.05 }));
  [8, 12, 16, 20].forEach((i, k) => {
    const [fretPos, string] = tips[k];
    const p = truePx(fretPos, string);
    lms[i] = { x: p.x / W, y: p.y / H };
  });
  return { landmarks: lms, score };
}

describe('Phase 9: fretboard calibration', () => {
  it('fret positions follow the 12th-root-of-2 rule and invert', () => {
    expect(fretX(12)).toBeCloseTo(0.5, 9);
    expect(xToFret(fretX(7.3))).toBeCloseTo(7.3, 9);
  });

  it('maps image points back to fret and string under perspective', () => {
    const m = buildBoardMap(calibration()) as BoardMap;
    expect(typeof m).toBe('object');
    for (const [f, s] of [[1, 0], [5, 2], [9.5, 3.5], [17, 5]]) {
      const r = imageToFretString(m, truePx(f, s));
      expect(r.fret).toBeCloseTo(f, 3);
      expect(r.string).toBeCloseTo(s, 3);
      const back = fretStringToImage(m, f, s);
      expect(back.x).toBeCloseTo(truePx(f, s).x, 2);
    }
  });

  it('works with any visible reference fret', () => {
    const m = buildBoardMap(calibration(5)) as BoardMap;
    expect(imageToFretString(m, truePx(12, 1)).fret).toBeCloseTo(12, 3);
  });

  it('rejects points in the wrong order or too close together', () => {
    const c = calibration();
    const swapped = { ...c, points: { ...c.points, refLow: c.points.refHigh, refHigh: c.points.refLow } };
    expect(typeof buildBoardMap(swapped)).toBe('string');
    const close = { ...c, points: { ...c.points, nutHigh: { x: c.points.nutLow.x + 2, y: c.points.nutLow.y } } };
    expect(typeof buildBoardMap(close)).toBe('string');
  });

  it('rescales a calibration to another camera resolution', () => {
    const r = rescaleCalibration(calibration(), 640, 360);
    expect(r.points.nutLow.x).toBeCloseTo(calibration().points.nutLow.x / 2, 6);
    const m = buildBoardMap(r) as BoardMap;
    const p = truePx(7, 2);
    expect(imageToFretString(m, { x: p.x / 2, y: p.y / 2 }).fret).toBeCloseTo(7, 3);
  });
});

describe('Phase 9: fingertip estimates', () => {
  const m = buildBoardMap(calibration()) as BoardMap;

  it('reads fret space and string of each fingertip, with uncertainty', () => {
    const f = estimateFingers(hand([[4.7, 1], [5.7, 2], [6.7, 2], [7.7, 3]]), m, W, H, 0, { fretCount: 22 });
    expect(f.tips.map((t) => t.fret)).toEqual([5, 6, 7, 8]);
    expect(f.tips.map((t) => Math.round(t.stringPos))).toEqual([1, 2, 2, 3]);
    expect(f.span).toEqual([5, 8]);
    for (const t of f.tips) { expect(t.sigmaFret).toBeGreaterThan(0); expect(t.sigmaString).toBeGreaterThan(0); }
    // the board is smaller in pixels at high frets → wider fret uncertainty there
    const hi = estimateFingers(hand([[15.7, 1], [16.7, 2], [17.7, 2], [18.7, 3]]), m, W, H, 0, { fretCount: 22 });
    expect(hi.tips[0].sigmaFret).toBeGreaterThan(f.tips[0].sigmaFret);
  });

  it('fast movement and a low hand score widen the uncertainty', () => {
    const a = estimateFingers(hand([[4.7, 1], [5.7, 2], [6.7, 2], [7.7, 3]]), m, W, H, 0, { fretCount: 22 });
    const moved = estimateFingers(hand([[8.7, 1], [9.7, 2], [10.7, 2], [11.7, 3]]), m, W, H, 33, { fretCount: 22 }, a);
    const still = estimateFingers(hand([[8.7, 1], [9.7, 2], [10.7, 2], [11.7, 3]]), m, W, H, 66, { fretCount: 22 }, moved);
    expect(moved.tips[0].sigmaFret).toBeGreaterThan(still.tips[0].sigmaFret);
    const weak = estimateFingers(hand([[8.7, 1], [9.7, 2], [10.7, 2], [11.7, 3]], 0.2), m, W, H, 99, { fretCount: 22 }, still);
    expect(weak.tips[0].sigmaFret).toBeGreaterThan(still.tips[0].sigmaFret);
  });

  it('picks the hand that is on the fretboard', () => {
    const off: DetectedHand = { landmarks: Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.05 })), score: 0.99 };
    const on = hand([[2.7, 0], [3.7, 1], [4.7, 2], [5.7, 3]], 0.7);
    expect(pickFrettingHand([off, on], m, W, H, 22)).toBe(on);
    expect(pickFrettingHand([off], m, W, H, 22)).toBeNull();
  });
});

describe('Phase 9: audio-visual fusion', () => {
  const m = buildBoardMap(calibration()) as BoardMap;
  const frame = estimateFingers(hand([[8.7, 3], [9.7, 3], [10.7, 4], [11.7, 4]]), m, W, H, 1000, { fretCount: 22 });

  it('favours the candidate under a fingertip; open strings are neutral', () => {
    const ev = visionEvidence(frame, 1050, 0)!;
    expect(ev({ string: 3, fret: 10 })).toBeGreaterThan(ev({ string: 1, fret: 19 }));
    expect(ev({ string: 3, fret: 10 })).toBeGreaterThan(-0.5);
    expect(ev({ string: 5, fret: 0 })).toBeGreaterThan(ev({ string: 1, fret: 19 }));
  });

  it('gives no evidence for stale frames, weak hands or weight 0', () => {
    expect(visionEvidence(frame, 2000, 0)).toBeNull();
    expect(visionEvidence({ ...frame, handScore: 0.2 }, 1050, 0)).toBeNull();
    expect(visionEvidence(frame, 1050, 0, { weight: 0 })).toBeNull();
    expect(visionEvidence({ ...frame, tips: [] }, 1050, 0)).toBeNull();
  });

  it('moves the tracker to the position the camera sees', () => {
    const ctx = { tuning: STANDARD.strings, fretCount: 22, capo: 0, range: null, style: 'balanced' as const };
    // E4 (64): open high E, B5, G9, D14, A19 — audio alone prefers a low position
    const audio = new PositionTracker().push(64, ctx, 0);
    expect(audio.best!.fret).not.toBe(9);
    const ev = visionEvidence(frame, 1050, 0)!; // fingertip near G string, fret 9 (string 3)
    const both = new PositionTracker().push(64, { ...ctx, positionEvidence: ev }, 0);
    expect(both.best).toMatchObject({ string: 3, fret: 9 });
  });

  it('simulated camera (typical noise) improves the hand-written phrases', () => {
    const base = sumPosition(HAND_WRITTEN.map((p) => scorePhrase(p, { width: 8 })));
    const typical = SCENARIOS[1];
    const cam = sumPosition(HAND_WRITTEN.map((p, k) => scorePhrase(p, { width: 8 }, { evidence: simulatedEvidence(p, typical, {}, 17 + k) })));
    expect(cam.online).toBeGreaterThan(base.online);
  });
});
