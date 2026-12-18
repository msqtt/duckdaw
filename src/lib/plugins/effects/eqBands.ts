import type { ParamValue, ParamValues } from '../types';

export type EqFilterKind = 'lowshelf' | 'peaking' | 'highshelf';
export type EqParamField = 'gain' | 'frequency' | 'q';

export interface EqBandSpec {
  id: string;
  label: string;
  kind: EqFilterKind;
  gainKey: string;
  freqKey: string;
  qKey?: string;
  gainMin: number;
  gainMax: number;
  freqMin: number;
  freqMax: number;
  qMin?: number;
  qMax?: number;
  defaultGain: number;
  defaultFreq: number;
  defaultQ?: number;
}

// Seven-point parametric EQ: low/high shelves around five fully parametric
// bells. The center bell keeps the legacy `mid` key so older presets/projects
// keep working while gaining full frequency/Q control.
export const EQ_BANDS: EqBandSpec[] = [
  {
    id: 'low', label: 'Low Shelf', kind: 'lowshelf',
    gainKey: 'low', freqKey: 'lowFrequency',
    gainMin: -24, gainMax: 12, freqMin: 40, freqMax: 1000,
    defaultGain: 0, defaultFreq: 120,
  },
  {
    id: 'lowMid', label: 'Low Mid', kind: 'peaking',
    gainKey: 'band1Gain', freqKey: 'band1Frequency', qKey: 'band1Q',
    gainMin: -24, gainMax: 12, freqMin: 30, freqMax: 4000,
    qMin: 0.3, qMax: 10,
    defaultGain: 0, defaultFreq: 250, defaultQ: 1,
  },
  {
    id: 'mid', label: 'Mid', kind: 'peaking',
    gainKey: 'mid', freqKey: 'midFrequency', qKey: 'midQ',
    gainMin: -24, gainMax: 12, freqMin: 100, freqMax: 10000,
    qMin: 0.3, qMax: 10,
    defaultGain: 0, defaultFreq: 1000, defaultQ: 1,
  },
  {
    id: 'highMid', label: 'High Mid', kind: 'peaking',
    gainKey: 'band3Gain', freqKey: 'band3Frequency', qKey: 'band3Q',
    gainMin: -24, gainMax: 12, freqMin: 300, freqMax: 12000,
    qMin: 0.3, qMax: 10,
    defaultGain: 0, defaultFreq: 3000, defaultQ: 1,
  },
  {
    id: 'presence', label: 'Presence', kind: 'peaking',
    gainKey: 'band4Gain', freqKey: 'band4Frequency', qKey: 'band4Q',
    gainMin: -24, gainMax: 12, freqMin: 1000, freqMax: 16000,
    qMin: 0.3, qMax: 10,
    defaultGain: 0, defaultFreq: 6000, defaultQ: 1,
  },
  {
    id: 'air', label: 'Air', kind: 'peaking',
    gainKey: 'band5Gain', freqKey: 'band5Frequency', qKey: 'band5Q',
    gainMin: -24, gainMax: 12, freqMin: 2000, freqMax: 18000,
    qMin: 0.3, qMax: 10,
    defaultGain: 0, defaultFreq: 10000, defaultQ: 1,
  },
  {
    id: 'high', label: 'High Shelf', kind: 'highshelf',
    gainKey: 'high', freqKey: 'highFrequency',
    gainMin: -24, gainMax: 12, freqMin: 1000, freqMax: 14000,
    defaultGain: 0, defaultFreq: 8000,
  },
];

export interface EqBandValues {
  spec: EqBandSpec;
  gain: number;
  frequency: number;
  q: number;
}

const numeric = (value: ParamValue | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function defaultEqGain(spec: EqBandSpec) {
  return spec.defaultGain;
}

export function readEqBands(params: ParamValues | null | undefined): EqBandValues[] {
  return EQ_BANDS.map(spec => ({
    spec,
    gain: clamp(numeric(params?.[spec.gainKey], spec.defaultGain), spec.gainMin, spec.gainMax),
    frequency: clamp(numeric(params?.[spec.freqKey], spec.defaultFreq), spec.freqMin, spec.freqMax),
    q: spec.qKey
      ? clamp(numeric(params?.[spec.qKey], spec.defaultQ ?? 1), spec.qMin ?? 0.3, spec.qMax ?? 10)
      : 0.7071,
  }));
}

export function readEqResponseBands(params: ParamValues | null | undefined) {
  return readEqBands(params).map(band => ({
    kind: band.spec.kind,
    frequency: band.frequency,
    gain: band.gain,
    q: band.q,
  }));
}

export function eqParamField(key: string): { band: EqBandSpec; field: EqParamField } | null {
  for (const band of EQ_BANDS) {
    if (key === band.gainKey) return { band, field: 'gain' };
    if (key === band.freqKey) return { band, field: 'frequency' };
    if (band.qKey && key === band.qKey) return { band, field: 'q' };
  }
  return null;
}

export function clampEqParam(band: EqBandSpec, field: EqParamField, value: ParamValue): number {
  const parsed = Number(value);
  const fallback = field === 'gain'
    ? band.defaultGain
    : field === 'frequency'
      ? band.defaultFreq
      : (band.defaultQ ?? 1);
  const safe = Number.isFinite(parsed) ? parsed : fallback;
  if (field === 'gain') return clamp(safe, band.gainMin, band.gainMax);
  if (field === 'frequency') return clamp(safe, band.freqMin, band.freqMax);
  return clamp(safe, band.qMin ?? 0.3, band.qMax ?? 10);
}

export function isEqNeutral(bands: EqBandValues[]): boolean {
  return bands.every(band => Math.abs(band.gain) < 1e-4);
}
