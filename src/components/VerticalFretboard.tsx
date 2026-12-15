import { Fretboard, type FretboardProps } from './Fretboard';

export function VerticalFretboard(p: Omit<FretboardProps, 'orientation'>) {
  return <Fretboard {...p} orientation="vertical" />;
}
