import { describe, expect, it } from 'vitest';
import {
  applySwingToNotes,
  beatToBarBeatMapped,
  beatsToSecondsBetweenMapped,
  beatsToSecondsMapped,
  bpmAtBeat,
  formatMappedBarsBeats,
  isPitchInKey,
  normalizeKeySignature,
  normalizeSwing,
  normalizeTempoEvents,
  normalizeTimeSignatureEvents,
  parseMappedPositionInput,
  secondsToBeatsMapped,
  swingBeat,
  timeSignatureAtBeat,
} from './timing';

describe('timing maps', () => {
  it('normalizes legacy defaults and dedupes events', () => {
    expect(normalizeTempoEvents([], 120)).toEqual([{ beat: 0, bpm: 120 }]);
    expect(normalizeTempoEvents([{ beat: 16, bpm: 140 }, { beat: 16, bpm: 150 }], 120)).toEqual([
      { beat: 0, bpm: 150 },
      { beat: 16, bpm: 150 },
    ]);
    expect(normalizeTimeSignatureEvents([], [4, 4])).toEqual([{ beat: 0, numerator: 4, denominator: 4 }]);
  });

  it('integrates piecewise tempo changes for beats and seconds', () => {
    const tempo = [{ beat: 0, bpm: 120 }, { beat: 8, bpm: 60 }];
    expect(bpmAtBeat(tempo, 7)).toBe(120);
    expect(bpmAtBeat(tempo, 8)).toBe(60);
    expect(beatsToSecondsMapped(tempo, 8)).toBe(4);
    expect(beatsToSecondsMapped(tempo, 12)).toBe(8);
    expect(beatsToSecondsBetweenMapped(tempo, 8, 12)).toBe(4);
    expect(secondsToBeatsMapped(tempo, 8)).toBeCloseTo(12);
  });

  it('maps bars across meter changes', () => {
    const meters = normalizeTimeSignatureEvents([
      { beat: 0, numerator: 4, denominator: 4 },
      { beat: 16, numerator: 6, denominator: 8 },
    ]);
    expect(timeSignatureAtBeat(meters, 15)).toEqual([4, 4]);
    expect(timeSignatureAtBeat(meters, 16)).toEqual([6, 8]);
    expect(beatToBarBeatMapped(meters, 0)).toEqual({ bar: 1, beat: 1, sixteenths: 0 });
    expect(formatMappedBarsBeats(meters, 16)).toBe('5:1:0');
    expect(formatMappedBarsBeats(meters, 19)).toBe('6:1:0');
    expect(parseMappedPositionInput('6:1', meters)).toBe(19);
  });
});

describe('swing and key signatures', () => {
  it('shifts off-beats deterministically and keeps on-beats fixed', () => {
    const swing = normalizeSwing({ grid: '8th', amount: 1 });
    expect(swingBeat(0, swing)).toBe(0);
    expect(swingBeat(0.5, swing)).toBeCloseTo(0.75);
    expect(swingBeat(1, swing)).toBe(1);
    expect(swingBeat(1.5, { grid: '8th', amount: 0 })).toBe(1.5);
    expect(swingBeat(0.25, { grid: '16th', amount: 0.5 })).toBeCloseTo(0.3125);
  });

  it('applies swing to notes while preserving ends', () => {
    const notes = [{ id: 'a', note: 'C4', start: 0.5, duration: 0.5, velocity: 0.8 }];
    const swung = applySwingToNotes(notes, { grid: '8th', amount: 1 });
    expect(swung[0].start).toBeCloseTo(0.75);
    expect(swung[0].start + swung[0].duration).toBeCloseTo(1);
    expect(notes[0].start).toBe(0.5);
  });

  it('computes scale pitch membership from key signature', () => {
    const key = normalizeKeySignature({ root: 9, scale: 'minor' });
    expect(isPitchInKey(69, key)).toBe(true); // A4
    expect(isPitchInKey(70, key)).toBe(false); // Bb4 not in A natural minor
    expect(isPitchInKey(72, key)).toBe(true); // C5
  });
});
