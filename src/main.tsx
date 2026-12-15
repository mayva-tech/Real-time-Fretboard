import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { registerServiceWorker } from './pwa/registerSW';

const isOverlay = new URLSearchParams(location.search).has('overlay') || location.hash.startsWith('#/overlay');

async function boot() {
  const root = createRoot(document.getElementById('root')!);
  if (isOverlay) {
    // The overlay bundle never imports the audio engine, so it cannot open the microphone.
    const { OverlayView } = await import('./components/OverlayView');
    document.body.classList.add('overlay');
    root.render(<StrictMode><OverlayView /></StrictMode>);
  } else {
    const { default: App } = await import('./App');
    root.render(<StrictMode><App /></StrictMode>);
  }
}
void boot();
registerServiceWorker();
