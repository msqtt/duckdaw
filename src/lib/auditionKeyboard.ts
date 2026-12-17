import { midiToNoteName } from './noteUtils';

export const AUDITION_OCTAVES = 2;

const WHITE_PITCH_CLASSES = [0, 2, 4, 5, 7, 9, 11];
const BLACK_KEYS: { pitchClass: number; afterWhite: number }[] = [
  { pitchClass: 1, afterWhite: 0 },
  { pitchClass: 3, afterWhite: 1 },
  { pitchClass: 6, afterWhite: 3 },
  { pitchClass: 8, afterWhite: 4 },
  { pitchClass: 10, afterWhite: 5 },
];

export interface AuditionKey {
  midi: number;
  note: string;
  isBlack: boolean;
  label?: string;
  afterWhiteIndex?: number;
}

export interface AuditionKeyboardLayout {
  white: AuditionKey[];
  black: AuditionKey[];
  startMidi: number;
  endMidi: number;
  label: string;
}

export function auditionStartMidi(baseOctave: number): number {
  return (baseOctave + 1) * 12;
}

export function buildAuditionKeyboard(baseOctave: number, octaves = AUDITION_OCTAVES): AuditionKeyboardLayout {
  const startMidi = auditionStartMidi(baseOctave);
  const white: AuditionKey[] = [];
  const black: AuditionKey[] = [];
  for (let octave = 0; octave < octaves; octave++) {
    for (const pitchClass of WHITE_PITCH_CLASSES) {
      const midi = startMidi + octave * 12 + pitchClass;
      const note = midiToNoteName(midi);
      white.push({
        midi,
        note,
        isBlack: false,
        label: pitchClass === 0 ? note : undefined,
      });
    }
    for (const key of BLACK_KEYS) {
      const midi = startMidi + octave * 12 + key.pitchClass;
      black.push({
        midi,
        note: midiToNoteName(midi),
        isBlack: true,
        afterWhiteIndex: octave * 7 + key.afterWhite,
      });
    }
  }
  const endMidi = startMidi + octaves * 12 - 1;
  return {
    white,
    black,
    startMidi,
    endMidi,
    label: `${midiToNoteName(startMidi)}–${midiToNoteName(endMidi)}`,
  };
}
