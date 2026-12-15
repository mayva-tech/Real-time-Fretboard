import { useEffect, useMemo, useRef, useState } from 'react';
import { Fretboard } from './Fretboard';
import { computeMarkers } from '../guitar/FretboardModel';
import { pickModelSettings } from '../hooks/useFretboard';
import { settingsStore, type ActiveNote, type ReleasedNote, type Settings } from '../store/AppStore';
import { CHANNEL } from '../store/OverlayBridge';
import { OverlayReceiver, type LinkStatus, type OverlayWire, type StateMessage } from '../store/OverlayProtocol';
import { detectChords } from '../theory/ChordEngine';
import { getScale } from '../theory/ScaleEngine';
import { KEY_NAMES } from '../theory/NoteUtils';

/**
 * Chrome-less overlay for OBS / YouTube (Phase 8, §31). It NEVER touches the microphone:
 * it renders note events received from the main window over BroadcastChannel, or
 * over the optional local WebSocket bridge (for an OBS Browser Source).
 *
 * URL options: ?overlay=1 &bg=transparent|dark|green &orientation=vertical|horizontal
 * &from=0&to=15 &delay=120 (ms) &ws=ws://localhost:8787 (or ws=auto when served by the bridge)
 * &session=<id> (follow one app tab) &controls=0 (hide status text)
 */
export function OverlayView() {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const [settings, setSettings] = useState<Settings>(settingsStore.get());
  const [active, setActive] = useState<ActiveNote[]>([]);
  const [released, setReleased] = useState<(ReleasedNote & { localEnd: number })[]>([]);
  const [status, setStatus] = useState<LinkStatus>('waiting');
  const [others, setOthers] = useState(0);
  const [wsState, setWsState] = useState<'off' | 'connecting' | 'open' | 'closed'>('off');
  const [now, setNow] = useState(performance.now());
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const receiver = useRef(new OverlayReceiver(params.get('session')));
  const queue = useRef<{ at: number; m: StateMessage | 'clear' }[]>([]);
  const delayRef = useRef(params.has('delay') ? Math.max(0, +params.get('delay')!) : 0);

  useEffect(() => {
    const overlayId = Math.random().toString(36).slice(2, 10);
    const handle = (m: OverlayWire) => {
      const r = receiver.current.receive(m, performance.now());
      setStatus(receiver.current.status);
      setOthers(receiver.current.others.size);
      if (r) queue.current.push({ at: performance.now() + delayRef.current, m: r });
    };
    let ch: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel(CHANNEL);
      ch.onmessage = (e: MessageEvent<OverlayWire>) => handle(e.data);
      ch.postMessage({ type: 'hello', overlay: overlayId });
    }
    // keep announcing this overlay so the app can show how many overlays are connected
    const helloTimer = setInterval(() => {
      ch?.postMessage({ type: 'hello', overlay: overlayId });
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'hello', overlay: overlayId }));
    }, 5000);
    // optional WebSocket bridge, with automatic reconnection
    let ws: WebSocket | null = null;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    const wsParam = params.get('ws');
    const wsUrl = wsParam === 'auto' ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` : wsParam;
    const connect = () => {
      if (!wsUrl || closed) return;
      setWsState('connecting');
      ws = new WebSocket(wsUrl);
      ws.onopen = () => { retry = 0; setWsState('open'); ws?.send(JSON.stringify({ type: 'hello', overlay: overlayId })); };
      ws.onmessage = (e) => { try { handle(JSON.parse(String(e.data))); } catch { /* ignore */ } };
      ws.onclose = () => { setWsState('closed'); if (!closed) timer = setTimeout(connect, Math.min(10_000, 1000 * 2 ** retry++)); };
    };
    connect();
    return () => { closed = true; clearInterval(helloTimer); ch?.close(); if (timer) clearTimeout(timer); ws?.close(); };
  }, [params]);

  // apply queued states (visual delay), detect a silent app (heartbeat timeout) and clear stale notes
  useEffect(() => {
    const id = setInterval(() => {
      const t = performance.now();
      if (receiver.current.tick(t) === 'clear') {
        queue.current.push({ at: t, m: 'clear' });
        setStatus(receiver.current.status);
        setOthers(0);
      }
      while (queue.current.length && queue.current[0].at <= t) {
        const { m } = queue.current.shift()!;
        if (m === 'clear') { setActive([]); setReleased([]); continue; }
        if (!params.has('delay')) delayRef.current = Math.max(0, m.settings.overlay?.delayMs ?? 0);
        const local = performance.now();
        setSettings(m.settings);
        setActive(m.active);
        // re-base "released" times onto this window's clock
        setReleased(m.released.map((r) => ({ ...r, localEnd: local - (m.mainNow - r.end) })));
      }
      setNow(t);
    }, 40);
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => { clearInterval(id); window.removeEventListener('resize', onResize); };
  }, [params]);

  const ov = { ...settingsStore.get().overlay, ...settings.overlay };
  const bg = (params.get('bg') as Settings['overlay']['background']) ?? ov.background;
  const orientation = (params.get('orientation') as Settings['orientation']) ?? ov.orientation;
  const baseRange = ov.fretRange ?? settings.viewRange;
  const from = params.has('from') ? +params.get('from')! : baseRange[0];
  const to = params.has('to') ? +params.get('to')! : baseRange[1];
  const viewRange: [number, number] = [Math.max(0, from), Math.min(settings.fretCount, Math.max(from + 1, to))];
  const vertical = orientation === 'vertical';
  const hideStatus = params.get('controls') === '0' || ov.hideStatus;

  const markers = useMemo(() => {
    const ms = { ...pickModelSettings(settings), viewRange, showScale: ov.showScale && settings.showScale, showChord: ov.showScale && settings.showChord, showRecent: ov.trails && settings.showRecent };
    return computeMarkers({ s: ms, active, released: released.map((r) => ({ ...r, end: r.localEnd })), now });
  }, [settings, active, released, now, ov.showScale, ov.trails, viewRange[0], viewRange[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  const chordName = useMemo(() => (active.length >= 2 ? detectChords(active.map((a) => a.midi), false, 1)[0]?.symbol ?? null : null), [active]);
  const background = bg === 'green' ? '#00b140' : bg === 'dark' ? '#0b0c0e' : 'transparent';
  useEffect(() => {
    document.body.style.background = background;
  }, [background]);

  // Fill the window: neck length follows the long side of the window
  const length = vertical ? Math.max(400, (size.h / Math.max(1, size.w)) * 340) : Math.max(600, (size.w / Math.max(1, size.h)) * 300);

  return (
    <div className="relative flex h-screen w-screen items-center justify-center overflow-hidden" style={{ background }} data-testid="overlay-root" data-status={status} data-ws={wsState}
      onDoubleClick={() => (document.fullscreenElement ? void document.exitFullscreen() : void document.documentElement.requestFullscreen?.())}>
      <Fretboard
        orientation={orientation}
        leftHanded={settings.leftHanded}
        tuning={settings.tuning}
        capo={settings.capo}
        viewRange={viewRange}
        spacing={settings.spacing}
        theme={settings.theme}
        colors={settings.colors}
        markers={markers}
        markerScale={settings.markerScale * (ov.noteScale ?? 1)}
        fontScale={ov.textScale}
        showFretNumbers={ov.showFretNumbers}
        length={length}
        transparent={bg === 'transparent'}
        className="h-full w-full"
        title="Fretboard Live overlay"
      />
      {ov.showChordName && (
        <div className="pointer-events-none absolute left-3 top-3 rounded-lg bg-black/55 px-3 py-1.5 font-semibold text-white" style={{ fontSize: `${14 * ov.textScale}px` }} data-testid="overlay-indicator">
          {KEY_NAMES[settings.keyPc]} {getScale(settings.scaleId, settings.customScale).label}{chordName ? <span className="ml-2 text-sky-300">{chordName}</span> : null}
        </div>
      )}
      {!hideStatus && status !== 'connected' && (
        <div className="pointer-events-none fixed bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-[11px] text-zinc-300" data-testid="overlay-status">
          {status === 'waiting' ? 'Waiting for Fretboard Live… open the main app in this browser (or connect the bridge) and start listening.' : 'Disconnected from Fretboard Live — notes cleared. Reconnects automatically.'}
          {wsState !== 'off' && ` · bridge ${wsState}`}
        </div>
      )}
      {!hideStatus && others > 0 && (
        <div className="pointer-events-none fixed bottom-2 right-2 rounded bg-amber-500/70 px-2 py-1 text-[11px] text-black">
          {others} other Fretboard Live tab{others > 1 ? 's are' : ' is'} open — this overlay follows the first one. Add &amp;session=… to pick one.
        </div>
      )}
    </div>
  );
}
