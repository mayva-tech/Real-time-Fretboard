import { openDB, type IDBPDatabase } from 'idb';
import type { SessionAnalytics } from './Analytics';

export interface PracticeRecord {
  id?: number;
  startedAt: number; // epoch ms
  durationSec: number;
  exercise: string;
  key: string;
  scale: string;
  notesDetected: number;
  avgAbsCents: number | null;
  exerciseAccuracy: number | null; // 0..1
  scaleCompatibility: number | null; // 0..1
  timingStdMs: number | null;
  coverage: number; // 0..1 of fretboard positions
  topNotes: [string, number][];
  topDegrees: [string, number][];
  heat: Record<string, number>;
  extra?: Record<string, number | string>;
  /** Phase 10 analytics (absent on older sessions) */
  analytics?: SessionAnalytics;
}

let dbp: Promise<IDBPDatabase> | null = null;
function db() {
  if (!dbp) {
    dbp = openDB('fretboard-live', 1, {
      upgrade(d) {
        const st = d.createObjectStore('sessions', { keyPath: 'id', autoIncrement: true });
        st.createIndex('startedAt', 'startedAt');
      },
    });
  }
  return dbp;
}

export async function saveSession(r: PracticeRecord): Promise<number> {
  return (await db()).add('sessions', r) as Promise<number>;
}

export async function listSessions(): Promise<PracticeRecord[]> {
  return (await db()).getAllFromIndex('sessions', 'startedAt');
}

export async function deleteSession(id: number): Promise<void> {
  await (await db()).delete('sessions', id);
}

export async function importSessions(rs: PracticeRecord[]): Promise<number> {
  const d = await db();
  const existing = new Set((await d.getAllFromIndex('sessions', 'startedAt')).map((r: PracticeRecord) => `${r.startedAt}:${r.notesDetected}`));
  let n = 0;
  for (const r of rs) {
    if (existing.has(`${r.startedAt}:${r.notesDetected}`)) continue; // already here
    await d.add('sessions', r);
    n++;
  }
  return n;
}

export async function clearSessions(): Promise<void> {
  await (await db()).clear('sessions');
}
