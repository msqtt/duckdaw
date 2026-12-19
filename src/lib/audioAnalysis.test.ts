import { describe, expect, it } from 'vitest';
import {
  detectPitch,
  dominantSpectrumBar,
  mergeAnalyserChannels,
  midiToFrequency,
  normalizeSpectrumDb,
  spectrumBars,
} from './audioAnalysis';

function sine(frequency: number, sampleRate: number, length: number, amplitude = 0.6): Float32Array {
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    samples[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return samples;
}

function saw(frequency: number, sampleRate: number, length: number, amplitude = 0.5): Float32Array {
  const samples = new Float32Array(length);
  const period = sampleRate / frequency;
  for (let i = 0; i < length; i += 1) {
    const phase = (i % period) / period;
    samples[i] = amplitude * (2 * phase - 1);
  }
  return samples;
}

describe('spectrum analysis helpers', () => {
  it('merges stereo channels in dB and linear domains', () => {
    const db = mergeAnalyserChannels(
      [new Float32Array([-60, -60]), new Float32Array([-60, -Infinity])],
      'db',
    );
    expect(db[0]).toBeCloseTo(-56.9897, 3);
    expect(db[1]).toBeCloseTo(-60, 3);

    const linear = mergeAnalyserChannels(
      [new Float32Array([0.8, -0.4]), new Float32Array([0.4, 0.4])],
      'linear',
    );
    expect(linear[0]).toBeCloseTo(0.6, 5);
    expect(linear[1]).toBeCloseTo(0, 5);
  });

  it('maps log-spaced bars and finds the dominant frequency', () => {
    const sampleRate = 48000;
    const size = 2048;
    const fft = new Float32Array(size).fill(-90);
    const binWidth = sampleRate / (size * 2);
    const peakBin = Math.round(1000 / binWidth);
    fft[peakBin] = -10;

    const bars = spectrumBars(fft, sampleRate, { barCount: 48 });
    expect(bars).toHaveLength(48);
    expect(bars[0].frequency).toBeLessThan(bars[1].frequency);
    expect(bars[0].normalized).toBe(0);
    const peak = dominantSpectrumBar(bars, -72);
    expect(peak).not.toBeNull();
    expect(peak!.frequency).toBeGreaterThan(900);
    expect(peak!.frequency).toBeLessThan(1120);
    expect(peak!.normalized).toBeGreaterThan(0.9);
  });

  it('normalizes dB values and handles invalid inputs', () => {
    expect(normalizeSpectrumDb(-90)).toBe(0);
    expect(normalizeSpectrumDb(-6)).toBe(1);
    expect(normalizeSpectrumDb(-48)).toBeCloseTo(0.5, 5);
    expect(normalizeSpectrumDb(-Infinity)).toBe(0);
    expect(spectrumBars([], 48000)).toEqual([]);
    expect(spectrumBars(new Float32Array(64), 0)).toEqual([]);
    expect(dominantSpectrumBar(spectrumBars(new Float32Array(128).fill(-100), 48000))).toBeNull();
  });
});

describe('monophonic pitch detection', () => {
  it.each([
    [110, 'A2'],
    [220, 'A3'],
    [440, 'A4'],
    [880, 'A5'],
    [261.63, 'C4'],
    [523.25, 'C5'],
  ])('detects %d Hz as %s', (frequency, expectedNote) => {
    const sampleRate = 48000;
    const result = detectPitch(sine(frequency, sampleRate, 2048), sampleRate);
    expect(result).not.toBeNull();
    expect(result!.note).toBe(expectedNote);
    expect(result!.frequency).toBeCloseTo(frequency, 0);
    expect(Math.abs(result!.cents)).toBeLessThan(5);
    expect(result!.confidence).toBeGreaterThan(0.85);
  });

  it('tracks harmonics of a saw wave at the fundamental', () => {
    const sampleRate = 44100;
    const result = detectPitch(saw(196, sampleRate, 2048), sampleRate);
    expect(result).not.toBeNull();
    expect(result!.note).toBe('G3');
    expect(result!.frequency).toBeCloseTo(196, 0);
  });

  it('reports tuning offset in cents', () => {
    const sampleRate = 48000;
    const sharpA4 = 440 * Math.pow(2, 20 / 1200);
    const result = detectPitch(sine(sharpA4, sampleRate, 2048), sampleRate);
    expect(result).not.toBeNull();
    expect(result!.note).toBe('A4');
    expect(result!.cents).toBeGreaterThan(15);
    expect(result!.cents).toBeLessThan(25);
  });

  it('rejects silence, quiet signals, noise and out-of-range pitches', () => {
    const sampleRate = 48000;
    expect(detectPitch(new Float32Array(2048), sampleRate)).toBeNull();
    expect(detectPitch(sine(440, sampleRate, 2048, 0.001), sampleRate)).toBeNull();
    let seed = 123456789;
    const noise = new Float32Array(2048);
    for (let i = 0; i < noise.length; i += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      noise[i] = (seed / 0xffffffff) * 2 - 1;
    }
    expect(detectPitch(noise, sampleRate)).toBeNull();
    expect(detectPitch(sine(5000, sampleRate, 2048), sampleRate)).toBeNull();
    expect(detectPitch(new Float32Array(64), sampleRate)).toBeNull();
  });

  it('converts MIDI notes to frequencies', () => {
    expect(midiToFrequency(69)).toBe(440);
    expect(midiToFrequency(60)).toBeCloseTo(261.6256, 3);
  });
});
