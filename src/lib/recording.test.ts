import { describe, it, expect } from 'vitest';
import {
  timestampToBeat,
  quantizeRecordedNotes,
  applyPunchToNotes,
  normalizeRecordSettings,
  countInBeats,
  nextTakeName,
} from './recording';
import type { Note } from '../store/dawStore';

const note = (start: number, duration: number, name = 'C4'): Note => ({
  id: `${start}-${duration}`,
  note: name,
  start,
  duration,
  velocity: 0.8,
});

describe('recording helpers', () => {
  it('converts event timestamps to transport beats with latency compensation', () => {
    // 120 bpm = 0.5 beats per 100ms; event arrived 100ms late plus 20ms latency.
    const beat = timestampToBeat({
      eventTimeMs: 1000,
      nowMs: 1120,
      nowBeat: 10,
      bpm: 120,
      latencyMs: 20,
      isPlaying: true,
    });
    expect(beat).toBeCloseTo(9.72);
    // When stopped, only latency shifts the reference beat.
    expect(timestampToBeat({ eventTimeMs: 1000, nowMs: 5000, nowBeat: 4, bpm: 120, latencyMs: 50, isPlaying: false })).toBeCloseTo(3.9);
  });

  it('quantizes recorded note starts with strength', () => {
    const notes = [note(0.1, 0.5), note(0.4, 0.5), note(0.9, 0.2)];
    const full = quantizeRecordedNotes(notes, 0.25);
    expect(full.map(n => n.start)).toEqual([0, 0.5, 1]);
    const half = quantizeRecordedNotes([note(0.1, 0.5)], 0.25, 0.5);
    expect(half[0].start).toBeCloseTo(0.05);
  });

  it('applies punch-in/out slicing relative to clip start', () => {
    const notes = [note(0, 1), note(2, 1), note(4, 2), note(7, 1)];
    const result = applyPunchToNotes(notes, 4, { enabled: true, punchIn: 5, punchOut: 9 });
    // Window [5,9] contains partial note from 4..6, full 8..10 clipped to 9.
    expect(result.startBeat).toBe(5);
    expect(result.notes).toHaveLength(2);
    expect(result.notes[0].start).toBeCloseTo(1);
    expect(result.notes[0].duration).toBeCloseTo(1);
    expect(result.notes[1].start).toBeCloseTo(3);
    expect(result.notes[1].duration).toBeCloseTo(1);
  });

  it('leaves notes untouched when punch disabled and normalizes settings', () => {
    const notes = [note(0.5, 1)];
    const result = applyPunchToNotes(notes, 8, { enabled: false, punchIn: 0, punchOut: 1 });
    expect(result.startBeat).toBe(8);
    expect(result.notes[0].start).toBeCloseTo(0.5);
    expect(normalizeRecordSettings({ countInBars: 2, micGain: 99, latencyMs: -5000 }).micGain).toBe(4);
    expect(normalizeRecordSettings({ countInBars: 2, micGain: 99, latencyMs: -5000 }).latencyMs).toBe(-1000);
    expect(countInBeats(2, 3)).toBe(6);
    expect(nextTakeName(['Take 1', 'Take 3', 'Other'])).toBe('Take 4');
  });
});
