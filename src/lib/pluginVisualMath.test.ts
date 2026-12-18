import { describe, expect, it } from 'vitest';
import {
  bitcrushPoints,
  bitcrushSample,
  compressorOutputDb,
  compressorReductionDb,
  delayTapLevels,
  distortionCurvePoints,
  distortionSample,
  envelopePath,
  envelopePoints,
  eqResponseDb,
  filterResponseDb,
  lfoCycles,
  pointsToPath,
  reverbImpulseBars,
  waveformPoints,
} from './pluginVisualMath';
import { readEqResponseBands } from './plugins/effects/eqBands';

describe('plugin visual math', () => {
  it('maps points and ADSR envelopes into SVG space', () => {
    expect(pointsToPath([[0, 0], [10, 5]])).toBe('M0.00 0.00 L10.00 5.00');
    expect(pointsToPath([[0, 0], [10, 0], [10, 5]], true)).toBe('M0.00 0.00 L10.00 0.00 L10.00 5.00 Z');
    const points = envelopePoints({ attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.3 }, 100, 50, 5);
    expect(points).toHaveLength(5);
    expect(points[0]).toEqual([5, 45]);
    expect(points[1][1]).toBe(5);
    expect(points[2][1]).toBeCloseTo(25);
    expect(points[4]).toEqual([95, 45]);
    expect(envelopePath({ attack: 0, decay: 0, sustain: 0, release: 0 }, 20, 10, 0)).toContain('M0.00');
  });

  it('generates bounded waveforms for every oscillator shape', () => {
    for (const kind of ['sine', 'sawtooth', 'square', 'triangle'] as const) {
      const points = waveformPoints(kind, 2, 100, 40, 4, 80);
      expect(points).toHaveLength(81);
      expect(points[0][0]).toBe(4);
      expect(points[points.length - 1][0]).toBe(96);
      for (const [, y] of points) {
        expect(y).toBeGreaterThanOrEqual(4);
        expect(y).toBeLessThanOrEqual(36);
      }
    }
    expect(lfoCycles('8n')).toBeGreaterThan(lfoCycles('2n'));
    expect(lfoCycles('unknown')).toBe(2);
  });

  it('models saturator transfer curves and bit-depth quantization', () => {
    const low = distortionCurvePoints(0, 100, 50, 4);
    const high = distortionCurvePoints(1, 100, 50, 4);
    expect(low[50][1]).toBeCloseTo(25);
    expect(distortionSample(0.5, 0)).toBeCloseTo(0.5);
    expect(distortionSample(0.5, 1)).toBeGreaterThan(distortionSample(0.5, 0));
    expect(high[75][1]).toBeLessThan(low[75][1]);

    expect(bitcrushSample(-1, 1)).toBe(-1);
    expect(bitcrushSample(1, 1)).toBe(1);
    expect(bitcrushSample(0.2, 1)).toBe(1);
    expect(bitcrushSample(0.2, 16)).toBeCloseTo(0.2, 2);

    const crushed = bitcrushPoints(2, 1, 100, 50, 4);
    const unique = new Set(crushed.map(([, y]) => y.toFixed(2)));
    expect(crushed).toHaveLength(181);
    expect(unique.size).toBeLessThan(12);
  });

  it('computes EQ and filter frequency responses', () => {
    const tilt = readEqResponseBands({ low: 6, high: -6, lowFrequency: 250, highFrequency: 2500 });
    expect(eqResponseDb(40, tilt)).toBeGreaterThan(4);
    expect(eqResponseDb(10000, tilt)).toBeLessThan(-3);

    const bell = readEqResponseBands({ mid: 6, midFrequency: 1000, midQ: 1 });
    expect(eqResponseDb(1000, bell)).toBeCloseTo(6, 1);
    expect(eqResponseDb(5000, bell)).toBeLessThan(1);

    const narrow = readEqResponseBands({ band3Gain: 9, band3Frequency: 3000, band3Q: 8 });
    expect(eqResponseDb(3000, narrow)).toBeCloseTo(9, 1);
    expect(eqResponseDb(3400, narrow)).toBeLessThan(3);

    const lowpassLow = filterResponseDb('lowpass', 100, 1000, 1, -24);
    const lowpassHigh = filterResponseDb('lowpass', 10000, 1000, 1, -24);
    expect(lowpassLow).toBeGreaterThan(-3);
    expect(lowpassHigh).toBeLessThan(-30);

    const highpassLow = filterResponseDb('highpass', 100, 1000, 1, -24);
    const highpassHigh = filterResponseDb('highpass', 10000, 1000, 1, -24);
    expect(highpassLow).toBeLessThan(-30);
    expect(highpassHigh).toBeGreaterThan(-3);

    expect(filterResponseDb('notch', 1000, 1000, 4, -24)).toBeLessThan(-30);
    expect(filterResponseDb('bandpass', 1000, 1000, 4, -24)).toBeGreaterThan(-2);
  });

  it('models compressor transfer curves with soft knee and ratio', () => {
    expect(compressorReductionDb(-30, -18, 4, 6)).toBe(0);
    expect(compressorReductionDb(0, -18, 4, 0)).toBeCloseTo(13.5);
    expect(compressorOutputDb(0, -18, 4, 0)).toBeCloseTo(-13.5);
    expect(compressorReductionDb(0, -18, 1, 0)).toBe(0);
    const soft = compressorReductionDb(-18, -18, 4, 6);
    expect(soft).toBeGreaterThan(0);
    expect(soft).toBeLessThan(compressorReductionDb(0, -18, 4, 6));
  });

  it('generates decaying delay taps and reverb impulse bars', () => {
    const taps = delayTapLevels(0.5, 4);
    expect(taps).toEqual([0.5, 0.25, 0.125, 0.0625]);
    expect(delayTapLevels(0.1, 3)[0]).toBeCloseTo(0.1);

    const bars = reverbImpulseBars(2, 0.01, 12);
    expect(bars).toHaveLength(12);
    expect(bars[0]).toBeGreaterThan(bars[bars.length - 1]);
    expect(bars.every(value => value >= 0 && value <= 1)).toBe(true);
    expect(reverbImpulseBars(1, 1, 8).slice(0, 3).every(value => value === 0)).toBe(true);
  });
});
