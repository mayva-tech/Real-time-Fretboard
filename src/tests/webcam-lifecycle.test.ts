import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cameraStore, startCamera, stopCamera } from '../video/Webcam';

class FakeTrack extends EventTarget {
  readyState: 'live' | 'ended' = 'live';
  stop() { this.readyState = 'ended'; }
  getSettings() { return { width: 1280, height: 720 }; }
}
const tracks: FakeTrack[] = [];
let queue: { resolve: (s: unknown) => void; track: FakeTrack }[] = [];
const fakeStream = (t: FakeTrack) => ({ getTracks: () => [t], getVideoTracks: () => [t] });
const live = () => tracks.filter((t) => t.readyState === 'live');

describe('webcam start/stop never leaks a stream (KI-08)', () => {
  beforeEach(() => {
    tracks.length = 0; queue = [];
    stopCamera();
    vi.stubGlobal('navigator', {
      mediaDevices: {
        enumerateDevices: async () => [],
        getUserMedia: () => new Promise((resolve) => { const track = new FakeTrack(); tracks.push(track); queue.push({ resolve, track }); }),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([['in order', [0, 1]], ['out of order', [1, 0]]])('two quick camera switches resolved %s: exactly one live stream, the newest', async (_, order) => {
    const a = startCamera('cam-a', '720p');
    const b = startCamera('cam-b', '720p');
    for (const i of order as number[]) queue[i].resolve(fakeStream(queue[i].track));
    await Promise.all([a, b]);
    expect(live()).toHaveLength(1);
    expect(live()[0]).toBe(queue[1].track);
    expect(cameraStore.get().stream?.getTracks()[0]).toBe(queue[1].track);
  });

  it('Stop while the camera is opening: the late stream is stopped and the camera stays off', async () => {
    const a = startCamera('cam-a', '720p');
    stopCamera();
    queue[0].resolve(fakeStream(queue[0].track));
    await a;
    expect(live()).toHaveLength(0);
    expect(cameraStore.get().stream).toBeNull();
    expect(cameraStore.get().on).toBe(false);
  });

  it("an old stream's 'ended' event does not switch off the current camera", async () => {
    const a = startCamera('cam-a', '720p');
    queue[0].resolve(fakeStream(queue[0].track));
    await a;
    const b = startCamera('cam-b', '720p');
    queue[1].resolve(fakeStream(queue[1].track));
    await b;
    queue[0].track.dispatchEvent(new Event('ended'));
    expect(cameraStore.get().on).toBe(true);
    expect(cameraStore.get().stream?.getTracks()[0]).toBe(queue[1].track);
  });
});
