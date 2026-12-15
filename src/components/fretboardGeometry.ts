import type { Orientation } from '../store/AppStore';

export interface GeometryInput {
  orientation: Orientation;
  leftHanded: boolean;
  strings: number;
  viewRange: [number, number];
  spacing: 'realistic' | 'equal';
  /** along-neck size in SVG units */
  length?: number;
  /** across-neck size in SVG units (board only) */
  width?: number;
  showFretNumbers: boolean;
}

export interface Geometry {
  viewW: number;
  viewH: number;
  orientation: Orientation;
  /** board rectangle */
  board: { x: number; y: number; w: number; h: number };
  /** along-neck coordinate of each fret wire, index = fret number (only visible ones) */
  wires: { fret: number; u: number }[];
  nutU: number | null;
  openU: number | null;
  stringV: number[];
  cellU: (fret: number) => number;
  cellSize: (fret: number) => number;
  stringGap: number;
  toXY: (u: number, v: number) => [number, number];
  numberSide: { u: (fret: number) => number; v: number };
  boardU0: number;
  boardU1: number;
  boardV0: number;
  boardV1: number;
}

const fretDist = (f: number) => 1 - Math.pow(2, -f / 12);

/**
 * Shared geometry for horizontal and vertical fretboards. Everything is laid out
 * in neck space (u = along the neck, v = across) then mapped to x/y, so both
 * orientations — and both handednesses — show exactly the same positions.
 */
export function computeGeometry(g: GeometryInput): Geometry {
  const [lo, hi] = g.viewRange;
  const vertical = g.orientation === 'vertical';
  const nFrets = Math.max(1, hi - Math.max(1, lo) + 1);
  const length = g.length ?? (vertical ? Math.max(700, nFrets * 74) : 1600);
  const width = g.width ?? (vertical ? 300 : 230);
  const numberGutter = g.showFretNumbers ? (vertical ? 64 : 34) : 8;
  const pad = 10;
  const hasOpen = lo === 0;
  const openZone = hasOpen ? Math.min(70, length * 0.05) : 0;
  const nutW = hasOpen ? 10 : 0;

  const u0 = pad; // start of neck drawing (open zone)
  const boardStart = u0 + openZone + nutW; // first fret cell starts here
  const boardEnd = u0 + length - pad;
  const firstWire = hasOpen ? 0 : lo - 1;
  const lastWire = hi;
  const map = (f: number) => {
    if (g.spacing === 'equal') return boardStart + ((f - firstWire) / (lastWire - firstWire)) * (boardEnd - boardStart);
    const a = fretDist(firstWire), b = fretDist(lastWire);
    return boardStart + ((fretDist(f) - a) / (b - a)) * (boardEnd - boardStart);
  };
  const wires: { fret: number; u: number }[] = [];
  for (let f = Math.max(1, firstWire); f <= lastWire; f++) wires.push({ fret: f, u: map(f) });
  if (!hasOpen) wires.unshift({ fret: firstWire, u: map(firstWire) });

  const cellU = (fret: number) => (fret === 0 ? u0 + openZone / 2 : (map(fret - 1) + map(fret)) / 2);
  const cellSize = (fret: number) => (fret === 0 ? openZone : map(fret) - map(fret - 1));

  // across the neck
  const v0 = (vertical ? numberGutter : 6) + pad;
  const v1 = v0 + width;
  const edge = width / (g.strings * 2);
  const stringGap = (width - 2 * edge) / (g.strings - 1);
  // index 0 = lowest string. Horizontal: low string at the bottom. Vertical (player's view, like the reference video): low string on the left.
  let order = Array.from({ length: g.strings }, (_, i) => i);
  if (!vertical) order = order.map((i) => g.strings - 1 - i);
  if (vertical && g.leftHanded) order = order.map((i) => g.strings - 1 - i);
  const stringV = Array.from({ length: g.strings }, (_, i) => v0 + edge + order[i] * stringGap);

  const totalU = u0 + length;
  const totalV = v1 + (vertical ? pad : numberGutter + pad);
  const mirrorU = !vertical && g.leftHanded;
  const toXY = (u: number, v: number): [number, number] => {
    const uu = mirrorU ? totalU - u : u;
    return vertical ? [v, uu] : [uu, v];
  };
  const numberV = vertical ? v0 - numberGutter / 2 - 4 : v1 + numberGutter / 2 + 2;

  const [bx0, by0] = toXY(u0 + openZone + (hasOpen ? 0 : 0), v0);
  const [bx1, by1] = toXY(boardEnd, v1);
  return {
    viewW: vertical ? totalV : totalU,
    viewH: vertical ? totalU : totalV,
    orientation: g.orientation,
    board: { x: Math.min(bx0, bx1), y: Math.min(by0, by1), w: Math.abs(bx1 - bx0), h: Math.abs(by1 - by0) },
    wires,
    nutU: hasOpen ? u0 + openZone : null,
    openU: hasOpen ? u0 + openZone / 2 : null,
    stringV,
    cellU,
    cellSize,
    stringGap,
    toXY,
    numberSide: { u: cellU, v: numberV },
    boardU0: u0 + openZone,
    boardU1: boardEnd,
    boardV0: v0,
    boardV1: v1,
  };
}

export const SINGLE_INLAYS = [3, 5, 7, 9, 15, 17, 19, 21];
export const DOUBLE_INLAYS = [12, 24];
