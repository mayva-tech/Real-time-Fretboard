import type { TabEvent } from '../guitar/TablatureGenerator';
import { encodeWav16 } from '../utils/Wav';
import { renderTab, type TabSynthOptions } from './TabSynth';

/**
 * Tab → WAV rendering off the main thread. One worker renders one job at a time; each caller
 * (`channel`) keeps at most one job waiting, and a newer request replaces it, so a burst of edits
 * renders only the latest tab. Without Worker support (tests) or when the worker fails to load,
 * the same code runs in this thread.
 */

export interface TabWavRequest { id: number; tab: TabEvent[]; options: TabSynthOptions }
export type TabWavReply = { id: number; wav: Uint8Array } | { id: number; error: string };

/** A waiting request was replaced by a newer one from the same caller. */
export class TabRenderSuperseded extends Error {
  constructor() { super('replaced by a newer tab render'); }
}

interface Job { id: number; channel: string; tab: TabEvent[]; options: TabSynthOptions; resolve: (w: Uint8Array) => void; reject: (e: Error) => void }

let worker: Worker | null = null;
let workerFailed = false;
let running: Job | null = null;
const waiting = new Map<string, Job>();
let nextId = 1;

export function renderTabWavSync(tab: TabEvent[], options: TabSynthOptions): Uint8Array {
  return encodeWav16(renderTab(tab, options), options.sampleRate);
}

function getWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('../workers/TabSynthWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    workerFailed = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<TabWavReply>) => {
    const job = running;
    if (!job || job.id !== e.data.id) return;
    running = null;
    if ('wav' in e.data) job.resolve(e.data.wav);
    else job.reject(new Error(e.data.error));
    pump();
  };
  worker.onerror = (e) => {
    // the module could not load or crashed: render here instead, from now on
    e.preventDefault();
    worker?.terminate();
    worker = null;
    workerFailed = true;
    const job = running;
    running = null;
    if (job && waiting.has(job.channel)) job.reject(new TabRenderSuperseded());
    else if (job) waiting.set(job.channel, job);
    pump();
  };
  return worker;
}

function pump(): void {
  if (running) return;
  const next = waiting.values().next();
  if (next.done) return;
  const job = next.value;
  waiting.delete(job.channel);
  running = job;
  const w = getWorker();
  if (w) {
    w.postMessage({ id: job.id, tab: job.tab, options: job.options } satisfies TabWavRequest);
    return;
  }
  setTimeout(() => {
    try { job.resolve(renderTabWavSync(job.tab, job.options)); } catch (e) { job.reject(e instanceof Error ? e : new Error(String(e))); }
    running = null;
    pump();
  }, 0);
}

/** Renders `tab` to a 16-bit WAV. Rejects with TabRenderSuperseded when a newer request from the same channel replaced it before it started. */
export function renderTabWav(tab: TabEvent[], options: TabSynthOptions, channel = 'default'): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    waiting.get(channel)?.reject(new TabRenderSuperseded());
    waiting.set(channel, { id: nextId++, channel, tab, options, resolve, reject });
    pump();
  });
}
