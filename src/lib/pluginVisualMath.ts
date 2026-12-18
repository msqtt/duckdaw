import type { EnvConfig } from '../store/dawStore';
import type { ParamValues } from './plugins/types';

export type VisualPoint = [number, number];
export type WaveKind = 'sine' | 'sawtooth' | 'square' | 'triangle';
export type FilterVisualType = 'lowpass' | 'highpass' | 'bandpass' | 'notch';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function numericParam(params: ParamValues, key: string, fallback: number): number {
  const raw = params[key];
  const numeric = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(numeric) ? numeric : fallback;
}

export function stringParam(params: ParamValues, key: string, fallback: string): string {
  const raw = params[key];
  return typeof raw === 'string' && raw.length > 0 ? raw : fallback;
}

export function pointsToPath(points: VisualPoint[], close = false): string {
  if (points.length === 0) return '';
  const body = points
    .map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`)
    .join(' ');
  return close ? `${body} Z` : body;
}

export function envelopePoints(
  env: Pick<EnvConfig, 'attack' | 'decay' | 'sustain' | 'release'>,
  width: number,
  height: number,
  padding = 8,
  sustainHold = 0.35,
): VisualPoint[] {
  const attack = Math.max(0, env.attack);
  const decay = Math.max(0, env.decay);
  const release = Math.max(0, env.release);
  const sustain = clamp(env.sustain, 0, 1);
  const total = Math.max(0.05, attack + decay + sustainHold + release);
  const innerWidth = Math.max(1, width - padding * 2);
  const innerHeight = Math.max(1, height - padding * 2);
  const x = (time: number) => padding + clamp(time / total, 0, 1) * innerWidth;
  const y = (level: number) => padding + (1 - clamp(level, 0, 1)) * innerHeight;
  return [
    [x(0), y(0)],
    [x(attack), y(1)],
    [x(attack + decay), y(sustain)],
    [x(attack + decay + sustainHold), y(sustain)],
    [x(total), y(0)],
  ];
}

export function envelopePath(
  env: Pick<EnvConfig, 'attack' | 'decay' | 'sustain' | 'release'>,
  width: number,
  height: number,
  padding = 8,
  sustainHold = 0.35,
): string {
  return pointsToPath(envelopePoints(env, width, height, padding, sustainHold));
}

export function waveSample(kind: WaveKind, phase: number): number {
  const p = ((phase % 1) + 1) % 1;
  switch (kind) {
    case 'sine':
      return Math.sin(Math.PI * 2 * p);
    case 'sawtooth':
      return 2 * p - 1;
    case 'square':
      return p < 0.5 ? 1 : -1;
    case 'triangle':
      return 1 - 4 * Math.abs(p - 0.5);
    default:
      return 0;
  }
}

export function waveformPoints(
  kind: WaveKind,
  cycles: number,
  width: number,
  height: number,
  padding = 8,
  samples = 180,
  amplitude = 1,
): VisualPoint[] {
  const innerWidth = Math.max(1, width - padding * 2);
  const halfHeight = Math.max(1, (height - padding * 2) / 2);
  const centerY = height / 2;
  const points: VisualPoint[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const progress = i / samples;
    const value = waveSample(kind, progress * cycles) * amplitude;
    points.push([
      padding + progress * innerWidth,
      centerY - clamp(value, -1, 1) * halfHeight,
    ]);
  }
  return points;
}

export function waveformPath(
  kind: WaveKind,
  cycles: number,
  width: number,
  height: number,
  padding = 8,
  samples = 180,
  amplitude = 1,
): string {
  return pointsToPath(waveformPoints(kind, cycles, width, height, padding, samples, amplitude));
}

const LFO_RATE_CYCLES: Record<string, number> = {
  '1n': 0.75,
  '2n': 1,
  '4n': 1.5,
  '8n': 2,
  '8t': 2.25,
  '16n': 3,
  '16t': 3.25,
  '32n': 4,
};

export function lfoCycles(rate: string): number {
  return LFO_RATE_CYCLES[rate] ?? 2;
}

export function distortionSample(input: number, drive: number): number {
  const x = clamp(input, -1, 1);
  const amount = clamp(drive, 0, 1);
  if (amount <= 0) return x;
  const stiffness = 1 + amount * 12;
  const shaped = Math.tanh(stiffness * x) / Math.tanh(stiffness);
  const blend = Math.pow(amount, 0.6);
  return x * (1 - blend) + shaped * blend;
}

export function distortionCurvePoints(
  drive: number,
  width: number,
  height: number,
  padding = 8,
  samples = 100,
): VisualPoint[] {
  const innerWidth = Math.max(1, width - padding * 2);
  const halfHeight = Math.max(1, (height - padding * 2) / 2);
  const centerY = height / 2;
  const points: VisualPoint[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const input = -1 + (i / samples) * 2;
    points.push([
      padding + (i / samples) * innerWidth,
      centerY - distortionSample(input, drive) * halfHeight,
    ]);
  }
  return points;
}

export function bitcrushSample(value: number, bits: number): number {
  const clampedBits = clamp(Math.round(bits), 1, 16);
  const levels = Math.pow(2, clampedBits);
  const step = 2 / (levels - 1);
  const clamped = clamp(value, -1, 1);
  return clamp(Math.round((clamped + 1) / step) * step - 1, -1, 1);
}

export function bitcrushPoints(
  bits: number,
  wet: number,
  width: number,
  height: number,
  padding = 8,
  cycles = 2,
  samples = 180,
): VisualPoint[] {
  const innerWidth = Math.max(1, width - padding * 2);
  const halfHeight = Math.max(1, (height - padding * 2) / 2);
  const centerY = height / 2;
  const mix = clamp(wet, 0, 1);
  const points: VisualPoint[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const progress = i / samples;
    const dry = Math.sin(Math.PI * 2 * progress * cycles) * 0.85;
    const crushed = bitcrushSample(dry, bits);
    const value = dry * (1 - mix) + crushed * mix;
    points.push([
      padding + progress * innerWidth,
      centerY - clamp(value, -1, 1) * halfHeight,
    ]);
  }
  return points;
}

export function filterResponseDb(
  type: FilterVisualType,
  frequency: number,
  cutoff: number,
  q: number,
  rolloff: number,
): number {
  const ratio = Math.max(1e-3, frequency) / Math.max(1, cutoff);
  const resonance = Math.max(0.05, q);
  const real = 1 - ratio * ratio;
  const imaginary = ratio / resonance;
  const denominator = Math.sqrt(real * real + imaginary * imaginary);
  let magnitude: number;
  switch (type) {
    case 'lowpass':
      magnitude = 1 / denominator;
      break;
    case 'highpass':
      magnitude = (ratio * ratio) / denominator;
      break;
    case 'bandpass':
      magnitude = imaginary / denominator;
      break;
    case 'notch':
      magnitude = Math.abs(real) / denominator;
      break;
    default:
      magnitude = 1;
  }
  if (type === 'lowpass' || type === 'highpass') {
    const order = Math.max(1, Math.abs(rolloff) / 12);
    magnitude = Math.pow(magnitude, order);
  }
  const db = 20 * Math.log10(Math.max(magnitude, 1e-6));
  return clamp(db, -48, 24);
}

export interface EqResponseBand {
  kind: 'lowshelf' | 'peaking' | 'highshelf';
  frequency: number;
  gain: number;
  q?: number;
}

function eqBandMagnitudeDb(frequency: number, band: EqResponseBand, sampleRate: number): number {
  const nyquist = sampleRate / 2;
  const freq = clamp(frequency, 1, nyquist - 1);
  const center = clamp(band.frequency, 1, nyquist - 1);
  const gain = clamp(band.gain, -60, 60);
  const w0 = (2 * Math.PI * center) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const bigA = Math.pow(10, gain / 40);
  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;
  if (band.kind === 'peaking') {
    const q = Math.max(0.05, band.q ?? 1);
    const alpha = sin / (2 * q);
    b0 = 1 + alpha * bigA;
    b1 = -2 * cos;
    b2 = 1 - alpha * bigA;
    a0 = 1 + alpha / bigA;
    a1 = -2 * cos;
    a2 = 1 - alpha / bigA;
  } else {
    const sqrtA = Math.sqrt(bigA);
    const alpha = (sin / 2) * Math.SQRT2;
    if (band.kind === 'lowshelf') {
      b0 = bigA * ((bigA + 1) - (bigA - 1) * cos + 2 * sqrtA * alpha);
      b1 = 2 * bigA * ((bigA - 1) - (bigA + 1) * cos);
      b2 = bigA * ((bigA + 1) - (bigA - 1) * cos - 2 * sqrtA * alpha);
      a0 = (bigA + 1) + (bigA - 1) * cos + 2 * sqrtA * alpha;
      a1 = -2 * ((bigA - 1) + (bigA + 1) * cos);
      a2 = (bigA + 1) + (bigA - 1) * cos - 2 * sqrtA * alpha;
    } else {
      b0 = bigA * ((bigA + 1) + (bigA - 1) * cos + 2 * sqrtA * alpha);
      b1 = -2 * bigA * ((bigA - 1) + (bigA + 1) * cos);
      b2 = bigA * ((bigA + 1) + (bigA - 1) * cos - 2 * sqrtA * alpha);
      a0 = (bigA + 1) - (bigA - 1) * cos + 2 * sqrtA * alpha;
      a1 = 2 * ((bigA - 1) - (bigA + 1) * cos);
      a2 = (bigA + 1) - (bigA - 1) * cos - 2 * sqrtA * alpha;
    }
  }
  const w = (2 * Math.PI * freq) / sampleRate;
  const cosW = Math.cos(w);
  const sinW = Math.sin(w);
  const cos2W = Math.cos(2 * w);
  const sin2W = Math.sin(2 * w);
  const numRe = b0 + b1 * cosW + b2 * cos2W;
  const numIm = -(b1 * sinW + b2 * sin2W);
  const denRe = a0 + a1 * cosW + a2 * cos2W;
  const denIm = -(a1 * sinW + a2 * sin2W);
  const num = Math.hypot(numRe, numIm);
  const den = Math.hypot(denRe, denIm);
  return 20 * Math.log10(Math.max(num / Math.max(den, 1e-12), 1e-6));
}

export function eqResponseDb(frequency: number, bands: EqResponseBand[], sampleRate = 48000): number {
  const total = bands.reduce((sum, band) => sum + eqBandMagnitudeDb(frequency, band, sampleRate), 0);
  return clamp(total, -48, 36);
}

export function compressorReductionDb(
  inputDb: number,
  threshold: number,
  ratio: number,
  knee: number,
): number {
  const safeRatio = Math.max(1, ratio);
  const overshoot = inputDb - threshold;
  const width = Math.max(0, knee);
  if (overshoot <= -width / 2) return 0;
  if (width > 0 && overshoot < width / 2) {
    const position = overshoot + width / 2;
    return Math.max(0, (1 - 1 / safeRatio) * (position * position) / (2 * width));
  }
  return Math.max(0, overshoot * (1 - 1 / safeRatio));
}

export function compressorOutputDb(
  inputDb: number,
  threshold: number,
  ratio: number,
  knee: number,
): number {
  return inputDb - compressorReductionDb(inputDb, threshold, ratio, knee);
}

export function delayTapLevels(feedback: number, count = 6): number[] {
  const fb = clamp(feedback, 0, 0.99);
  return Array.from({ length: count }, (_, index) => Math.pow(fb, index + 1));
}

export function reverbEnvelopeAt(time: number, decay: number, preDelay: number): number {
  if (time < preDelay) return 0;
  const safeDecay = Math.max(0.05, decay);
  return Math.exp(-((time - preDelay) / safeDecay) * 3);
}

export function reverbImpulseBars(decay: number, preDelay: number, count = 48): number[] {
  const span = Math.max(0.05, decay + preDelay);
  return Array.from({ length: count }, (_, index) => {
    const time = ((index + 0.5) / count) * span;
    const envelope = reverbEnvelopeAt(time, decay, preDelay);
    const noise = 0.35 + 0.65 * Math.abs(Math.sin((index + 1) * 12.9898));
    const earlyBoost = index < 3 ? 1.12 : 1;
    return clamp(envelope * noise * earlyBoost, 0, 1);
  });
}

export function formatHz(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10000 ? 1 : 2)}k`;
  return `${Math.round(value)}Hz`;
}

export function formatSeconds(value: number): string {
  return `${value >= 1 ? value.toFixed(1) : value.toFixed(2)}s`;
}

export function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}
