import { useEffect, useRef } from 'react';
import { Camera, CameraOff, Expand, PictureInPicture2 } from 'lucide-react';
import { RESOLUTIONS, listCameras, startCamera, stopCamera, useCamera } from '../video/Webcam';
import { setSettings, useSettings } from '../store/AppStore';
import { Button, Segmented, Select, Slider, Toggle } from './ui';
import { VisionOverlay, VisionPanel } from './VisionPanel';

/** The video itself: mirror and crop (zoom + pan) are CSS transforms, so they cost nothing per frame. */
export function WebcamVideo({ className = '', testId = 'webcam-video', vision = false }: { className?: string; testId?: string; vision?: boolean }) {
  const stream = useCamera((c) => c.stream);
  const cam = useSettings((s) => s.camera);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  const tx = `translate(${cam.panX * (cam.zoom - 1) * 50}%, ${cam.panY * (cam.zoom - 1) * 50}%) scale(${cam.zoom}) scaleX(${cam.mirror ? -1 : 1})`;
  return (
    <div className={`relative overflow-hidden rounded-xl bg-black ${className}`}>
      <div className="h-full w-full" style={{ transform: tx }}>
        <video ref={ref} data-testid={testId} autoPlay playsInline muted className="h-full w-full object-cover" />
        {vision && stream && <VisionOverlay mirror={cam.mirror} />}
      </div>
      {!stream && <div className="absolute inset-0 grid place-items-center text-xs text-zinc-500">Camera off</div>}
    </div>
  );
}

export function WebcamPanel() {
  const c = useCamera((x) => x);
  const cam = useSettings((s) => s.camera);
  const set = (p: Partial<typeof cam>) => setSettings({ camera: { ...cam, ...p } });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { void listCameras(); }, []);
  const pip = async () => {
    const v = box.current?.querySelector('video');
    if (!v) return;
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else await v.requestPictureInPicture?.().catch(() => undefined);
  };
  return (
    <div className="panel grid gap-2 p-3" data-testid="webcam-panel">
      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
        {c.on ? (
          <Button testId="camera-stop" variant="danger" className="!py-1" onClick={() => stopCamera()}><CameraOff size={13} /> Turn camera off</Button>
        ) : (
          <Button testId="camera-start" variant="primary" className="!py-1" disabled={c.starting} onClick={() => void startCamera(cam.deviceId, cam.resolution)}><Camera size={13} /> {c.starting ? 'Opening…' : 'Turn camera on'}</Button>
        )}
        <Select ariaLabel="Camera" className="!w-44 !py-1 !text-xs" value={cam.deviceId} onChange={(v) => { set({ deviceId: v }); if (c.on) void startCamera(v, cam.resolution); }}
          options={[{ value: '', label: 'Default camera' }, ...c.devices.map((d) => ({ value: d.id, label: d.label }))]} />
        <Select ariaLabel="Camera resolution" className="!w-32 !py-1 !text-xs" value={cam.resolution} onChange={(v) => { set({ resolution: v }); if (c.on) void startCamera(cam.deviceId, v); }}
          options={RESOLUTIONS.map((r) => ({ value: r.id, label: r.label }))} />
        <Segmented size="sm" value={cam.layout} onChange={(v) => set({ layout: v })} options={[{ value: 'side', label: 'Side by side' }, { value: 'stacked', label: 'Stacked' }, { value: 'pip', label: 'Corner' }]} />
        <span className="ml-auto flex items-center gap-1">
          <button aria-label="Picture in picture" title="Picture-in-picture window" disabled={!c.on} onClick={() => void pip()} className="rounded p-1 hover:bg-white/10 disabled:opacity-40"><PictureInPicture2 size={15} /></button>
          <button aria-label="Full-screen video" title="Full-screen video" disabled={!c.on} onClick={() => void box.current?.requestFullscreen?.()} className="rounded p-1 hover:bg-white/10 disabled:opacity-40"><Expand size={15} /></button>
        </span>
      </div>
      <div ref={box}><WebcamVideo className="aspect-video w-full" vision /></div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-zinc-400 sm:grid-cols-4">
        <Toggle checked={cam.mirror} onChange={(v) => set({ mirror: v })} label={<span className="text-xs">Mirror</span>} />
        <label className="grid gap-0.5">Crop ×{cam.zoom.toFixed(1)}<Slider ariaLabel="Crop zoom" value={cam.zoom} min={1} max={3} step={0.1} onChange={(v) => set({ zoom: v })} /></label>
        <label className="grid gap-0.5">Left / right<Slider ariaLabel="Crop horizontal position" value={cam.panX} min={-1} max={1} step={0.05} onChange={(v) => set({ panX: v })} /></label>
        <label className="grid gap-0.5">Up / down<Slider ariaLabel="Crop vertical position" value={cam.panY} min={-1} max={1} step={0.05} onChange={(v) => set({ panY: v })} /></label>
      </div>
      {c.on && <p className="text-[11px] text-zinc-500" data-testid="camera-res">Camera delivers {c.width} × {c.height}. Video stays on this device; record it with OBS or your screen recorder.</p>}
      {c.error && <p className="text-[11px] text-rose-300">{c.error}</p>}
      {!c.on && !c.error && <p className="text-[11px] text-zinc-500">The camera only opens when you press the button, and only video is requested.</p>}
      <VisionPanel />
    </div>
  );
}
