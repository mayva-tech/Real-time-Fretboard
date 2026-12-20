import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileAudio, Pause, Play, Printer, Redo2, Repeat, ScanSearch, Sparkles, Trash2, Undo2, Wand2 } from 'lucide-react';
import { FretboardView } from '../components/FretboardView';
import { KeyHarmonySuggest } from '../components/KeyHarmonySuggest';
import { AsciiTab } from '../components/AsciiTab';
import { Badge, Button, Panel, Segmented, Select, Slider } from '../components/ui';
import { analysisStore, canReview, editTab, loadRecording, openLiveTab, redoTab, renderTabAudio, runAnalysis, runHarmony, runTabReview, undoTab, useAnalysis } from '../analysis/analysisStore';
import { buildRingIndex, soundingAt } from '../analysis/TabSynth';
import { liveMicWouldHearSpeakers, settingsHandSpan, useLive, useSettings, type ActiveNote } from '../store/AppStore';
import { tabPlayability } from '../guitar/Playability';
import { positionsForMidi } from '../guitar/FretboardMapper';
import { techniquesEstimated, toAsciiTab, toJson, toMidiFile, toMusicXml, toPrintableHtml, type TabEvent } from '../guitar/TablatureGenerator';
import { download, printHtml } from '../utils/download';
import { midiToNoteName } from '../utils/FrequencyUtils';
import { CHORD_BY_ID } from '../theory/ChordEngine';
import { KEY_NAMES } from '../theory/NoteUtils';
import { histogramFromNotes } from '../theory/KeyDetector';

const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const ARTICULATIONS = ['picked', 'hammer-on', 'pull-off', 'slide', 'bend', 'vibrato', 'palm-mute', 'harmonic'];

/**
 * Recording analysis (Phase 7, §29–30): a local file is decoded, analysed by the
 * same detector as live mode (faster than real time), and shown as waveform,
 * piano roll, synchronised fretboard and editable tablature.
 */
export function AnalysisPage() {
  const a = useAnalysis((x) => x);
  const micLive = useLive((l) => l.listening && l.source === 'live');
  const audio = useRef<HTMLAudioElement>(null);
  const tabAudio = useRef<HTMLAudioElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState<[number, number] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [win, setWin] = useState(10);
  // what to hear: the recording, the generated tab played back, or both together
  const [listenSel, setListen] = useState<'recording' | 'tab' | 'both'>('recording');
  const listen = a.url ? listenSel : 'tab';
  const [recVol, setRecVol] = useState(1);
  const [tabVol, setTabVol] = useState(0.8);
  const loopRef = useRef(loop);
  useEffect(() => { loopRef.current = loop; }, [loop]);
  const listenRef = useRef(listen);
  useEffect(() => { listenRef.current = listen; }, [listen]);
  const master = useCallback(() => (listenRef.current === 'tab' ? tabAudio.current : audio.current), []);

  // render the tab as audio when it is needed and the tab changed (debounced while editing)
  const needTab = listen !== 'recording' && a.tab.length > 0;
  useEffect(() => {
    if (!needTab) return;
    const id = setTimeout(() => void renderTabAudio(), 250);
    return () => clearTimeout(id);
  }, [needTab, a.tab]);

  // playback clock: requestAnimationFrame while playing, A–B loop, tab audio kept in step with the recording
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const el = master();
      if (el) {
        const l = loopRef.current;
        if (l && el.currentTime >= l[1]) { el.currentTime = l[0]; if (tabAudio.current && el !== tabAudio.current) tabAudio.current.currentTime = l[0]; }
        const t = tabAudio.current;
        if (listenRef.current === 'both' && t && el !== t && Math.abs(t.currentTime - el.currentTime) > 0.05) t.currentTime = el.currentTime;
        setTime(el.currentTime);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, master]);
  useEffect(() => {
    for (const el of [audio.current, tabAudio.current]) if (el) { el.playbackRate = rate; (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true; }
  }, [rate, a.url, a.tabAudio?.url]);
  useEffect(() => { if (audio.current) audio.current.volume = recVol; }, [recVol, a.url]);
  useEffect(() => { if (tabAudio.current) tabAudio.current.volume = tabVol; }, [tabVol, a.tabAudio?.url]);

  const seek = useCallback((t: number) => {
    const st = analysisStore.get();
    const x = Math.max(0, Math.min(t, st.duration || Infinity));
    for (const el of [audio.current, tabAudio.current]) if (el && el.readyState > 0) el.currentTime = x;
    setTime(x);
  }, []);
  const pauseAll = () => { audio.current?.pause(); tabAudio.current?.pause(); setPlaying(false); };
  const playAll = async (from: number) => {
    if (liveMicWouldHearSpeakers()) return; // tab/recording through speakers would be re-detected (KI-56)
    const els = listen === 'both' ? [audio.current, tabAudio.current] : [master()];
    for (const el of els) if (el) el.currentTime = from;
    await Promise.all(els.map((el) => el?.play().catch(() => undefined)));
    setPlaying(els.some((el) => el && !el.paused));
  };
  const toggle = async () => {
    if (playing) pauseAll();
    else if (!liveMicWouldHearSpeakers()) await playAll(time);
  };
  const changeListen = (v: 'recording' | 'tab' | 'both') => { pauseAll(); setListen(v); };
  // "Play tab" in the tablature panel: switch to the tab alone and start as soon as its audio is ready
  const pendingTabPlay = useRef(false);
  const playTab = () => {
    if (playing) { pauseAll(); return; }
    if (liveMicWouldHearSpeakers()) return;
    setListen('tab');
    listenRef.current = 'tab';
    const st = analysisStore.get();
    const el = tabAudio.current;
    if (st.tabAudio?.tab === st.tab && el && el.readyState > 0) {
      el.currentTime = time;
      void el.play().then(() => setPlaying(true)).catch(() => undefined);
    } else { pendingTabPlay.current = true; void renderTabAudio(); }
  };
  // a re-rendered tab (after an edit or a review) reloads its element: carry on from the same place
  const onTabLoaded = () => {
    const el = tabAudio.current;
    if (!el) return;
    el.currentTime = time;
    el.playbackRate = rate;
    el.volume = tabVol;
    if (pendingTabPlay.current) {
      pendingTabPlay.current = false;
      if (liveMicWouldHearSpeakers()) return;
      void el.play().then(() => setPlaying(true)).catch(() => undefined);
      return;
    }
    if (playing && listen !== 'recording' && !liveMicWouldHearSpeakers()) void el.play().catch(() => undefined);
  };
  const shownDuration = a.duration || a.tab.reduce((m, n) => Math.max(m, n.start + n.duration), 0);

  const notes = a.tab;
  // One ring model (the one the tab synth plays) drives the fretboard, the table rows and the ASCII glow.
  const ringIndex = useMemo(() => buildRingIndex(notes), [notes]);
  const byId = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);
  // a string key changes only when the set of ringing notes changes, so dependants skip most frames
  const soundingKey = useMemo(() => soundingAt(ringIndex, time).map((n) => n.id).join(','), [ringIndex, time]);
  const soundingIds = useMemo(() => new Set(soundingKey ? soundingKey.split(',').map(Number) : []), [soundingKey]);
  const sounding = useMemo<ActiveNote[]>(
    () =>
      [...soundingIds].flatMap((id) => byId.get(id) ?? []).map((n) => ({
        id: n.id,
        midi: n.midi,
        freq: 0,
        cents: 0,
        confidence: n.detectionConfidence ?? 1,
        start: 0,
        source: 'live' as const,
        // string/fret on an ActiveNote means "exact" (drawn as confirmed); only MIDI-confirmed tab notes qualify.
        ...(n.confirmed ? { string: n.string, fret: n.fret } : {}),
        velocity: n.velocity,
        estimate: { string: n.string, fret: n.fret, probability: n.positionScore ?? 0.5, alternatives: [] },
      })),
    [soundingIds, byId],
  );
  const keyHist = useMemo(
    () => histogramFromNotes(notes.map((n) => ({ midi: n.midi, weight: Math.max(0.05, n.duration || 0.25) }))),
    [notes],
  );

  return (
    <div className="grid gap-4" data-testid="analysis-page">
      <Panel title="Recording analysis" testId="analysis-load" right={a.result && <Badge tone="blue">{a.result.notes.length} notes · analysed at {a.result.speed.toFixed(0)}× real time</Badge>}>
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-sm text-zinc-200 ring-1 ring-white/10 hover:bg-white/5">
            <FileAudio size={15} /> {a.name && a.url ? 'Open another recording' : 'Open a recording (WAV, MP3, FLAC, M4A…)'}
            <input data-testid="analysis-file" type="file" accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) { setTime(0); setPlaying(false); setLoop(null); void loadRecording(f, f.name); } e.target.value = ''; }} />
          </label>
          <Button onClick={() => { setTime(0); openLiveTab(); }} title="Edit and export the tab recorded on the Live page">Edit the live tab</Button>
          {a.name && <span className="text-zinc-300">{a.name}{a.duration ? ` · ${fmt(a.duration)}` : ''}</span>}
          {a.url && a.peaks && (
            <span className="ml-auto flex items-center gap-2">
              <Segmented size="sm" value={a.mode} onChange={(v) => analysisStore.set({ mode: v })}
                options={[{ value: 'mono', label: 'Single notes' }, { value: 'auto', label: 'Auto (exp.)' }, { value: 'poly', label: 'Chords (exp.)' }]} />
              <Button testId="analysis-run" variant="primary" disabled={a.analyzing} onClick={() => void runAnalysis()}>
                <Wand2 size={14} /> {a.analyzing ? `Analysing ${Math.round(a.progress * 100)}%` : a.result ? 'Analyse again' : 'Analyse'}
              </Button>
            </span>
          )}
        </div>
        {a.error && <p className="mt-2 text-xs text-rose-300">{a.error}</p>}
        <p className="mt-2 text-[11px] text-zinc-500">Everything runs on this device. Notes come from the same detector as live mode; string and fret positions are estimates and can be corrected below. Uses the tuning, capo and detection profile from Settings.</p>
      </Panel>

      {(a.url || notes.length > 0) && (
        <Panel title="Playback" testId="analysis-player">
          {a.url && <audio ref={audio} src={a.url} preload="auto" onEnded={() => { if (listen !== 'tab') setPlaying(false); }} />}
          {a.tabAudio && <audio ref={tabAudio} src={a.tabAudio.url} preload="auto" data-testid="tab-audio" onLoadedMetadata={onTabLoaded} onEnded={() => { if (listen === 'tab') setPlaying(false); }} />}
          <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
            <Button testId="analysis-play" variant={playing ? 'default' : 'primary'} className="!py-1" disabled={(!playing && micLive) || (listen !== 'recording' && !a.tabAudio)} onClick={() => void toggle()}>{playing ? <><Pause size={13} /> Pause</> : <><Play size={13} /> Play</>}</Button>
            <span className="font-mono text-zinc-300" data-testid="analysis-time">{fmt(time)} / {fmt(shownDuration)}</span>
            {notes.length > 0 && (
              <Segmented size="sm" testId="analysis-listen" value={listen} onChange={changeListen}
                options={a.url ? [{ value: 'recording', label: 'Recording' }, { value: 'tab', label: 'Tab' }, { value: 'both', label: 'Both' }] : [{ value: 'tab', label: 'Tab' }]} />
            )}
            {listen === 'both' && <>
              <label className="flex w-36 items-center gap-2">Rec.<Slider ariaLabel="Recording volume" value={recVol} min={0} max={1} step={0.05} onChange={setRecVol} /></label>
              <label className="flex w-36 items-center gap-2">Tab<Slider ariaLabel="Tab volume" value={tabVol} min={0} max={1} step={0.05} onChange={setTabVol} /></label>
            </>}
            <label className="flex w-48 items-center gap-2">Speed ×{rate.toFixed(2)}<Slider ariaLabel="Playback speed" value={rate} min={0.25} max={1.5} step={0.05} onChange={setRate} /></label>
            <span className="inline-flex items-center gap-1"><Repeat size={12} /> {loop ? `${fmt(loop[0])}–${fmt(loop[1])}` : 'drag on the waveform to loop a section'}</span>
            {loop && <Button className="!py-0.5" onClick={() => setLoop(null)}>Clear loop</Button>}
          </div>
          {notes.length > 0 && <ReviewBar />}
          {a.peaks && <Waveform peaks={a.peaks} duration={a.duration} time={time} loop={loop} onSeek={seek} onLoop={(l) => { setLoop(l); seek(l[0]); }} />}
          {a.result && <PianoRoll notes={notes} time={time} win={win} duration={a.duration} selected={selected} onSelect={(n) => { setSelected(n.id); seek(n.start); }} />}
          {a.result && (
            <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-500">
              Piano roll window <Segmented size="sm" value={win} onChange={setWin} options={[{ value: 5, label: '5 s' }, { value: 10, label: '10 s' }, { value: 30, label: '30 s' }, { value: 0, label: 'All' }]} />
            </div>
          )}
          {a.result && <ChordRows time={time} onSeek={seek} />}
        </Panel>
      )}

      {notes.length > 0 && (
        <FretboardView testId="analysis-fretboard" hideLive extraActive={sounding} modeOverride="smart" toolbar={false} />
      )}

      {notes.length > 0 && (
        <KeyHarmonySuggest
          histogram={keyHist}
          sourceLabel="analysed notes (duration-weighted)"
          testId="analysis-key-suggest"
        />
      )}

      {notes.length > 0 && (
        <TabEditor
          time={time}
          playing={playing}
          tabPlaying={playing && listen === 'tab'}
          onPlayTab={playTab}
          selected={selected}
          soundingIds={soundingIds}
          onSelect={(id) => {
            setSelected(id);
            const n = notes.find((x) => x.id === id);
            if (n) seek(n.start);
          }}
        />
      )}
    </div>
  );
}

function Waveform({ peaks, duration, time, loop, onSeek, onLoop }: { peaks: Float32Array; duration: number; time: number; loop: [number, number] | null; onSeek: (t: number) => void; onLoop: (l: [number, number]) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x0: number; t0: number } | null>(null);
  const [sel, setSel] = useState<[number, number] | null>(null);
  const cols = peaks.length / 2;
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const g = c.getContext('2d');
    if (!g) return;
    c.width = cols; c.height = 120;
    g.clearRect(0, 0, cols, 120);
    g.fillStyle = '#2bf08a';
    let max = 1e-6;
    for (let i = 0; i < peaks.length; i++) max = Math.max(max, Math.abs(peaks[i]));
    for (let x = 0; x < cols; x++) {
      const lo = peaks[x * 2] / max, hi = peaks[x * 2 + 1] / max;
      g.fillRect(x, 60 - hi * 56, 1, Math.max(1, (hi - lo) * 56));
    }
  }, [peaks, cols]);
  const tAt = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration;
  };
  const show = sel ?? loop;
  return (
    <div className="relative h-24 cursor-crosshair select-none overflow-hidden rounded-lg bg-ink-950 ring-1 ring-white/10" data-testid="waveform"
      onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x0: e.clientX, t0: tAt(e) }; }}
      onPointerMove={(e) => { if (drag.current && Math.abs(e.clientX - drag.current.x0) > 4) { const t = tAt(e); setSel([Math.min(t, drag.current.t0), Math.max(t, drag.current.t0)]); } }}
      onPointerUp={(e) => {
        const d = drag.current; drag.current = null;
        if (!d) return;
        if (sel && sel[1] - sel[0] > 0.2) onLoop(sel); else onSeek(tAt(e));
        setSel(null);
      }}>
      <canvas ref={canvas} className="absolute inset-0 h-full w-full opacity-80" />
      {show && <div className="absolute top-0 h-full bg-sky-400/20 ring-1 ring-sky-400/50" style={{ left: `${(show[0] / duration) * 100}%`, width: `${((show[1] - show[0]) / duration) * 100}%` }} />}
      <div className="pointer-events-none absolute top-0 h-full w-0.5 bg-white" style={{ left: `${(time / Math.max(1e-3, duration)) * 100}%` }} />
    </div>
  );
}

function PianoRoll({ notes, time, win, duration, selected, onSelect }: { notes: TabEvent[]; time: number; win: number; duration: number; selected: number | null; onSelect: (n: TabEvent) => void }) {
  const lo = Math.min(...notes.map((n) => n.midi)) - 1, hi = Math.max(...notes.map((n) => n.midi)) + 1;
  const span = win > 0 ? Math.min(win, Math.max(1, duration)) : Math.max(1, duration);
  // autoscroll: keep the playhead in the first third of the window
  const t0 = win > 0 ? Math.max(0, Math.min(Math.max(0, duration - span), time - span / 3)) : 0;
  const W = 1000, H = Math.max(80, (hi - lo + 1) * 7);
  const x = (t: number) => ((t - t0) / span) * W;
  const y = (m: number) => H - ((m - lo + 0.5) / (hi - lo + 1)) * H;
  const rowH = H / (hi - lo + 1);
  const visible = notes.filter((n) => n.start + n.duration >= t0 && n.start <= t0 + span);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-2 h-40 w-full rounded-lg bg-ink-950 ring-1 ring-white/10" data-testid="piano-roll">
      {Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((m) => m % 12 === 0).map((m) => (
        <g key={m}><line x1={0} x2={W} y1={y(m) + rowH / 2} y2={y(m) + rowH / 2} stroke="#ffffff14" /><text x={4} y={y(m) + rowH / 2 - 2} fontSize={9} fill="#71717a">{midiToNoteName(m)}</text></g>
      ))}
      {visible.map((n) => (
        <rect key={n.id} data-testid="roll-note" x={x(n.start)} y={y(n.midi) - rowH / 2} width={Math.max(2, x(n.start + Math.max(0.05, n.duration)) - x(n.start))} height={Math.max(2, rowH - 1)} rx={1.5}
          fill={n.id === selected ? '#38bdf8' : n.start <= time && n.start + n.duration > time ? '#2bf08a' : n.edited ? '#93c5fd' : '#a1a1aa'}
          opacity={0.45 + 0.55 * (n.detectionConfidence ?? 1)} onClick={() => onSelect(n)} style={{ cursor: 'pointer' }}>
          <title>{`${midiToNoteName(n.midi)} · ${n.start.toFixed(2)} s · string ${6 - n.string} fret ${n.fret}`}</title>
        </rect>
      ))}
      <line x1={x(time)} x2={x(time)} y1={0} y2={H} stroke="#fff" strokeWidth={1.5} />
    </svg>
  );
}

function ChordRows({ time, onSeek }: { time: number; onSeek: (t: number) => void }) {
  const result = useAnalysis((x) => x.result);
  const harmony = useAnalysis((x) => x.harmony);
  const duration = useAnalysis((x) => x.duration);
  const [busy, setBusy] = useState(false);
  const chords = result?.chords ?? [];
  const D = Math.max(1, duration);
  return (
    <div className="mt-2 grid gap-1 text-[11px] text-zinc-400">
      <div className="flex items-center gap-2">
        <span className="w-28 shrink-0">Chords played</span>
        <div className="relative h-6 flex-1 overflow-hidden rounded bg-ink-950 ring-1 ring-white/10" data-testid="analysis-chords">
          {chords.map((c, i) => (
            <button key={i} onClick={() => onSeek(c.start)} title={`${c.midis.map((m) => midiToNoteName(m)).join(' ')}${c.shape ? ` · shape ${c.shape.map((f) => (f === null ? 'x' : f)).join('')}` : ' · no playable shape'}`}
              className={`absolute top-0 h-full overflow-hidden px-1 text-left font-semibold ${c.start <= time && c.end > time ? 'bg-sky-500/40 text-white' : 'bg-sky-500/10 text-sky-200'}`}
              style={{ left: `${(c.start / D) * 100}%`, width: `${Math.max(0.5, ((c.end - c.start) / D) * 100)}%` }}>{c.symbol ?? '?'}</button>
          ))}
          {!chords.length && <span className="px-2 leading-6 text-zinc-600">{analysisStore.get().mode === 'mono' ? 'single-note analysis: use Chords or Auto to find chords' : 'none found'}</span>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="w-28 shrink-0">Harmony (exp.)</span>
        <div className="relative h-6 flex-1 overflow-hidden rounded bg-ink-950 ring-1 ring-white/10">
          {harmony.map((c, i) => {
            const end = i + 1 < harmony.length ? harmony[i + 1].t : D;
            return <span key={i} className={`absolute top-0 h-full overflow-hidden border-r border-ink-950 px-1 leading-6 ${c.t <= time && end > time ? 'bg-amber-500/30 text-white' : 'bg-amber-500/10 text-amber-200'}`}
              style={{ left: `${(c.t / D) * 100}%`, width: `${((end - c.t) / D) * 100}%` }}>{KEY_NAMES[c.rootPc]}{CHORD_BY_ID[c.typeId]?.suffix}</span>;
          })}
          {!harmony.length && <button className="px-2 leading-6 text-amber-200/80 hover:underline" disabled={busy} onClick={async () => { setBusy(true); await runHarmony(); setBusy(false); }}>
            <Sparkles size={11} className="mr-1 inline" />{busy ? 'estimating…' : 'estimate the harmony of the whole recording (major/minor triads)'}
          </button>}
        </div>
      </div>
    </div>
  );
}

function ReviewBar() {
  const reviewing = useAnalysis((x) => x.reviewing);
  const progress = useAnalysis((x) => x.reviewProgress);
  const review = useAnalysis((x) => x.review);
  const hasRecording = useAnalysis((x) => !!x.url && !!x.peaks);
  const sum = review?.passes.reduce((acc, p) => ({ pitch: acc.pitch + p.pitch, octave: acc.octave + p.octave, removed: acc.removed + p.removed, length: acc.length + p.length }), { pitch: 0, octave: 0, removed: 0, length: 0 });
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-zinc-400" data-testid="tab-review">
      <Button testId="tab-review-run" className="!py-1" disabled={reviewing || !hasRecording || !canReview()} onClick={() => void runTabReview()}
        title="Compare the tab with the recording and correct pitches, extra notes and lengths until they agree">
        <ScanSearch size={13} /> {reviewing ? `Reviewing ${Math.round(progress * 100)}%` : 'Review tab against recording'}
      </Button>
      {review && sum && (
        <span data-testid="tab-review-result">
          {review.passes.length} pass{review.passes.length === 1 ? '' : 'es'}: {sum.octave} octave and {sum.pitch} semitone fix{sum.octave + sum.pitch === 1 ? '' : 'es'}, {sum.removed} extra note{sum.removed === 1 ? '' : 's'} removed, {sum.length} length{sum.length === 1 ? '' : 's'} adjusted · recording agrees with {Math.round(review.before * 100)}% → {Math.round(review.after * 100)}% of notes{sum.octave + sum.pitch + sum.removed + sum.length > 0 ? ' (Undo reverts the review)' : ''}
        </span>
      )}
      {!review && <span className="text-zinc-500">Listen to <b>Tab</b> alone to hear whether it sounds playable, or <b>Both</b> to hear it against the recording; the review corrects notes the recording does not support (heuristic).</span>}
    </div>
  );
}

const NO_GLOW = new Set<number>();

function TabEditor({ time, playing, tabPlaying, onPlayTab, selected, soundingIds, onSelect }: { time: number; playing: boolean; tabPlaying: boolean; onPlayTab: () => void; selected: number | null; soundingIds: Set<number>; onSelect: (id: number) => void }) {
  const tab = useAnalysis((x) => x.tab);
  const tempo = useAnalysis((x) => x.tempo);
  const canUndo = useAnalysis((x) => x.canUndo);
  const canRedo = useAnalysis((x) => x.canRedo);
  const name = useAnalysis((x) => x.name);
  const s = useSettings((x) => x);
  const micLive = useLive((l) => l.listening && l.source === 'live');
  const ascii = useMemo(() => toAsciiTab(tab, s.tuning, { tempo }), [tab, s.tuning, tempo]);
  // autoscroll target: the latest ringing note, else the last onset at or before `time`
  const current = useMemo(() => {
    let c: TabEvent | null = null;
    for (const n of tab) if (soundingIds.has(n.id) || (soundingIds.size === 0 && n.start <= time)) c = n;
    return c;
  }, [tab, time, soundingIds]);
  const glowing = playing ? soundingIds : NO_GLOW;
  const list = useRef<HTMLDivElement>(null);
  // autoscroll the note table to the note being played
  useEffect(() => {
    const row = current && list.current?.querySelector<HTMLElement>(`[data-note="${current.id}"]`);
    if (row && list.current) list.current.scrollTop = row.offsetTop - list.current.clientHeight / 3;
  }, [current]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undoTab(); }
      else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) { e.preventDefault(); redoTab(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const base = (name ?? 'transcription').replace(/\.[^.]+$/, '');
  const estimated = tab.some((t) => !t.confirmed && !t.edited);
  const sel = tab.find((t) => t.id === selected) ?? null;
  const span = settingsHandSpan(s);
  const play = useMemo(() => (span ? tabPlayability(tab, span, s.capo) : null), [tab, span?.maxStretch, span?.shiftSec, s.capo]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Panel title="Tablature editor" testId="tab-editor" right={<Badge tone={estimated ? 'amber' : 'blue'}>{estimated ? 'estimated positions' : 'confirmed / edited'}</Badge>}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
        <Button testId="tab-play" variant={tabPlaying ? 'default' : 'primary'} className="!py-1" disabled={!tabPlaying && micLive} onClick={onPlayTab} title={micLive && !tabPlaying ? 'Stop listening first — tab audio would be picked up by the microphone' : 'Play the generated tab (from the playback position)'}>{tabPlaying ? <><Pause size={12} /> Pause tab</> : <><Play size={12} /> Play tab</>}</Button>
        <Button testId="tab-undo" className="!py-1" disabled={!canUndo} onClick={undoTab} title="Undo (Ctrl+Z)"><Undo2 size={12} /> Undo</Button>
        <Button testId="tab-redo" className="!py-1" disabled={!canRedo} onClick={redoTab} title="Redo (Ctrl+Y)"><Redo2 size={12} /> Redo</Button>
        <label className="flex items-center gap-1">Tempo <input aria-label="Tab tempo" type="number" min={30} max={260} value={tempo} onChange={(e) => analysisStore.set({ tempo: +e.target.value || 90 })} className="w-14 rounded bg-ink-900 px-1 py-0.5" /> BPM</label>
        <span className="ml-auto flex flex-wrap gap-1">
          <Button className="!py-1" onClick={() => download(`${base}.txt`, ascii, 'text/plain')}><Download size={12} />TXT</Button>
          <Button className="!py-1" onClick={() => download(`${base}.json`, toJson(tab, s.tuning, tempo), 'application/json')}><Download size={12} />JSON</Button>
          <Button className="!py-1" onClick={() => download(`${base}.mid`, toMidiFile(tab, tempo, s.tuning.length) as Uint8Array<ArrayBuffer>, 'audio/midi')}><Download size={12} />MIDI</Button>
          <Button testId="export-musicxml" className="!py-1" onClick={() => download(`${base}.musicxml`, toMusicXml(tab, s.tuning, tempo, base), 'application/vnd.recordare.musicxml+xml')}><Download size={12} />MusicXML</Button>
          <Button className="!py-1" onClick={() => printHtml(toPrintableHtml(ascii, base, `${tab.length} notes · ${tempo} BPM · ${estimated ? 'string/fret positions estimated from audio' : 'positions confirmed or edited'}${techniquesEstimated(tab) ? ' · techniques estimated from audio' : ''}`))}><Printer size={12} />Print</Button>
        </span>
      </div>
      <AsciiTab tab={tab} tuning={s.tuning} tempo={tempo} playing={glowing} testId="analysis-tab" className="max-h-56" />
      {play && tab.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs" data-testid="tab-playability">
          {play.outOfReach.size === 0 && play.stretches === 0
            ? <span className="text-emerald-300">Playable: nearby fretted notes stay within a {span!.maxStretch}-fret hand span (open strings exempt).</span>
            : <>
              <span className="text-amber-300" data-testid="tab-out-of-reach">
                {play.outOfReach.size} note{play.outOfReach.size === 1 ? '' : 's'} out of reach of the hand position{play.stretches ? ` · ${play.stretches} stretch${play.stretches === 1 ? '' : 'es'} over ${span!.maxStretch} frets` : ''}
              </span>
              <span className="text-zinc-500">Out-of-reach notes (amber in the table) have no fingering near their neighbours, so they are often wrong notes from other instruments or octave errors.</span>
              {play.outOfReach.size > 0 && <Button testId="tab-remove-out-of-reach" className="!py-0.5" variant="ghost" onClick={() => editTab({ kind: 'replace', events: tab.filter((t) => !play.outOfReach.has(t.id)) })}><Trash2 size={12} /> Remove out-of-reach notes</Button>}
            </>}
        </div>
      )}
      {sel && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400" data-testid="tab-correct">
          {midiToNoteName(sel.midi)} at {sel.start.toFixed(2)} s — move to:
          {positionsForMidi(sel.midi, s).map((p) => (
            <button key={`${p.string}:${p.fret}`} onClick={() => editTab({ kind: 'move', id: sel.id, string: p.string, fret: p.fret })}
              className={`rounded px-2 py-0.5 font-mono ring-1 ${p.string === sel.string ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/40' : 'ring-white/10 hover:bg-white/5'}`}>
              {s.tuning.length - p.string}/{p.fret}
            </button>
          ))}
          <Select ariaLabel="Articulation" className="!w-32 !py-0.5 !text-xs" value={sel.articulation ?? 'picked'} onChange={(v) => editTab({ kind: 'articulation', id: sel.id, articulation: v })}
            options={ARTICULATIONS.map((x) => ({ value: x, label: x }))} />
          <Button className="!py-0.5" variant="ghost" onClick={() => editTab({ kind: 'delete', id: sel.id })}><Trash2 size={12} /> Delete</Button>
        </div>
      )}
      <div ref={list} className="scrollbar-thin relative mt-2 max-h-64 overflow-auto rounded-lg ring-1 ring-white/5">
        <table className="w-full text-left font-mono text-[11px]" data-testid="tab-table">
          <thead className="sticky top-0 bg-ink-900 text-zinc-500"><tr>
            <th className="px-2 py-1">time</th><th>note</th><th>string/fret</th><th>position</th><th>articulation</th><th>velocity</th><th>detection</th><th>source</th>
          </tr></thead>
          <tbody>
            {tab.map((n) => (
              <tr key={n.id} data-note={n.id} data-sounding={soundingIds.has(n.id) ? '1' : undefined} onClick={() => onSelect(n.id)}
                data-reach={play?.outOfReach.has(n.id) ? 'out' : undefined}
                className={`cursor-pointer border-t border-white/5 ${n.id === selected ? 'bg-sky-500/20' : soundingIds.has(n.id) ? 'bg-emerald-500/25' : play?.outOfReach.has(n.id) ? 'bg-amber-500/10 text-amber-200 hover:bg-amber-500/20' : 'hover:bg-white/5'}`}>
                <td className="px-2 py-0.5">{n.start.toFixed(2)}</td>
                <td>{midiToNoteName(n.midi)}</td>
                <td>{s.tuning.length - n.string}/{n.fret}</td>
                <td className={n.confirmed ? 'text-zinc-100' : n.edited ? 'text-sky-300' : 'italic text-zinc-400'}>{n.confirmed ? 'MIDI' : n.edited ? 'edited' : `est. ${n.positionScore !== undefined ? Math.round(n.positionScore * 100) + '%' : ''}`}{n.reviewed && <span className="ml-1 not-italic text-violet-300" data-reviewed={n.reviewed}>· reviewed ({n.reviewed})</span>}</td>
                <td className={n.articulationEdited ? 'text-sky-300' : n.articulationEstimated ? 'italic text-zinc-400' : undefined} data-articulation-source={n.articulationEdited ? 'user' : n.articulationEstimated ? 'estimated' : undefined}
                  title={n.articulationEstimated ? 'Technique inferred from the audio: an estimate' : undefined}>{n.articulation ?? 'picked'}{n.articulationEstimated ? ' (est.)' : ''}</td>
                <td>{n.velocity !== undefined ? `${Math.round(n.velocity * 100)}${n.velocityEstimated ? ' (est.)' : ''}` : '—'}</td>
                <td>{n.detectionConfidence !== undefined ? n.detectionConfidence.toFixed(2) : '—'}</td>
                <td>{n.source ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">Click a note to select it, jump there and correct its string/fret or articulation. Position % and detection are heuristic scores, not probabilities. Velocity from audio is estimated from the signal level, and techniques marked (est.) are inferred from the audio, not certain. {micLive && <span data-testid="tab-play-blocked"> Stop listening before playing the tab — speaker audio would be picked up by the microphone.</span>}</p>
    </Panel>
  );
}
