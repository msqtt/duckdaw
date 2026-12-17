import type { ParamSpec, ParamValue, ParamValues } from './types';

function coerce(spec: ParamSpec, raw: ParamValue | undefined | null): ParamValue {
  if (raw === undefined || raw === null) return spec.default;
  switch (spec.type) {
    case 'bool':
      if (typeof raw === 'boolean') return raw;
      return raw === 'true' || raw === 1;
    case 'enum': {
      const allowed = spec.options?.map(option => option.value) ?? [];
      return allowed.includes(raw as string | number) ? raw : spec.default;
    }
    case 'int':
    case 'float': {
      const numeric = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(numeric)) return spec.default;
      let value = spec.type === 'int' ? Math.round(numeric) : numeric;
      if (spec.min !== undefined) value = Math.max(spec.min, value);
      if (spec.max !== undefined) value = Math.min(spec.max, value);
      return value;
    }
    default:
      return spec.default;
  }
}

// Merge plugin defaults with stored values and clamp to the spec. Shared by the
// parameter UI and the engine so what you see is exactly what sounds.
export function resolveParams(specs: ParamSpec[], stored?: ParamValues | null): ParamValues {
  const resolved: ParamValues = {};
  for (const spec of specs) {
    resolved[spec.key] = coerce(spec, stored?.[spec.key]);
  }
  return resolved;
}

// Slider position <-> value mapping. Log taper keeps frequency/cutoff controls
// musically even across their range.
const AMP_ENVELOPE_KEYS = new Set(['attack', 'decay', 'sustain', 'release']);

// Tracks with a shared amp envelope edit it via track.env; hide plugin-declared
// ADSR specs so the UI never shows two conflicting sets of envelope controls.
export function visiblePluginParams(specs: ParamSpec[], hasTrackEnvelope: boolean): ParamSpec[] {
  if (!hasTrackEnvelope) return specs;
  return specs.filter(spec => !AMP_ENVELOPE_KEYS.has(spec.key));
}

export function isNumericSpec(spec: ParamSpec): boolean {
  return (spec.type === 'float' || spec.type === 'int')
    && typeof spec.min === 'number' && Number.isFinite(spec.min)
    && typeof spec.max === 'number' && Number.isFinite(spec.max);
}

export function isAutomatableSpec(spec: ParamSpec): boolean {
  return isNumericSpec(spec) && spec.automatable !== false;
}

export function paramToNorm(spec: ParamSpec, value: number): number {
  const min = spec.min ?? 0;
  const max = spec.max ?? 1;
  if (max <= min) return 0;
  const clamped = Math.min(max, Math.max(min, value));
  if (spec.taper === 'log' && min > 0) {
    return Math.log(clamped / min) / Math.log(max / min);
  }
  return (clamped - min) / (max - min);
}

export function normToParam(spec: ParamSpec, norm: number): number {
  const min = spec.min ?? 0;
  const max = spec.max ?? 1;
  const position = Math.min(1, Math.max(0, norm));
  if (spec.taper === 'log' && min > 0) {
    const value = min * Math.pow(max / min, position);
    return spec.type === 'int' ? Math.round(value) : value;
  }
  const value = min + position * (max - min);
  return spec.type === 'int' ? Math.round(value) : value;
}