import { fast } from '../store/LiveController';
import { gainToDb } from '../utils/FrequencyUtils';

/**
 * Input calibration: samples the input level for `ms` while the strings are muted
 * and returns a noise-gate threshold safely above the measured noise floor.
 */
export function calibrateNoiseFloor(ms = 2000): Promise<{ floorDb: number; gateDb: number }> {
  return new Promise((resolve) => {
    const vals: number[] = [];
    const t0 = performance.now();
    const id = setInterval(() => {
      vals.push(gainToDb(fast.rms));
      if (performance.now() - t0 >= ms) {
        clearInterval(id);
        vals.sort((a, b) => a - b);
        // 90th percentile of the floor, so short noises don't dominate
        const floorDb = vals[Math.floor(vals.length * 0.9)] ?? -90;
        const gateDb = Math.round(Math.min(-20, Math.max(-80, floorDb + 8)));
        resolve({ floorDb, gateDb });
      }
    }, 20);
  });
}
