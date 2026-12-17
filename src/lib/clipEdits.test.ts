import { describe, expect, it } from 'vitest';
import type { Clip } from '../store/dawStore';
import { cropClipToRange, expandClipNotes, glueClipList, quantizeClipStart, splitClipAt } from './clipEdits';

let counter = 0;
const id = () => `new-${++counter}`;

const midiClip = (overrides: Partial<Clip> = {}): Clip => ({
  id: 'c1', trackId: 't1', arrangementId: 'main', start: 0, duration: 8, type: 'midi',
  notes: [
    { id: 'n1', note: 'C4', start: 0, duration: 2, velocity: 0.8 },
    { id: 'n2', note: 'E4', start: 3, duration: 2, velocity: 0.6 },
    { id: 'n3', note: 'G4', start: 6, duration: 1, velocity: 0.5 },
  ],
  ...overrides,
});

describe('clip editing helpers', () => {
  it('splits MIDI clips at a beat, splitting spanning notes and keeping offsets', () => {
    const result = splitClipAt(midiClip(), 4, id)!;
    expect(result.left.duration).toBe(4);
    expect(result.right.start).toBe(4);
    expect(result.right.duration).toBe(4);
    expect(result.left.notes?.map(n => [n.note, n.start, n.duration])).toEqual([
      ['C4', 0, 2], ['E4', 3, 1],
    ]);
    expect(result.right.notes?.map(n => [n.note, n.start, n.duration])).toEqual([
      ['E4', 0, 1], ['G4', 2, 1],
    ]);
    expect(splitClipAt(midiClip(), 0, id)).toBeNull();
    expect(splitClipAt(midiClip(), 8, id)).toBeNull();
  });

  it('splits audio clips by advancing the right-hand buffer offset', () => {
    const audio = midiClip({ type: 'audio', bufferUrl: 'blob:x', offset: 1, notes: [] });
    const result = splitClipAt(audio, 2.5, id)!;
    expect(result.left.duration).toBe(2.5);
    expect(result.right.offset).toBe(3.5);
  });

  it('crops clips to a range and trims MIDI notes', () => {
    const cropped = cropClipToRange(midiClip(), 2, 7)!;
    expect(cropped.start).toBe(2);
    expect(cropped.duration).toBe(5);
    expect(cropped.notes?.map(n => [n.note, n.start, n.duration])).toEqual([
      ['E4', 1, 2], ['G4', 4, 1],
    ]);
    expect(cropClipToRange(midiClip(), 10, 12)).toBeNull();
  });

  it('glues adjacent MIDI and contiguous audio clips and rejects incompatible ones', () => {
    const a = midiClip({ id: 'a', start: 0, duration: 4, notes: [{ id: 'n', note: 'C4', start: 0, duration: 1, velocity: 1 }] });
    const b = midiClip({ id: 'b', start: 4, duration: 4, notes: [{ id: 'm', note: 'D4', start: 0, duration: 1, velocity: 1 }] });
    const glued = glueClipList([b, a], id)!;
    expect(glued.start).toBe(0);
    expect(glued.duration).toBe(8);
    expect(glued.notes?.map(n => [n.note, n.start])).toEqual([['C4', 0], ['D4', 4]]);

    const audioA = midiClip({ id: 'aa', type: 'audio', notes: [], bufferUrl: 'blob:a', offset: 0, start: 0, duration: 2 });
    const audioB = midiClip({ id: 'ab', type: 'audio', notes: [], bufferUrl: 'blob:a', offset: 2, start: 2, duration: 2 });
    expect(glueClipList([audioA, audioB], id)?.duration).toBe(4);
    const audioC = midiClip({ id: 'ac', type: 'audio', notes: [], bufferUrl: 'blob:a', offset: 5, start: 4, duration: 2 });
    expect(glueClipList([audioA, audioC], id)).toBeNull();
  });

  it('expands looped notes and applies fade/gain velocity envelopes without reversing MIDI', () => {
    const clip = midiClip({
      duration: 4, loop: true, loopLength: 2, reverse: true, gain: 0, fadeIn: 1,
      notes: [{ id: 'n', note: 'C4', start: 0, duration: 1, velocity: 1 }],
    });
    const notes = expandClipNotes(clip);
    // Repeated at 0 and 2; MIDI clips ignore audio-only reverse.
    expect(notes.map(n => n.start).sort()).toEqual([0, 2]);
    expect(notes.find(n => n.start === 2)!.velocity).toBeCloseTo(1, 5);
    expect(notes.find(n => n.start === 0)!.velocity).toBeCloseTo(0, 5);
    expect(quantizeClipStart(2.26, 0.25)).toBe(2.25);
  });
});
