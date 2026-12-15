import { Fretboard, type FretboardProps } from './Fretboard';

export function HorizontalFretboard(p: Omit<FretboardProps, 'orientation'>) {
  return <Fretboard {...p} orientation="horizontal" />;
}
