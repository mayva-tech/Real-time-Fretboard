import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Pencil, Play, Circle, Trash2 } from 'lucide-react';
import { liveMicWouldHearSpeakers, liveStore, setSettings, useLive, useSettings } from '../store/AppStore';
import { playingAt, toAsciiTab, toJson, toMidiFile, toMusicXml } from '../guitar/TablatureGenerator';
import { buildRingIndex } from '../guitar/TabTiming';
import { renderTabWav } from '../analysis/TabSynthClient';
import { analysisStore, openLiveTab } from '../analysis/analysisStore';
import { positionsForMidi } from '../guitar/FretboardMapper';
import { controller } from '../store/LiveController';
import { Badge, Button, Panel } from './ui';
import { AsciiTab } from './AsciiTab';
import { download } from '../utils/download';

function loadAudio(el: HTMLAudioElement, url: string, onEnded: () => void): void {
  el.src = url;
  el.onended = onEnded;
}

export function TabView() {
  const tab = useLive((l) => l.tab);
  const recording = useLive((l) => l.recording);
  const micLive = useLive((l) => l.listening && l.source === 'live');
  const s = useSettings((x) => x);
  const [tempo, setTempo] = useState(90);
  const [sel, setSel] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  // glowing numbers: the note being played back, or (live) the notes sounding now
  const [playbackIds, setPlaybackIds] = useState<Set<number>>(() => new Set());
  const active = useLive((l) => l.activeNotes);
  const glowing = useMemo(() => (playing ? playbackIds : new Set(active.map((n) => n.id))), [playing, playbackIds, active]);
  const ascii = useMemo(() => toAsciiTab(tab, s.tuning, { tempo }), [tab, s.tuning, tempo]);
  const selected = tab.find((t) => t.id === sel) ?? null;
  const alts = selected ? positionsForMidi(selected.midi, s) : [];

  // Play back: the tab is rendered with its techniques (bends, vibrato, slides, legato, harmonics, palm mutes)
  // and played through an audio element, so it never feeds the note detector
  const player = useRef<HTMLAudioElement | null>(null);
  // bumped by stop/unmount so a render that finishes afterwards never starts playing
  const playSeq = useRef(0);
  const stop = () => { playSeq.current++; player.current?.pause(); setPlaying(false); setPlaybackIds(new Set()); };
  useEffect(() => () => { playSeq.current++; player.current?.pause(); if (player.current?.src) URL.revokeObjectURL(player.current.src); }, []);
  const play = async () => {
    if (!tab.length) return;
    // played to the speakers: never while the microphone is live (it would be detected again)
    if (liveMicWouldHearSpeakers()) return;
    const seq = ++playSeq.current;
    const t0 = tab[0].start;
    const shifted = tab.map((e) => ({ ...e, start: e.start - t0, duration: e.duration || 0.4 }));
    setPlaying(true);
    let wav: Uint8Array;
    try {
      wav = await renderTabWav(shifted, { sampleRate: 48000, a4: s.a4 }, 'live');
    } catch {
      if (seq === playSeq.current) stop();
      return;
    }
    if (seq !== playSeq.current) return;
    if (liveMicWouldHearSpeakers()) { stop(); return; }
    if (player.current?.src) URL.revokeObjectURL(player.current.src);
    const el = player.current ?? new Audio();
    player.current = el;
    loadAudio(el, URL.createObjectURL(new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' })), stop);
    await el.play().catch(() => stop());
    // notes glow while they sound (chord notes together), with the synth's ring model
    const rings = buildRingIndex(shifted);
    const tick = () => {
      if (!player.current || player.current.paused) return;
      const byId = playingAt(rings, player.current.currentTime);
      setPlaybackIds((prev) => (prev.size === byId.size && [...byId].every((x) => prev.has(x)) ? prev : byId));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const confirmed = tab.length > 0 && tab.every((t) => t.confirmed || t.edited);

  return (
    <Panel
      title="Live tablature (experimental)"
      testId="tab-view"
      right={<Badge tone={confirmed ? 'blue' : 'amber'}>{tab.length === 0 ? 'empty' : confirmed ? 'confirmed / edited' : 'estimated positions'}</Badge>}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <Button className="!py-1" onClick={() => liveStore.set({ recording: !recording })} title="Record detected notes into the tab">
          <Circle size={12} className={recording ? 'fill-rose-500 text-rose-500' : ''} /> {recording ? 'Recording' : 'Paused'}
        </Button>
        <Button testId="tab-playback" className="!py-1" disabled={!tab.length || (!playing && micLive)} onClick={() => (playing ? stop() : void play())}>{playing ? <><Pause size={12} /> Stop</> : <><Play size={12} /> Play back</>}</Button>
        <label className="flex items-center gap-1 text-zinc-400">Tempo <input type="number" min={30} max={240} value={tempo} onChange={(e) => setTempo(+e.target.value || 90)} className="w-14 rounded bg-ink-900 px-1 py-0.5" /> BPM</label>
        <span className="ml-auto flex flex-wrap gap-1">
          <Button className="!py-1" disabled={!tab.length} onClick={() => download('fretboard-live-tab.txt', ascii, 'text/plain')}><Download size={12} />TXT</Button>
          <Button className="!py-1" disabled={!tab.length} onClick={() => download('fretboard-live-tab.json', toJson(tab, s.tuning, tempo), 'application/json')}><Download size={12} />JSON</Button>
          <Button className="!py-1" disabled={!tab.length} onClick={() => download('fretboard-live.mid', toMidiFile(tab, tempo, s.tuning.length) as Uint8Array<ArrayBuffer>, 'audio/midi')}><Download size={12} />MIDI</Button>
          <Button className="!py-1" disabled={!tab.length} onClick={() => download('fretboard-live.musicxml', toMusicXml(tab, s.tuning, tempo), 'application/vnd.recordare.musicxml+xml')}><Download size={12} />MusicXML</Button>
          <Button className="!py-1" disabled={!tab.length} title="Open in the tablature editor (undo/redo, print)" onClick={() => { openLiveTab(); analysisStore.set({ tempo }); setSettings({ page: 'analyze' }); }}><Pencil size={12} />Edit</Button>
          <Button className="!py-1" variant="ghost" disabled={!tab.length} onClick={() => liveStore.set({ tab: [], tabStart: null })}><Trash2 size={12} /></Button>
        </span>
      </div>
      <AsciiTab tab={tab} tuning={s.tuning} tempo={tempo} playing={glowing} testId="tab-ascii" className="max-h-52" />
      {tab.length > 0 && (
        <div className="mt-2">
          <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">Note sequence — click to correct a position</div>
          <div className="scrollbar-thin flex max-h-24 flex-wrap gap-1 overflow-auto">
            {tab.slice(-60).map((t) => (
              <button key={t.id} onClick={() => setSel(t.id === sel ? null : t.id)}
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] ring-1 ${t.id === sel ? 'bg-sky-500/30 ring-sky-400' : t.confirmed ? 'bg-ink-800 text-zinc-100 ring-white/20' : t.edited ? 'bg-ink-800 text-sky-200 ring-sky-400/30' : `bg-ink-900 italic text-zinc-400 ring-white/5${t.refined ? ' underline decoration-dotted' : ''}`}`} title={t.refined ? 'Position revised by the notes that followed' : undefined}>
                {s.tuning.length - t.string}/{t.fret}
              </button>
            ))}
          </div>
          {selected && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
              Move to:
              {alts.map((a) => (
                <button key={`${a.string}:${a.fret}`} onClick={() => controller.correctPosition(selected.id, a.string, a.fret)}
                  className={`rounded px-2 py-0.5 font-mono ring-1 ${a.string === selected.string ? 'bg-emerald-500/20 ring-emerald-400/40 text-emerald-200' : 'ring-white/10 hover:bg-white/5'}`}>
                  string {s.tuning.length - a.string}, fret {a.fret}
                </button>
              ))}
            </div>
          )}
          <p className="mt-2 text-[11px] text-zinc-500">Italic = estimated from audio (dotted underline = revised by the notes that followed) · bright = confirmed by per-string MIDI · blue = corrected by you. Corrections also teach the position estimate (stored on this device only; reset in Settings).</p>
        </div>
      )}
    </Panel>
  );
}
