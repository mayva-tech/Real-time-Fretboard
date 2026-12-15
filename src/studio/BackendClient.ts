/**
 * Client for the optional local AI backend (backend/, FastAPI on 127.0.0.1:8765).
 * The browser app never depends on it: every call can fail and callers show the
 * browser-only mode instead.
 */
export const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8765';

export interface BackendHealth {
  status: string; version: string; api: string; python: string; torch: string | null; ffmpeg: boolean; pairing: boolean;
  capabilities: { separation: boolean; transcription: boolean };
}
export interface QualityInfo { label: string; detail: string }
export interface ModelInfo {
  id: string; name: string; family: string; version: string; url: string; sha256_prefix: string; stems: string[];
  has_guitar_stem: boolean; license: string; license_url: string; source_url: string; samplerate: number; notes: string;
  installed: boolean; size_bytes: number | null; sha256: string | null; downloaded_at: string | null;
  download: { status: 'idle' | 'downloading' | 'done' | 'error' | 'cancelled'; received: number; total: number | null; error: string | null } | null;
  quality: Record<string, QualityInfo>;
}
export interface DeviceInfo { id: string; kind: 'cpu' | 'cuda' | 'mps'; name: string; available: boolean; memory_gb: number | null; warnings: string[] }
export type JobStatus = 'queued' | 'decoding' | 'loading_model' | 'separating' | 'writing' | 'done' | 'failed' | 'cancelled';
export interface StemInfo { name: string; samplerate: number; channels: number; frames: number; peak: number; subtype: string; size_bytes: number }
export interface JobInfo {
  id: string; filename: string; format: string; size_bytes: number; model: string; quality: string; device: string;
  status: JobStatus; stage: string; progress: number; error: string | null; created: number; updated: number;
  audio: { format: string; samplerate: number; channels: number; frames: number; duration: number; size_bytes: number; decoder: string } | null;
  stems: StemInfo[];
  timings: Partial<Record<'decode_s' | 'load_model_s' | 'separate_s' | 'write_s' | 'realtime_factor', number>>;
  stats: { mix_rms_db: number; stems: Record<string, { rms_db: number; relative_db: number }>; reconstruction_error_db: number; guitar_presence: 'present' | 'weak' | 'absent' | null } | null;
  params: { quality: string; shifts: number; overlap: number; model_samplerate: number } | null;
}
export interface StemView {
  name: string; samplerate: number; duration: number; peaks: number[];
  spectrogram?: { frames: number; bins: number; fmin: number; fmax: number; db_range: number; data: number[] };
}
export const ACTIVE_STATUSES: JobStatus[] = ['queued', 'decoding', 'loading_model', 'separating', 'writing'];

export class BackendError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

/** Parse a chunk of a text/event-stream. Returns complete events and the unparsed rest. */
export function parseSSE(buffer: string): { events: { event: string; data: string }[]; rest: string } {
  const events: { event: string; data: string }[] = [];
  const blocks = buffer.replace(/\r\n/g, '\n').split('\n\n');
  const rest = blocks.pop() ?? '';
  for (const b of blocks) {
    let event = 'message';
    const data: string[] = [];
    for (const line of b.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length) events.push({ event, data: data.join('\n') });
  }
  return { events, rest };
}

type Fetch = typeof fetch;

export class BackendClient {
  readonly base: string;
  private token: string | null;
  private readonly fetcher: Fetch;

  constructor(base = DEFAULT_BACKEND_URL, opts: { token?: string | null; fetch?: Fetch } = {}) {
    this.base = base.replace(/\/+$/, '');
    this.token = opts.token ?? null;
    this.fetcher = opts.fetch ?? ((...a) => fetch(...a));
  }

  get paired(): boolean { return this.token !== null; }
  setToken(t: string | null): void { this.token = t; }

  private url(p: string): string { return `${this.base}/api/v1${p}`; }

  async health(timeoutMs = 2500): Promise<BackendHealth> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await this.fetcher(this.url('/health'), { signal: ctl.signal });
      if (!r.ok) throw new BackendError(`Backend answered ${r.status}`, r.status);
      return (await r.json()) as BackendHealth;
    } finally { clearTimeout(t); }
  }

  /** Ask the backend for its session token (works only from an allowed origin). */
  async pair(): Promise<void> {
    const r = await this.fetcher(this.url('/session'));
    if (!r.ok) throw new BackendError(await detail(r, 'Pairing refused'), r.status);
    this.token = ((await r.json()) as { token: string }).token;
  }

  private async req(p: string, init: RequestInit = {}, retry = true): Promise<Response> {
    if (!this.token) await this.pair();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.token}`);
    const r = await this.fetcher(this.url(p), { ...init, headers });
    if (r.status === 401 && retry) { this.token = null; return this.req(p, init, false); } // backend restarted: new token
    if (!r.ok) throw new BackendError(await detail(r, `Request failed (${r.status})`), r.status);
    return r;
  }
  private async json<T>(p: string, init?: RequestInit): Promise<T> { return (await (await this.req(p, init)).json()) as T; }

  models() { return this.json<{ models: ModelInfo[]; disk_free_bytes: number; models_dir: string }>('/models'); }
  devices() { return this.json<{ devices: DeviceInfo[]; default: string }>('/devices'); }
  downloadModel(id: string) { return this.json<{ status: string }>(`/models/${encodeURIComponent(id)}/download`, { method: 'POST' }); }
  cancelModelDownload(id: string) { return this.json<unknown>(`/models/${encodeURIComponent(id)}/download`, { method: 'DELETE' }); }
  deleteModel(id: string) { return this.json<unknown>(`/models/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  job(id: string) { return this.json<JobInfo>(`/jobs/${encodeURIComponent(id)}`); }
  cancelJob(id: string) { return this.json<JobInfo>(`/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  view(id: string, stem: string) { return this.json<StemView>(`/jobs/${encodeURIComponent(id)}/stems/${encodeURIComponent(stem)}/view`); }
  async stem(id: string, stem: string): Promise<Blob> { return (await this.req(`/jobs/${encodeURIComponent(id)}/stems/${encodeURIComponent(stem)}`)).blob(); }

  createJob(file: Blob, name: string, o: { model: string; quality: string; device: string }, onUpload?: (p: number) => void): Promise<JobInfo> {
    const form = new FormData();
    form.append('file', file, name);
    form.append('model', o.model);
    form.append('quality', o.quality);
    form.append('device', o.device);
    if (typeof XMLHttpRequest === 'undefined' || !onUpload) return this.json<JobInfo>('/jobs', { method: 'POST', body: form });
    // XHR only for upload progress (fetch cannot report it)
    const send = (): Promise<JobInfo> => new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', this.url('/jobs'));
      x.setRequestHeader('Authorization', `Bearer ${this.token}`);
      x.upload.onprogress = (e) => { if (e.lengthComputable) onUpload(e.loaded / e.total); };
      x.onerror = () => reject(new BackendError('Upload failed: the backend is not reachable.', 0));
      x.onload = () => {
        let body: { detail?: string } & Partial<JobInfo> = {};
        try { body = JSON.parse(x.responseText); } catch { /* not JSON */ }
        if (x.status >= 200 && x.status < 300) resolve(body as JobInfo);
        else reject(new BackendError(typeof body.detail === 'string' ? body.detail : `Upload failed (${x.status})`, x.status));
      };
      x.send(form);
    });
    return (this.token ? Promise.resolve() : this.pair()).then(send);
  }

  /** Follow a job by Server-Sent Events until it ends; falls back to polling. */
  async follow(id: string, onJob: (j: JobInfo) => void, signal?: AbortSignal): Promise<JobInfo> {
    let last: JobInfo | null = null;
    try {
      const r = await this.req(`/jobs/${encodeURIComponent(id)}/events`, { signal });
      const reader = r.body?.getReader();
      if (reader) {
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const parsed = parseSSE(buf + dec.decode(value, { stream: true }));
          buf = parsed.rest;
          for (const e of parsed.events) if (e.event === 'job') { last = JSON.parse(e.data) as JobInfo; onJob(last); }
        }
      }
    } catch (e) {
      if (signal?.aborted) throw e;
    }
    while (!last || ACTIVE_STATUSES.includes(last.status)) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      if (last) await new Promise((r) => setTimeout(r, 1000));
      last = await this.job(id);
      onJob(last);
    }
    return last;
  }
}

async function detail(r: Response, fallback: string): Promise<string> {
  try { const j = (await r.json()) as { detail?: unknown }; return typeof j.detail === 'string' ? j.detail : fallback; } catch { return fallback; }
}
