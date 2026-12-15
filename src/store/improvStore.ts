import { createStore, useStore } from './createStore';

export const improvStore = createStore({ index: 0, running: false });
export const useImprov = <S,>(sel: (s: { index: number; running: boolean }) => S) => useStore(improvStore, sel);

let timer: ReturnType<typeof setInterval> | null = null;
export function startProgression(bpm: number, beats: number, length: number) {
  stopProgression();
  improvStore.set({ running: true });
  timer = setInterval(() => improvStore.set((s) => ({ index: (s.index + 1) % Math.max(1, length) })), (60 / bpm) * beats * 1000);
}
export function stopProgression() {
  if (timer) clearInterval(timer);
  timer = null;
  improvStore.set({ running: false });
}
