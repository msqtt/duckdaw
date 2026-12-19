import { describe, expect, it } from 'vitest';
import type { Clip } from '../store/dawStore';
import { activeMidiNotesAtBeat, detectChord } from './chordDetection';

describe('MIDI chord detection', () => {
  it('detects common triads with root position', () => {
    expect(detectChord([60, 64, 67])).toMatchObject({
      root: 0, symbol: 'C', quality: 'Major', inversion: false, bass: 60,
    });
    expect(detectChord([57, 60, 64])).toMatchObject({ symbol: 'Am', quality: 'Minor', root: 9 });
    expect(detectChord([62, 65, 69])).toMatchObject({ symbol: 'Dm', quality: 'Minor' });
    expect(detectChord([64, 68, 71])).toMatchObject({ symbol: 'E', quality: 'Major' });
  });

  it('detects seventh, suspended, diminished and extended chords', () => {
    expect(detectChord([60, 64, 67, 71])).toMatchObject({ symbol: 'Cmaj7', quality: 'Major 7' });
    expect(detectChord([62, 65, 69, 72])).toMatchObject({ symbol: 'Dm7', quality: 'Minor 7' });
    expect(detectChord([67, 71, 74, 77])).toMatchObject({ symbol: 'G7', quality: 'Dominant 7' });
    expect(detectChord([59, 62, 65])).toMatchObject({ symbol: 'Bdim', quality: 'Diminished' });
    expect(detectChord([60, 64, 68])).toMatchObject({ symbol: 'Caug', quality: 'Augmented' });
    expect(detectChord([62, 67, 69])).toMatchObject({ symbol: 'Dsus4', quality: 'Suspended 4' });
    expect(detectChord([60, 62, 64, 67])).toMatchObject({ symbol: 'Cadd9', quality: 'Add 9' });
    expect(detectChord([60, 64, 67, 71, 74])).toMatchObject({ symbol: 'Cmaj9', quality: 'Major 9' });
    expect(detectChord([57, 60, 64, 67, 71])).toMatchObject({ symbol: 'Am9', quality: 'Minor 9' });
  });

  it('resolves ambiguous pitch-class sets from the bass note', () => {
    expect(detectChord([60, 64, 67, 69])).toMatchObject({ symbol: 'C6', root: 0 });
    expect(detectChord([57, 60, 64, 67])).toMatchObject({ symbol: 'Am7', root: 9 });
    expect(detectChord([52, 57, 60, 64])).toMatchObject({ symbol: 'Am/E', inversion: true, bassName: 'E' });
  });

  it('reports slash chords for inversions', () => {
    expect(detectChord([64, 67, 72])).toMatchObject({ symbol: 'C/E', inversion: true, slash: true, bass: 64 });
    expect(detectChord([67, 72, 76])).toMatchObject({ symbol: 'C/G', root: 0, rootName: 'C' });
  });

  it('tolerates duplicated pitches and extra non-chord tones', () => {
    expect(detectChord([60, 64, 67, 72, 76])).toMatchObject({ symbol: 'C' });
    expect(detectChord([60, 64, 67, 66, 72, 76])).toMatchObject({ symbol: 'C' });
  });

  it('returns null for empty, single-note or invalid input', () => {
    expect(detectChord([])).toBeNull();
    expect(detectChord([60])).toBeNull();
    expect(detectChord([60, 60, 72])).toBeNull();
    expect(detectChord([Number.NaN])).toBeNull();
  });
});

describe('active MIDI notes at a transport beat', () => {
  const clip = (overrides: Partial<Clip> = {}): Clip => ({
    id: 'clip-1',
    trackId: 'track-1',
    arrangementId: 'main',
    type: 'midi',
    start: 0,
    duration: 8,
    notes: [
      { id: 'n1', note: 'C4', start: 0, duration: 2, velocity: 0.8 },
      { id: 'n2', note: 'E4', start: 0, duration: 2, velocity: 0.8 },
      { id: 'n3', note: 'G4', start: 1, duration: 2, velocity: 0.8 },
    ],
    ...overrides,
  });

  it('finds notes sounding at the playhead', () => {
    const clips = [clip(), clip({ id: 'other', trackId: 'track-2' }), clip({ id: 'other-arr', arrangementId: 'alt' })];
    expect(activeMidiNotesAtBeat(clips, 'track-1', 0, 'main')).toEqual([60, 64]);
    expect(activeMidiNotesAtBeat(clips, 'track-1', 1.5, 'main')).toEqual([60, 64, 67]);
    expect(activeMidiNotesAtBeat(clips, 'track-1', 3, 'main')).toEqual([]);
  });

  it('respects clip start offsets and clip-level looping', () => {
    const clips = [clip({
      start: 4,
      duration: 4,
      loop: true,
      loopLength: 2,
      notes: [{ id: 'a', note: 'F4', start: 0, duration: 1, velocity: 0.8 }],
    })];
    expect(activeMidiNotesAtBeat(clips, 'track-1', 3.5, 'main')).toEqual([]);
    expect(activeMidiNotesAtBeat(clips, 'track-1', 4.2, 'main')).toEqual([65]);
    expect(activeMidiNotesAtBeat(clips, 'track-1', 6.2, 'main')).toEqual([65]);
    expect(activeMidiNotesAtBeat(clips, 'track-1', 8, 'main')).toEqual([]);
  });

  it('ignores audio clips and malformed note names', () => {
    const clips = [
      clip({ id: 'audio', type: 'audio', notes: [] }),
      clip({ id: 'bad', notes: [{ id: 'bad', note: 'H9', start: 0, duration: 2, velocity: 0.8 }] }),
    ];
    expect(activeMidiNotesAtBeat(clips, 'track-1', 0, 'main')).toEqual([]);
  });

  it('feeds active notes into chord detection', () => {
    const clips = [clip()];
    expect(detectChord(activeMidiNotesAtBeat(clips, 'track-1', 1.5, 'main'))?.symbol).toBe('C');
  });
});
