import { midiToNoteName } from './noteUtils';

export interface SpectrumBar {
  frequency: number;
  db: number;
  normalized: number;
}

export interface SpectrumOptions {
  barCount?: number;
  minFrequency?: number;
  maxFrequency?: number;
  floorDb?: number;
  ceilingDb?: number;
}

export interface PitchResult {
  frequency: number;
  midi: number;
  note: string;
  cents: number;
  confidence: number;
  level: number;
}

export interface PitchOptions {
  minFrequency?: number;
  maxFrequency?: number;
  threshold?: number;
  minLevel?: number;
  minConfidence?: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// Web Audio stores FFT magnitudes as dBFS. Combining stereo channels by power
// keeps a hard-panned signal visible instead of showing silence on one side.
export function mergeAnalyserChannels(
  value: Float32Array | Float32Array[],
  mode: 'db' | 'linear',
): Float32Array {
  if (!Array.isArray(value)) return value;
  if (value.length === 0) return new Float32Array(0);
  if (value.length === 1) return value[0];
  const length = value[0].length;
  const merged = new Float32Array(length);
  if (mode === 'linear') {
    for (let i = 0; i < length; i += 1) {
      let sum = 0;
      for (const channel of value) sum += Number.isFinite(channel[i]) ? channel[i] : 0;
      merged[i] = sum / value.length;
    }
    return merged;
  }
  for (let i = 0; i < length; i += 1) {
    let power = 0;
    for (const channel of value) {
      const db = channel[i];
      if (Number.isFinite(db)) power += Math.pow(10, db / 10);
    }
    merged[i] = power > 0 ? 10 * Math.log10(power) : -Infinity;
  }
  return merged;
}

export function normalizeSpectrumDb(db: number, floorDb = -90, ceilingDb = -6): number {
  if (!Number.isFinite(db)) return 0;
  return clamp((db - floorDb) / (ceilingDb - floorDb), 0, 1);
}

export function spectrumBars(
  fftDb: ArrayLike<number>,
  sampleRate: number,
  options: SpectrumOptions = {},
): SpectrumBar[] {
  if (!fftDb || fftDb.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) return [];
  const barCount = Math.round(clamp(options.barCount ?? 48, 8, 128));
  const minFrequency = Math.max(1, options.minFrequency ?? 20);
  const nyquist = sampleRate / 2;
  const maxFrequency = clamp(options.maxFrequency ?? 20000, minFrequency + 1, nyquist);
  const floorDb = options.floorDb ?? -90;
  const ceilingDb = options.ceilingDb ?? -6;
  const fftSize = fftDb.length * 2;
  const binWidth = sampleRate / fftSize;
  const maxBin = fftDb.length - 1;
  const logRange = Math.log(maxFrequency / minFrequency);
  const ratio = maxFrequency / minFrequency;
  const bars: SpectrumBar[] = [];

  for (let index = 0; index < barCount; index += 1) {
    const lowFrequency = minFrequency * Math.pow(ratio, index / barCount);
    const highFrequency = minFrequency * Math.pow(ratio, (index + 1) / barCount);
    const centerFrequency = Math.sqrt(lowFrequency * highFrequency);
    const lowBin = Math.max(0, Math.min(maxBin, Math.floor(lowFrequency / binWidth)));
    let highBin = Math.max(lowBin, Math.min(maxBin, Math.ceil(highFrequency / binWidth) - 1));
    if (highBin < lowBin) highBin = lowBin;
    let peakDb = -Infinity;
    for (let bin = lowBin; bin <= highBin; bin += 1) {
      const value = fftDb[bin];
      if (Number.isFinite(value) && value > peakDb) peakDb = value;
    }
    const db = Number.isFinite(peakDb) ? peakDb : floorDb;
    bars.push({
      frequency: centerFrequency,
      db,
      normalized: normalizeSpectrumDb(db, floorDb, ceilingDb),
    });
  }
  return bars;
}

export function dominantSpectrumBar(bars: SpectrumBar[], minDb = -72): SpectrumBar | null {
  let peak: SpectrumBar | null = null;
  for (const bar of bars) {
    if (bar.db < minDb) continue;
    if (!peak || bar.db > peak.db) peak = bar;
  }
  return peak;
}

// YIN-style monophonic pitch estimate: cumulative mean normalized difference
// picks the first strong period (fundamental) and parabolic interpolation
// refines the lag to sub-sample precision for cents-level readouts.
export function detectPitch(
  samples: ArrayLike<number>,
  sampleRate: number,
  options: PitchOptions = {},
): PitchResult | null {
  if (!samples || !Number.isFinite(sampleRate) || sampleRate <= 0) return null;
  const length = samples.length;
  if (length < 256) return null;
  const minFrequency = Math.max(20, options.minFrequency ?? 50);
  const maxFrequency = Math.max(minFrequency + 1, options.maxFrequency ?? 2000);
  const threshold = options.threshold ?? 0.18;
  const minLevel = options.minLevel ?? 0.008;
  const minConfidence = options.minConfidence ?? 0.55;

  let mean = 0;
  let rawPower = 0;
  for (let i = 0; i < length; i += 1) {
    const sample = Number.isFinite(samples[i]) ? samples[i] : 0;
    mean += sample;
    rawPower += sample * sample;
  }
  mean /= length;
  const level = Math.sqrt(rawPower / length);
  if (level < minLevel) return null;

  const minLag = Math.max(2, Math.floor(sampleRate / maxFrequency));
  const maxAllowedLag = Math.max(minLag + 2, Math.floor(length * 0.66));
  const maxLag = Math.min(maxAllowedLag, Math.floor(sampleRate / minFrequency));
  if (maxLag <= minLag + 1) return null;
  const windowLength = length - maxLag;

  const centered = new Float32Array(length);
  let centeredPower = 0;
  for (let i = 0; i < length; i += 1) {
    const sample = Number.isFinite(samples[i]) ? samples[i] : 0;
    const value = sample - mean;
    centered[i] = value;
    centeredPower += value * value;
  }
  if (centeredPower / length < minLevel * minLevel * 0.25) return null;

  const difference = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag += 1) {
    let sum = 0;
    for (let i = 0; i < windowLength; i += 1) {
      const delta = centered[i] - centered[i + lag];
      sum += delta * delta;
    }
    difference[lag] = sum;
  }

  const normalized = new Float32Array(maxLag + 1);
  normalized[0] = 1;
  let running = 0;
  for (let lag = 1; lag <= maxLag; lag += 1) {
    running += difference[lag];
    normalized[lag] = running > 0 ? (difference[lag] * lag) / running : 1;
  }

  let bestLag = -1;
  let bestValue = Infinity;
  // A period shorter than minLag means the true pitch sits above maxFrequency;
  // do not accept its subharmonic alias at 2x/3x the lag.
  for (let lag = 2; lag < minLag; lag += 1) {
    if (normalized[lag] < threshold && normalized[lag] <= normalized[lag + 1]) return null;
  }
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    if (normalized[lag] < threshold) {
      while (lag + 1 <= maxLag && normalized[lag + 1] < normalized[lag]) lag += 1;
      bestLag = lag;
      bestValue = normalized[lag];
      break;
    }
    if (normalized[lag] < bestValue) {
      bestValue = normalized[lag];
      bestLag = lag;
    }
  }
  if (bestLag <= 0 || !Number.isFinite(bestValue)) return null;
  const confidence = clamp(1 - bestValue, 0, 1);
  if (confidence < minConfidence) return null;

  let refinedLag = bestLag;
  if (bestLag > 1 && bestLag < maxLag) {
    const previous = normalized[bestLag - 1];
    const current = normalized[bestLag];
    const next = normalized[bestLag + 1];
    const denominator = previous - 2 * current + next;
    if (Math.abs(denominator) > 1e-12) {
      const offset = (0.5 * (previous - next)) / denominator;
      refinedLag = bestLag + clamp(offset, -1, 1);
    }
  }
  if (refinedLag <= 0) return null;
  const frequency = sampleRate / refinedLag;
  if (!Number.isFinite(frequency) || frequency < minFrequency || frequency > maxFrequency) return null;

  const exactMidi = 69 + 12 * Math.log2(frequency / 440);
  if (!Number.isFinite(exactMidi)) return null;
  const roundedMidi = Math.round(exactMidi);
  return {
    frequency,
    midi: exactMidi,
    note: midiToNoteName(roundedMidi),
    cents: (exactMidi - roundedMidi) * 100,
    confidence,
    level,
  };
}

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
