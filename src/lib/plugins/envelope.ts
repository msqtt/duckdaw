import type { EnvConfig } from '../../store/dawStore';
import type { InstrumentPlugin, ParamSpec } from './types';

export const ENVELOPE_PARAM_PREFIX = 'env.';
export type EnvelopeField = keyof EnvConfig;
export const ENVELOPE_FIELDS: EnvelopeField[] = ['attack', 'decay', 'sustain', 'release'];

export const DEFAULT_ENV: EnvConfig = { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.5 };

// Default amp envelope per built-in instrument. Third-party plugins that omit
// supportsEnvelope fall back to DEFAULT_ENV.
export const instrumentDefaultEnv: Record<string, EnvConfig> = {
  piano: { attack: 0.02, decay: 1, sustain: 0.4, release: 1 },
  synth: { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.5 },
  bass: { attack: 0.05, decay: 0.3, sustain: 0.2, release: 1 },
  supersaw: { attack: 0.01, decay: 0.25, sustain: 0.7, release: 0.35 },
  growl: { attack: 0.01, decay: 0.2, sustain: 0.8, release: 0.15 },
  pluck: { attack: 0.002, decay: 0.25, sustain: 0.1, release: 0.2 },
  pad: { attack: 0.5, decay: 0.5, sustain: 0.7, release: 1.8 },
  reese: { attack: 0.02, decay: 0.2, sustain: 0.8, release: 0.2 },
  wobble: { attack: 0.01, decay: 0.2, sustain: 0.9, release: 0.15 },
  sub: { attack: 0.01, decay: 0.3, sustain: 0.9, release: 0.2 },
  screech: { attack: 0.005, decay: 0.2, sustain: 0.7, release: 0.12 },
  fm: { attack: 0.01, decay: 0.2, sustain: 0.8, release: 0.2 },
  omni: { attack: 0.01, decay: 0.25, sustain: 0.7, release: 0.35 },
  sampler: { attack: 0.005, decay: 0.2, sustain: 1, release: 0.2 },
};

export function defaultEnvelopeFor(instrument?: string): EnvConfig {
  return instrumentDefaultEnv[instrument ?? 'synth'] ?? DEFAULT_ENV;
}

export function supportsInstrumentEnvelope(plugin?: Pick<InstrumentPlugin, 'supportsEnvelope'> | null): boolean {
  return plugin?.supportsEnvelope !== false;
}

// Canonical amp-envelope parameter contract. Keys use the "env." prefix so the
// instrument's plugin parameters and the track-level envelope never collide.
export const ENVELOPE_PARAM_SPECS: ParamSpec[] = [
  { key: 'env.attack', label: 'Attack', type: 'float', min: 0.001, max: 2, step: 0.001, default: DEFAULT_ENV.attack, unit: 's', group: 'Envelope' },
  { key: 'env.decay', label: 'Decay', type: 'float', min: 0.01, max: 2, step: 0.01, default: DEFAULT_ENV.decay, unit: 's', group: 'Envelope' },
  { key: 'env.sustain', label: 'Sustain', type: 'float', min: 0, max: 1, step: 0.01, default: DEFAULT_ENV.sustain, group: 'Envelope' },
  { key: 'env.release', label: 'Release', type: 'float', min: 0.01, max: 4, step: 0.01, default: DEFAULT_ENV.release, unit: 's', group: 'Envelope' },
];

export function envelopeParamSpecs(env?: Partial<EnvConfig> | null): ParamSpec[] {
  return ENVELOPE_PARAM_SPECS.map(spec => {
    const field = envelopeFieldForParam(spec.key);
    const value = field && env ? env[field] : undefined;
    return typeof value === 'number' ? { ...spec, default: value } : { ...spec };
  });
}

export function envelopeFieldForParam(key: string): EnvelopeField | null {
  if (!key.startsWith(ENVELOPE_PARAM_PREFIX)) return null;
  const field = key.slice(ENVELOPE_PARAM_PREFIX.length) as EnvelopeField;
  return ENVELOPE_FIELDS.includes(field) ? field : null;
}

export function isEnvelopeParamKey(key: string): boolean {
  return envelopeFieldForParam(key) !== null;
}

export function applyEnvelopeParam(env: EnvConfig, key: string, value: number): EnvConfig {
  const field = envelopeFieldForParam(key);
  if (!field || !Number.isFinite(value)) return env;
  const spec = ENVELOPE_PARAM_SPECS.find(candidate => candidate.key === key);
  const clamped = spec && typeof spec.min === 'number' && typeof spec.max === 'number'
    ? Math.min(spec.max, Math.max(spec.min, value))
    : value;
  return { ...env, [field]: clamped };
}
