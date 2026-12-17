import { describe, expect, it } from 'vitest';
import {
  beatsPerBar,
  beatsToTransportPosition,
  transportPositionToBeats,
} from './time';

describe('musical time conversion', () => {
  it.each([
    [[4, 4], 4],
    [[3, 4], 3],
    [[6, 8], 3],
    [[7, 8], 3.5],
  ] as const)('computes quarter-note beats per bar for %j', (signature, expected) => {
    expect(beatsPerBar([...signature])).toBe(expected);
  });

  it.each([
    [3, [3, 4], '1:0:0'],
    [6, [3, 4], '2:0:0'],
    [3, [6, 8], '1:0:0'],
    [3.5, [7, 8], '1:0:0'],
    [4.25, [7, 8], '1:0:3'],
  ] as const)('converts %s beats in %j to %s', (beats, signature, expected) => {
    expect(beatsToTransportPosition(beats, [...signature])).toBe(expected);
    expect(transportPositionToBeats(expected, [...signature])).toBeCloseTo(beats);
  });
});

import { resolveSnapBeats } from './time';
describe('snap resolution', () => {
  it('resolves bar snap from the active time signature', () => {
    expect(resolveSnapBeats('bar', [4, 4])).toBe(4);
    expect(resolveSnapBeats('bar', [3, 4])).toBe(3);
    expect(resolveSnapBeats('bar', [6, 8])).toBe(3);
    expect(resolveSnapBeats('bar', [5, 4])).toBe(5);
    expect(resolveSnapBeats('bar', [7, 8])).toBe(3.5);
  });
  it('resolves fixed note values identically across meters', () => {
    for (const sig of [[4, 4], [3, 4], [6, 8]] as const) {
      expect(resolveSnapBeats('quarter', [...sig])).toBe(1);
      expect(resolveSnapBeats('eighth', [...sig])).toBe(0.5);
      expect(resolveSnapBeats('sixteenth', [...sig])).toBe(0.25);
      expect(resolveSnapBeats('sixteenthT', [...sig])).toBeCloseTo(1 / 6);
    }
  });
});
