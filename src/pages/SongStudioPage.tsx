import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Cpu, Download, FileAudio, FastForward, HardDriveDownload, Pause, Pencil, Play, RefreshCw, Repeat, Rewind, Scissors, Square, Trash2, Volume2, X } from 'lucide-react';
import { Badge, Button, Panel, Segmented, Select, Slider, Stat } from '../components/ui';
import { Spectrogram, StudioWaveform } from '../components/StudioWaveform';
import { FretboardView } from '../components/FretboardView';
import { AsciiTab } from '../components/AsciiTab';
import { KeyHarmonySuggest } from '../components/KeyHarmonySuggest';
import {
  ACCEPT, canTranscribe, cancelModelDownload, cancelSeparation, checkBackend, choosePreset, clearError, deleteModel, deleteSeparation,
  downloadModel, downloadStem, exportStudioTab, openSong, openStudioTabInEditor, player, retrySeparation, separate, setBackendUrl,
  setCompare, setOptions, setTrack, setTranscribeMode, studioStore, transcribeGuitar, useStudio, type CompareId,
} from '../studio/studioStore';
import { ACTIVE_STATUSES } from '../studio/BackendClient';
import { PRESETS, TRACK_COLOR, TRACK_LABEL } from '../studio/StemMixer';
import { buildRingIndex, soundingAt } from '../guitar/TabTiming';
import { histogramFromNotes } from '../theory/KeyDetector';
import { useSettings, type ActiveNote } from '../store/AppStore';
import type { TabEvent } from '../guitar/TablatureGenerator';

const fmt = (t: number) => `${Math.floor(t / 60)}:${Math.floor(t % 60).toString().padStart(2, '0')}`;
const NO_TAB: TabEvent[] = [];
const mb = (b: number | null | undefined) => (b == null ? '–' : `${(b / 1024 / 1024).toFixed(1)} MB`);

/**
 * AI Song Studio (V3, Milestone 1): open a complete mixed song, separate it into
 * instrument stems with the optional local AI backend, and listen to / compare the
 * estimated guitar stem against the original on one synchronised transport.
 * Generate guitar TAB runs the V2 offline analyser on the guitar stem (or the mix
 * if there is no stem) and lights the fretboard from estimated positions.
 */
export function SongStudioPage() {
  const s = useStudio((x) => x);
  const tuning = useSettings((x) => x.tuning);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState<[number, number] | null>(null);
  const [loopOn, setLoopOn] = useState(false);
  const [vol, setVol] = useState(0.9);
  const [dragOver, setDragOver] = useState(false);
  const [urlDraft, setUrlDraft] = useState(s.backendUrl);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => { if (studioStore.get().backend === 'checking') void checkBackend(); }, []);
  useEffect(() => { player.onEnded = () => setPlaying(false); return () => { player.onEnded = undefined; player.pause(); }; }, []);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => { setTime(player.position()); if (!player.playing) setPlaying(false); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  useEffect(() => { player.setVolume(vol); }, [vol]);
  useEffect(() => { player.setLoop(loopOn ? loop : null); }, [loop, loopOn]);

  const job = s.job;
  const running = !!job && ACTIVE_STATUSES.includes(job.status);
  const model = s.models.find((m) => m.id === s.model);
  const duration = job?.audio?.duration ?? s.song?.duration ?? player.duration ?? 0;
  const seek = (t: number) => { player.seek(t); setTime(Math.max(0, Math.min(t, duration))); };
  const toggle = async () => {
    if (player.playing) { player.pause(); setPlaying(false); return; }
    try { await player.play(); setPlaying(true); } catch (e) { studioStore.set({ error: `Playback failed: ${(e as Error).message}` }); }
  };
  const onFile = (f: File | undefined) => { if (f) { setPlaying(false); setTime(0); setLoop(null); void openSong(f); } };
  const canSeparate = s.backend === 'online' && !!s.song && !!model?.installed && !running && s.upload === null;
  const mode = s.backend === 'online' ? 'Local AI mode' : 'Browser-only mode';
  const tab = s.transcription?.tab ?? NO_TAB;
  const ringIndex = useMemo(() => buildRingIndex(tab), [tab]);
  const byId = useMemo(() => new Map(tab.map((n) => [n.id, n])), [tab]);
  const soundingKey = useMemo(() => soundingAt(ringIndex, time).map((n) => n.id).join(','), [ringIndex, time]);
  const soundingIds = useMemo(() => new Set(soundingKey ? soundingKey.split(',').map(Number) : []), [soundingKey]);
  const sounding = useMemo<ActiveNote[]>(
    () => [...soundingIds].flatMap((id) => byId.get(id) ?? []).map((n) => ({
      id: n.id, midi: n.midi, freq: 0, cents: 0, confidence: n.detectionConfidence ?? 1, start: 0, source: 'live' as const,
      ...(n.confirmed ? { string: n.string, fret: n.fret } : {}),
      velocity: n.velocity,
      estimate: { string: n.string, fret: n.fret, probability: n.positionScore ?? 0.5, alternatives: [] },
    })),
    [soundingIds, byId],
  );
  const keyHist = useMemo(
    () => histogramFromNotes(tab.map((n) => ({ midi: n.midi, weight: Math.max(0.05, n.duration || 0.25) }))),
    [tab],
  );

  return (
    <div className="grid gap-3" data-testid="studio-page"
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); onFile(e.dataTransfer.files?.[0]); }}>
      {/* top toolbar */}
      <div className="panel flex flex-wrap items-center gap-2 p-3" data-testid="studio-toolbar">
        <Button onClick={() => fileInput.current?.click()} testId="studio-open"><FileAudio size={15} /> Open song</Button>
        <input ref={fileInput} type="file" accept={ACCEPT} className="hidden" data-testid="studio-file" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
        <Badge tone={s.backend === 'online' ? 'green' : 'zinc'}><span data-testid="studio-mode">{mode}</span></Badge>
        <div className="w-44"><Select ariaLabel="Separation model" testId="studio-model" value={s.model} onChange={(v) => setOptions({ model: v })}
          options={s.models.length ? s.models.map((m) => ({ value: m.id, label: `${m.id}${m.installed ? '' : ' (not downloaded)'}` })) : [{ value: s.model, label: 'No backend models' }]} /></div>
        <div className="w-36"><Select ariaLabel="Separation quality" testId="studio-quality" value={s.quality} onChange={(v) => setOptions({ quality: v })}
          options={Object.entries(model?.quality ?? { balanced: { label: 'Balanced', detail: '' } }).map(([k, q]) => ({ value: k, label: q.label }))} /></div>
        <div className="w-44"><Select ariaLabel="Processing device" testId="studio-device" value={s.device} onChange={(v) => setOptions({ device: v })}
          options={[{ value: 'auto', label: 'Device: automatic' }, ...s.devices.filter((d) => d.available).map((d) => ({ value: d.id, label: `${d.kind.toUpperCase()}: ${d.name.slice(0, 28)}` }))]} /></div>
        <Button variant="primary" disabled={!canSeparate} onClick={() => void separate()} testId="studio-separate"
          title={!s.song ? 'Open a song first' : s.backend !== 'online' ? 'Start the local AI backend first' : !model?.installed ? 'Download the model first' : 'Separate the instruments'}>
          <Scissors size={15} /> Separate instruments
        </Button>
        {running && <Button variant="danger" onClick={() => void cancelSeparation()} testId="studio-cancel"><X size={15} /> Cancel</Button>}
        {job && (job.status === 'failed' || job.status === 'cancelled') && <Button onClick={() => void retrySeparation()} testId="studio-retry"><RefreshCw size={15} /> Retry</Button>}
        <div className="w-36"><Select ariaLabel="Transcription mode" testId="studio-tab-mode" value={s.transcribeMode} onChange={(v) => setTranscribeMode(v as 'mono' | 'poly' | 'auto')}
          options={[{ value: 'mono', label: 'Lead (single-note)' }, { value: 'poly', label: 'Chords / rhythm' }, { value: 'auto', label: 'Auto (experimental)' }]} /></div>
        <Button variant="primary" disabled={!canTranscribe()} onClick={() => void transcribeGuitar(loopOn && loop ? loop : null)} testId="studio-tab"
          title={s.job?.stats?.guitar_presence === 'absent' ? 'The guitar stem looks empty' : !s.song ? 'Open a song first' : s.job?.status === 'done' ? 'Transcribe the guitar stem' : 'Transcribe the mix (no guitar stem yet)'}>
          Generate guitar TAB
        </Button>
        <span className="ml-auto text-xs text-zinc-400" data-testid="studio-status">
          {s.upload !== null ? `Uploading ${Math.round(s.upload * 100)}%` : job ? `${job.stage}${running && job.status === 'separating' ? ` ${Math.round(job.progress * 100)}%` : ''}` : s.song ? 'Ready' : 'No song'}
        </span>
      </div>
      {(running || s.upload !== null || s.transcribing) && (
        <div className="h-1.5 overflow-hidden rounded bg-ink-800" role="progressbar" aria-valuenow={Math.round((s.transcribing ? s.transcribeProgress : (s.upload ?? job?.progress ?? 0)) * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full bg-emerald-400 transition-[width]" style={{ width: `${(s.transcribing ? s.transcribeProgress : (s.upload ?? job?.progress ?? 0)) * 100}%` }} data-testid={s.transcribing ? 'studio-tab-progress' : 'studio-progress'} />
        </div>
      )}
      {s.error && (
        <div className="flex items-start gap-2 rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-200 ring-1 ring-rose-400/30" data-testid="studio-error">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" /> <span className="flex-1">{s.error}</span>
          <button onClick={clearError} aria-label="Dismiss"><X size={14} /></button>
        </div>
      )}
      {job?.status === 'failed' && job.error && <div className="rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-200 ring-1 ring-rose-400/30" data-testid="studio-job-error">Separation failed: {job.error}</div>}

      <div className="grid gap-3 lg:grid-cols-[280px_minmax(0,1fr)_260px]">
        {/* left panel */}
        <div className="grid content-start gap-3">
          <Panel title="Song" testId="studio-song">
            {!s.song ? (
              <button onClick={() => fileInput.current?.click()} className={`w-full rounded-lg border border-dashed px-3 py-6 text-center text-xs ${dragOver ? 'border-emerald-400 text-emerald-200' : 'border-white/15 text-zinc-400'}`}>
                Drop a song here or click to choose<br />WAV · MP3 · FLAC · M4A · AAC · OGG · AIFF
              </button>
            ) : (
              <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-xs" data-testid="studio-meta">
                <dt className="text-zinc-500">File</dt><dd className="truncate text-zinc-200" title={s.song.name}>{s.song.name}</dd>
                <dt className="text-zinc-500">Size</dt><dd>{mb(s.song.size)}</dd>
                <dt className="text-zinc-500">Duration</dt><dd data-testid="studio-duration">{duration ? fmt(duration) : '–'}</dd>
                <dt className="text-zinc-500">Sample rate</dt><dd>{job?.audio?.samplerate ?? s.song.sampleRate ?? '–'}{(job?.audio?.samplerate ?? s.song.sampleRate) ? ' Hz' : ''}</dd>
                <dt className="text-zinc-500">Channels</dt><dd>{job?.audio?.channels ?? s.song.channels ?? '–'}</dd>
                <dt className="text-zinc-500">Browser decode</dt><dd>{s.song.browserDecodable === null ? 'checking…' : s.song.browserDecodable ? 'yes' : 'no (backend can try)'}</dd>
              </dl>
            )}
          </Panel>
          <BackendPanel urlDraft={urlDraft} setUrlDraft={setUrlDraft} />
        </div>

        {/* main workspace */}
        <div className="grid min-w-0 content-start gap-3">
          <Panel title="Instrument tracks" testId="studio-tracks" right={s.tracks.length > 1 && (
            <div className="flex flex-wrap gap-1" role="group" aria-label="Mixer presets">
              {PRESETS.map((p) => (
                <button key={p.id} data-testid={`preset-${p.id}`} onClick={() => choosePreset(p.id)} disabled={p.id === 'custom'}
                  className={`rounded-md px-2 py-0.5 text-[11px] ring-1 ${s.preset === p.id ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/40' : 'text-zinc-400 ring-white/10 hover:bg-white/5'}`}>{p.label}</button>
              ))}
            </div>
          )}>
            {!s.song && <p className="text-sm text-zinc-500">Open a song to begin. The original recording is kept unchanged; stems are separate files.</p>}
            <div className="grid gap-2">
              {s.tracks.map((t) => {
                const v = s.views[t.name];
                const audible = (s.tracks.some((x) => x.solo) ? t.solo : !t.muted) && t.volume > 0;
                return (
                  <div key={t.name} className="grid grid-cols-[190px_minmax(0,1fr)] items-center gap-2" data-testid={`track-${t.name}`}>
                    <div className="grid gap-1">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="h-2 w-2 rounded-full" style={{ background: TRACK_COLOR[t.name], opacity: audible && playing ? 1 : 0.35 }} />
                        <span className="truncate text-zinc-200">{TRACK_LABEL[t.name]}</span>
                        {s.loadingTracks.includes(t.name) && <span className="text-[10px] text-zinc-500">loading…</span>}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <button data-testid={`mute-${t.name}`} aria-pressed={t.muted} onClick={() => setTrack(t.name, { muted: !t.muted })}
                          className={`rounded px-1.5 text-[10px] font-bold ring-1 ${t.muted ? 'bg-rose-500/30 text-rose-100 ring-rose-400/40' : 'text-zinc-400 ring-white/10'}`}>M</button>
                        <button data-testid={`solo-${t.name}`} aria-pressed={t.solo} onClick={() => setTrack(t.name, { solo: !t.solo })}
                          className={`rounded px-1.5 text-[10px] font-bold ring-1 ${t.solo ? 'bg-amber-400/30 text-amber-100 ring-amber-300/40' : 'text-zinc-400 ring-white/10'}`}>S</button>
                        <input type="range" min={0} max={1.5} step={0.01} value={t.volume} aria-label={`${TRACK_LABEL[t.name]} volume`} className="w-16 accent-emerald-400"
                          onChange={(e) => setTrack(t.name, { volume: Number(e.target.value) })} />
                        <input type="range" min={-1} max={1} step={0.05} value={t.pan} aria-label={`${TRACK_LABEL[t.name]} pan`} className="w-10 accent-sky-400"
                          onChange={(e) => setTrack(t.name, { pan: Number(e.target.value) })} onDoubleClick={() => setTrack(t.name, { pan: 0 })} />
                        {job?.status === 'done' && <button aria-label={`Download ${t.name}`} title="Download WAV" onClick={() => void downloadStem(t.name)} className="text-zinc-400 hover:text-zinc-100"><Download size={13} /></button>}
                      </div>
                    </div>
                    <StudioWaveform label={TRACK_LABEL[t.name]} peaks={v?.peaks ?? null} duration={duration} time={time} color={TRACK_COLOR[t.name]} dim={!audible}
                      selection={loop} onSeek={seek} onSelect={(r) => { setLoop(r); setLoopOn(!!r); }} testId={`wave-${t.name}`} height={t.name === 'guitar' ? 64 : 44} />
                  </div>
                );
              })}
            </div>
          </Panel>
          {s.views.guitar?.spectrogram && (
            <Panel title="Guitar stem spectrogram" testId="studio-spectrogram" right={<Badge tone="amber">AI estimate</Badge>}>
              <Spectrogram {...s.views.guitar.spectrogram} duration={duration} time={time} />
              <p className="mt-1 text-[11px] text-zinc-500">Look for drum hits (vertical lines), vocal formants and bass below ~80 Hz: they show what leaked into the guitar stem.</p>
            </Panel>
          )}
          {(s.transcription || s.transcribing) && (
            <Panel title="Guitar tablature" testId="studio-tab-panel" right={<Badge tone="amber">estimated positions</Badge>}>
              {s.transcribing && <p className="text-xs text-zinc-400" data-testid="studio-tab-status">Transcribing… {Math.round(s.transcribeProgress * 100)}%</p>}
              {s.transcription && (
                <div className="grid gap-2">
                  <p className="text-xs text-zinc-400" data-testid="studio-tab-status">
                    {s.transcription.tab.length} notes from the {s.transcription.sourceStem === 'guitar' ? 'guitar stem' : 'mix (no guitar stem)'} · {s.transcription.engine}
                    {s.transcription.range ? ` · ${fmt(s.transcription.range[0])}–${fmt(s.transcription.range[1])}` : ' · full song'}
                    {s.transcription.presenceWarning ? ' · guitar presence was weak' : ''}
                    . Positions and techniques from audio are estimates, not confirmed fingerings.
                  </p>
                  <FretboardView testId="studio-fretboard" hideLive extraActive={sounding} modeOverride="smart" toolbar={false} />
                  <AsciiTab tab={s.transcription.tab} tuning={tuning} tempo={90} playing={soundingIds} testId="studio-ascii" />
                  {s.transcription.tab.length >= 4 && (
                    <KeyHarmonySuggest histogram={keyHist} sourceLabel="transcribed notes (duration-weighted)" testId="studio-key-suggest" showProgressions={false} />
                  )}
                  <div className="flex flex-wrap gap-1">
                    <Button className="!py-1" onClick={() => openStudioTabInEditor()} testId="studio-open-editor"><Pencil size={12} /> Edit in tab editor</Button>
                    <Button className="!py-1" onClick={() => exportStudioTab('txt')} testId="studio-export-txt">TXT</Button>
                    <Button className="!py-1" onClick={() => exportStudioTab('json')}>JSON</Button>
                    <Button className="!py-1" onClick={() => exportStudioTab('midi')} testId="studio-export-midi">MIDI</Button>
                    <Button className="!py-1" onClick={() => exportStudioTab('musicxml')} testId="studio-export-xml">MusicXML</Button>
                  </div>
                </div>
              )}
            </Panel>
          )}
        </div>

        {/* right panel */}
        <div className="grid content-start gap-3">
          <Panel title="Separation" testId="studio-info">
            {!job ? <p className="text-xs text-zinc-500">No separation yet.</p> : (
              <div className="grid gap-2 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <Stat label="Model" value={job.model} mono={false} />
                  <Stat label="Device" value={job.device.toUpperCase()} />
                  <Stat label="Quality" value={job.quality} mono={false} sub={job.params ? `shifts ${job.params.shifts}, overlap ${job.params.overlap}` : undefined} />
                  <Stat label="Processing" value={job.timings.separate_s != null ? `${job.timings.separate_s.toFixed(1)} s` : '–'}
                    sub={job.timings.realtime_factor != null ? `${job.timings.realtime_factor.toFixed(2)}× song length` : undefined} testId="studio-time" />
                </div>
                {job.stats && (
                  <>
                    <div data-testid="studio-guitar-presence">
                      Guitar in stem: <Badge tone={job.stats.guitar_presence === 'present' ? 'green' : job.stats.guitar_presence === 'weak' ? 'amber' : 'red'}>{job.stats.guitar_presence}</Badge>
                      <span className="ml-1 text-zinc-500">({job.stats.stems.guitar?.relative_db} dB vs mix)</span>
                    </div>
                    {job.stats.guitar_presence !== 'present' && <p className="text-amber-200">Little guitar energy was found. The song may have no guitar, or the model put it in another stem. Nothing will be transcribed from a near-silent stem.</p>}
                    <table className="w-full text-[11px]"><tbody>
                      {Object.entries(job.stats.stems).map(([k, v]) => <tr key={k}><td className="text-zinc-400">{k}</td><td className="text-right font-mono">{v.relative_db} dB</td></tr>)}
                      <tr><td className="text-zinc-400">stems − mix residual</td><td className="text-right font-mono">{job.stats.reconstruction_error_db} dB</td></tr>
                    </tbody></table>
                  </>
                )}
                {job.status === 'done' && <Button variant="ghost" onClick={() => void deleteSeparation()} testId="studio-delete-job"><Trash2 size={13} /> Delete separation files</Button>}
              </div>
            )}
          </Panel>
          <div className="rounded-lg bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-100/90 ring-1 ring-amber-400/20" data-testid="studio-disclaimer">
            Stems are AI estimates, not the original multitrack. Expect some bleed from other instruments and artefacts. All guitars in the song share one guitar stem. Audio stays on this computer.
          </div>
        </div>
      </div>

      {/* bottom transport */}
      <div className="panel sticky bottom-2 z-20 flex flex-wrap items-center gap-2 p-2" data-testid="studio-transport">
        <Button onClick={() => seek(time - 5)} disabled={!s.song} title="Back 5 s"><Rewind size={15} /></Button>
        <Button variant="primary" onClick={() => void toggle()} disabled={!s.song} testId="studio-play">{playing ? <Pause size={15} /> : <Play size={15} />}</Button>
        <Button onClick={() => { player.stop(); setPlaying(false); setTime(player.position()); }} disabled={!s.song} title="Stop" testId="studio-stop"><Square size={15} /></Button>
        <Button onClick={() => seek(time + 5)} disabled={!s.song} title="Forward 5 s"><FastForward size={15} /></Button>
        <span className="font-mono text-sm tabular-nums text-zinc-300" data-testid="studio-time-pos">{fmt(time)} / {fmt(duration)}</span>
        <Button variant={loopOn ? 'primary' : 'default'} disabled={!loop} onClick={() => setLoopOn(!loopOn)} title="Drag across a waveform to choose a loop" testId="studio-loop">
          <Repeat size={15} /> {loop ? `${fmt(loop[0])}–${fmt(loop[1])}` : 'Loop (drag on a waveform)'}
        </Button>
        {s.tracks.length > 1 && (
          <Button onClick={() => choosePreset(s.preset === 'guitar-only' ? 'original' : 'guitar-only')} testId="studio-ab" title="Switch between the original and the guitar stem at the same position">
            A/B: {s.preset === 'guitar-only' ? 'Guitar' : s.preset === 'original' ? 'Original' : 'Custom'}
          </Button>
        )}
        {s.transcription && (
          <Segmented testId="studio-compare" size="sm" value={s.compare} onChange={(v) => setCompare(v as CompareId)}
            options={[
              { value: 'original', label: 'Original' },
              { value: 'guitar', label: 'Guitar' },
              { value: 'tab', label: 'TAB' },
              { value: 'guitar-tab', label: 'Guitar+TAB' },
              { value: 'backing-tab', label: 'Backing+TAB' },
            ]} />
        )}
        <span className="ml-auto inline-flex items-center gap-1 text-xs text-zinc-400"><Volume2 size={14} /><div className="w-24"><Slider value={vol} min={0} max={1} step={0.01} onChange={setVol} ariaLabel="Master volume" /></div></span>
        <span className="text-[11px] text-zinc-500" title="Pitch-preserving slow-down arrives with the practice tools">speed 100%</span>
      </div>
    </div>
  );
}

function BackendPanel({ urlDraft, setUrlDraft }: { urlDraft: string; setUrlDraft: (v: string) => void }) {
  const s = useStudio((x) => x);
  return (
    <Panel title="Local AI backend" testId="studio-backend" right={<Badge tone={s.backend === 'online' ? 'green' : s.backend === 'checking' ? 'blue' : 'zinc'}><span data-testid="studio-backend-state">{s.backend}</span></Badge>}>
      {s.backend === 'offline' && (
        <div className="grid gap-1 text-xs text-zinc-400" data-testid="studio-offline">
          <p>Not running. Everything else in Fretboard Live works without it. To separate songs, start it on this computer:</p>
          <code className="rounded bg-ink-950 px-2 py-1 text-[11px] text-zinc-200">./start.sh   (Windows: .\start.ps1)</code>
          <p>See backend/README.md for setup.</p>
        </div>
      )}
      {s.backend === 'unpaired' && <p className="text-xs text-amber-200">The backend is running but refused this page: {s.backendError}</p>}
      {s.health && <p className="text-[11px] text-zinc-500">v{s.health.version} · Python {s.health.python} · PyTorch {s.health.torch ?? '–'} · FFmpeg {s.health.ffmpeg ? 'yes' : 'no'}</p>}
      {s.devices.map((d) => (
        <div key={d.id} className="mt-1 text-[11px]">
          <span className="inline-flex items-center gap-1 text-zinc-300"><Cpu size={12} /> {d.name}{d.memory_gb ? ` · ${d.memory_gb} GB` : ''}</span>
          {d.warnings.map((w) => <p key={w} className="text-amber-200/90">{w}</p>)}
        </div>
      ))}
      {s.models.map((m) => (
        <div key={m.id} className="mt-2 grid gap-1 rounded-lg bg-ink-900/60 p-2 text-[11px] ring-1 ring-white/5" data-testid={`model-${m.id}`}>
          <div className="flex items-center justify-between gap-1"><span className="font-medium text-zinc-200">{m.name}</span><Badge tone={m.installed ? 'green' : 'zinc'}>{m.installed ? 'ready' : 'not downloaded'}</Badge></div>
          <span className="text-zinc-500">Stems: {m.stems.join(', ')} · {m.license} · {m.installed ? mb(m.size_bytes) : 'download size shown when it starts'}</span>
          <span className="text-zinc-500">{m.notes}</span>
          {m.download?.status === 'downloading' ? (
            <div className="flex items-center gap-2">
              <span className="text-zinc-300">Downloading {mb(m.download.received)}{m.download.total ? ` / ${mb(m.download.total)}` : ''}</span>
              <Button variant="ghost" onClick={() => void cancelModelDownload(m.id)}>Cancel</Button>
            </div>
          ) : m.installed ? (
            <Button variant="ghost" onClick={() => void deleteModel(m.id)} className="justify-start"><Trash2 size={12} /> Delete model</Button>
          ) : (
            <Button onClick={() => void downloadModel(m.id)} testId={`download-${m.id}`}><HardDriveDownload size={13} /> Download from the publisher</Button>
          )}
          {m.download?.status === 'error' && <span className="text-rose-300">Download failed: {m.download.error}</span>}
        </div>
      ))}
      {s.diskFree != null && <p className="mt-1 text-[11px] text-zinc-500">Free disk: {(s.diskFree / 1e9).toFixed(1)} GB</p>}
      <div className="mt-2 flex gap-1">
        <input value={urlDraft} onChange={(e) => setUrlDraft(e.target.value)} aria-label="Backend address" data-testid="studio-backend-url"
          className="min-w-0 flex-1 rounded-md border border-white/10 bg-ink-800 px-2 py-1 text-[11px] text-zinc-200" />
        <Button onClick={() => setBackendUrl(urlDraft)} testId="studio-reconnect"><RefreshCw size={12} /></Button>
      </div>
    </Panel>
  );
}
