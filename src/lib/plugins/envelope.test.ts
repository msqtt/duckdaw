import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ENV,
  ENVELOPE_FIELDS,
  ENVELOPE_PARAM_PREFIX,
  ENVELOPE_PARAM_SPECS,
  applyEnvelopeParam,
  defaultEnvelopeFor,
  envelopeFieldForParam,
  envelopeParamSpecs,
  instrumentDefaultEnv,
  isEnvelopeParamKey,
  supportsInstrumentEnvelope,
} from './envelope';
import { isAutomatableSpec, isNumericSpec } from './params';
import type { EnvConfig } from '../../store/dawStore';
import './builtins';
import { getInstrumentPlugin } from './registry';

describe('canonical instrument envelope contract', () => {
  it('exposes env.* specs for all four amp-envelope stages', () => {
    expect(ENVELOPE_PARAM_SPECS.map(spec => spec.key)).toEqual(ENVELOPE_FIELDS.map(field => `${ENVELOPE_PARAM_PREFIX}${field}`));
    for (const spec of ENVELOPE_PARAM_SPECS) {
      expect(isNumericSpec(spec)).toBe(true);
      expect(isAutomatableSpec(spec)).toBe(true);
      expect(spec.min).toBeGreaterThanOrEqual(0);
      expect(spec.max).toBeGreaterThan(spec.min ?? 0);
      expect(envelopeFieldForParam(spec.key)).not.toBeNull();
      expect(isEnvelopeParamKey(spec.key)).toBe(true);
    }
    expect(envelopeFieldForParam('attack')).toBeNull();
    expect(isEnvelopeParamKey('env.bogus')).toBe(false);
  });

  it('uses DEFAULT_ENV for unknown instruments and per-instrument defaults for built-ins', () => {
    expect(defaultEnvelopeFor('does-not-exist')).toEqual(DEFAULT_ENV);
    expect(defaultEnvelopeFor()).toEqual(DEFAULT_ENV);
    expect(defaultEnvelopeFor('pad')).toEqual(instrumentDefaultEnv.pad);
    expect(defaultEnvelopeFor('pad')).not.toEqual(DEFAULT_ENV);
  });

  it('overrides spec defaults with the current track envelope', () => {
    const env: EnvConfig = { attack: 0.4, decay: 0.6, sustain: 0.3, release: 1.2 };
    const specs = envelopeParamSpecs(env);
    expect(specs.find(spec => spec.key === 'env.attack')?.default).toBe(0.4);
    expect(specs.find(spec => spec.key === 'env.sustain')?.default).toBe(0.3);
    expect(envelopeParamSpecs(null).map(spec => spec.default)).toEqual(
      ENVELOPE_PARAM_SPECS.map(spec => spec.default),
    );
  });

  it('applies env.* edits, clamps to spec bounds and ignores unrelated keys', () => {
    const env: EnvConfig = { ...DEFAULT_ENV };
    expect(applyEnvelopeParam(env, 'env.attack', 0.25)).toEqual({ ...DEFAULT_ENV, attack: 0.25 });
    expect(applyEnvelopeParam(env, 'env.attack', 99).attack).toBe(2);
    expect(applyEnvelopeParam(env, 'env.sustain', -1).sustain).toBe(0);
    expect(applyEnvelopeParam(env, 'env.release', Number.NaN)).toBe(env);
    expect(applyEnvelopeParam(env, 'cutoff', 0.5)).toBe(env);
  });

  it('enables the shared envelope for all melodic built-ins and opts drums out', () => {
    expect(supportsInstrumentEnvelope(undefined)).toBe(true);
    expect(supportsInstrumentEnvelope({})).toBe(true);
    expect(supportsInstrumentEnvelope({ supportsEnvelope: false })).toBe(false);
    expect(getInstrumentPlugin('drum')?.supportsEnvelope).toBe(false);
    for (const id of ['piano', 'synth', 'bass', 'supersaw', 'growl', 'pluck', 'pad', 'reese', 'wobble', 'sub', 'screech', 'fm']) {
      const plugin = getInstrumentPlugin(id);
      expect(plugin, `missing built-in instrument ${id}`).toBeDefined();
      expect(supportsInstrumentEnvelope(plugin)).toBe(true);
      expect(instrumentDefaultEnv[id], `missing default envelope for ${id}`).toBeDefined();
    }
  });
});
