import { useEffect, useMemo, useState } from 'react';
import { Fretboard } from './Fretboard';
import { computeMarkers } from '../guitar/FretboardModel';
import { pickModelSettings } from '../hooks/useFretboard';
import { settingsStore, type ActiveNote, type ReleasedNote, type Settings } from '../store/AppStore';
import { CHANNEL, type OverlayMessage } from '../store/OverlayBridge';

/**
 * Chrome-less overlay for OBS / YouTube. It NEVER touches the microphone:
 * it only renders note events received from the main window over BroadcastChannel.
 * URL options: ?overlay=1&bg=transparent|dark|green&orientation=vertical|horizontal&from=0&to=15
 */
export function OverlayView() {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const [settings, setSettings] = useState<Settings>(settingsStore.get());
  const [active, setActive] = useState<ActiveNote[]>([]);
  const [released, setReleased] = useState<(ReleasedNote & { localEnd: number })[]>([]);
  const [connected, setConnected] = useState(false);
  const [now, setNow] = useState(performance.now());
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(CHANNEL);
    ch.onmessage = (e: MessageEvent<OverlayMessage>) => {
      if (e.data?.type !== 'state') return;
      const local = performance.now();
      setSettings(e.data.settings);
      setActive(e.data.active);
      // re-base "released" times onto this window's clock
      setReleased(e.data.released.map((r) => ({ ...r, localEnd: local - (e.data.mainNow - r.end) })));
      setConnected(true);
    };
    ch.postMessage({ type: 'hello' });
    return () => ch.close();
  }, []);

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    const id = setInterval(() => setNow(performance.now()), 80);
    return () => {
      window.removeEventListener('resize', onResize);
      clearInterval(id);
    };
  }, []);

  const ov = settings.overlay;
  const bg = (params.get('bg') as Settings['overlay']['background']) ?? ov.background;
  const orientation = (params.get('orientation') as Settings['orientation']) ?? ov.orientation;
  const from = params.has('from') ? +params.get('from')! : settings.viewRange[0];
  const to = params.has('to') ? +params.get('to')! : settings.viewRange[1];
  const viewRange: [number, number] = [Math.max(0, from), Math.min(settings.fretCount, Math.max(from + 1, to))];
  const vertical = orientation === 'vertical';

  const markers = useMemo(() => {
    const ms = { ...pickModelSettings(settings), viewRange, showScale: ov.showScale && settings.showScale, showChord: ov.showScale && settings.showChord };
    return computeMarkers({ s: ms, active, released: released.map((r) => ({ ...r, end: r.localEnd })), now });
  }, [settings, active, released, now, ov.showScale, viewRange[0], viewRange[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  const background = bg === 'green' ? '#00b140' : bg === 'dark' ? '#0b0c0e' : 'transparent';
  useEffect(() => {
    document.body.style.background = background;
  }, [background]);

  // Fill the window: neck length follows the long side of the window
  const length = vertical ? Math.max(400, (size.h / Math.max(1, size.w)) * 340) : Math.max(600, (size.w / Math.max(1, size.h)) * 300);

  return (
    <div className="flex h-screen w-screen items-center justify-center overflow-hidden" style={{ background }} data-testid="overlay-root">
      <Fretboard
        orientation={orientation}
        leftHanded={settings.leftHanded}
        tuning={settings.tuning}
        capo={settings.capo}
        viewRange={viewRange}
        spacing={settings.spacing}
        theme={bg === 'transparent' ? settings.theme : settings.theme}
        colors={settings.colors}
        markers={markers}
        markerScale={settings.markerScale}
        fontScale={ov.textScale}
        showFretNumbers={ov.showFretNumbers}
        length={length}
        transparent={bg === 'transparent'}
        className="h-full w-full"
        title="Fretboard Live overlay"
      />
      {!connected && (
        <div className="pointer-events-none fixed bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-[11px] text-zinc-300">
          Waiting for Fretboard Live… open the main app in this browser and start listening.
        </div>
      )}
    </div>
  );
}
