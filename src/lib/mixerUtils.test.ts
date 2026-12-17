import { describe, expect, it } from 'vitest';
import { faderPositionToVolume, formatDb, formatPan, snapPan, volumeToFaderPosition, volumeToDb } from './mixerUtils';

describe('mixer fader utilities', () => {
  it('round-trips volume through the dB-taper position curve', () => {
    for (const volume of [0.01, 0.25, 0.5, 0.8, 1]) {
      expect(faderPositionToVolume(volumeToFaderPosition(volume))).toBeCloseTo(volume, 5);
    }
    expect(faderPositionToVolume(0)).toBe(0);
    expect(volumeToFaderPosition(0)).toBe(0);
    expect(volumeToFaderPosition(1)).toBeGreaterThan(0.8);
    expect(volumeToFaderPosition(1)).toBeLessThan(1);
  });

  it('maps the fader top to +6 dB and formats dB/pan readouts', () => {
    expect(volumeToDb(1)).toBeCloseTo(0, 5);
    expect(faderPositionToVolume(1)).toBeCloseTo(Math.pow(10, 6 / 20), 4);
    expect(formatDb(-Infinity)).toBe('-∞ dB');
    expect(formatDb(1.24)).toBe('+1.2 dB');
    expect(formatDb(0)).toBe('0.0 dB');
    expect(formatPan(-0.4)).toBe('L40');
    expect(formatPan(0)).toBe('C');
    expect(snapPan(0.03)).toBe(0);
    expect(snapPan(0.2)).toBe(0.2);
  });
});
