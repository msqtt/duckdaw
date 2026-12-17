import { describe, expect, it } from 'vitest';
import {
  getEffectPlugin,
  getInstrumentPlugin,
  hasEffectPlugin,
  hasInstrumentPlugin,
  listEffectPlugins,
  listInstrumentPlugins,
  registerEffectPlugin,
  registerInstrumentPlugin,
  validatePluginParams,
} from './registry';
import { isAutomatableSpec, isNumericSpec, visiblePluginParams } from './params';
import { supportsInstrumentEnvelope } from './envelope';
import type { EffectPlugin, InstrumentPlugin, ParamSpec } from './types';
import './builtins';

const instrument: InstrumentPlugin = {
  id: 'test-inst@1', name: 'Test Inst', category: 'synth', version: 1, params: [],
  create: () => ({}) as never,
};
const effect: EffectPlugin = {
  id: 'test-fx@2', name: 'Test FX', category: 'filter', version: 2, params: [],
  create: () => ({}) as never,
};

const baseNumeric: ParamSpec = { key: 'gain', label: 'Gain', type: 'float', min: 0, max: 1, default: 0.5 };

describe('plugin registry', () => {
  it('registers and resolves plugins by base id (version suffix stripped)', () => {
    registerInstrumentPlugin(instrument);
    registerEffectPlugin(effect);
    expect(getInstrumentPlugin('test-inst')).toBe(instrument);
    expect(getInstrumentPlugin('test-inst@1')).toBe(instrument);
    expect(getEffectPlugin('test-fx')).toBe(effect);
    expect(hasInstrumentPlugin('test-inst')).toBe(true);
    expect(hasEffectPlugin('test-fx')).toBe(true);
  });

  it('lists registered plugins for the picker UI', () => {
    expect(listInstrumentPlugins()).toContain(instrument);
    expect(listEffectPlugins()).toContain(effect);
  });

  it('returns undefined for unknown ids', () => {
    expect(getInstrumentPlugin('nope')).toBeUndefined();
    expect(getEffectPlugin('nope')).toBeUndefined();
    expect(hasInstrumentPlugin('nope')).toBe(false);
    expect(hasEffectPlugin('nope')).toBe(false);
  });

  it('lets a later registration replace the same base id', () => {
    const v2: InstrumentPlugin = { ...instrument, id: 'test-inst@2', version: 2 };
    registerInstrumentPlugin(v2);
    expect(getInstrumentPlugin('test-inst')).toBe(v2);
  });

  it('rejects malformed parameter declarations at registration time', () => {
    expect(() => validatePluginParams('p', [baseNumeric, { ...baseNumeric }])).toThrow(/duplicate/);
    expect(() => validatePluginParams('p', [{ ...baseNumeric, min: undefined }])).toThrow(/min and max/);
    expect(() => validatePluginParams('p', [{ ...baseNumeric, min: 1, max: 1 }])).toThrow(/min < max/);
    expect(() => validatePluginParams('p', [{ ...baseNumeric, default: 2 }])).toThrow(/outside/);
    expect(() => validatePluginParams('p', [{ key: 'steps', label: 'Steps', type: 'int', min: 1, max: 4, default: 1.5 }])).toThrow(/integer/);
    expect(() => validatePluginParams('p', [{ ...baseNumeric, step: 0 }])).toThrow(/step/);
    expect(() => validatePluginParams('p', [{ key: 'mode', label: 'Mode', type: 'enum', default: 'x', options: [] }])).toThrow(/options/);
    expect(() => validatePluginParams('p', [{ key: 'mode', label: 'Mode', type: 'enum', default: 'x', options: [{ value: 'y', label: 'Y' }] }])).toThrow(/one of/);
    expect(() => validatePluginParams('p', [{ key: 'on', label: 'On', type: 'bool', default: 'yes' }])).toThrow(/boolean/);
    expect(() => registerInstrumentPlugin({ ...instrument, id: 'bad-inst', params: [{ ...baseNumeric, min: 2, max: 1 }] })).toThrow();
    expect(() => registerEffectPlugin({ ...effect, id: 'bad-fx', params: [{ ...baseNumeric, default: 5 }] })).toThrow();
  });

  it('keeps every built-in plugin within the automation parameter contract', () => {
    for (const plugin of [...listInstrumentPlugins(), ...listEffectPlugins()]) {
      const keys = plugin.params.map(spec => spec.key);
      expect(new Set(keys).size, `duplicate keys on ${plugin.id}`).toBe(keys.length);
      for (const spec of plugin.params) {
        if (spec.type === 'float' || spec.type === 'int') {
          expect(isNumericSpec(spec), `numeric bounds on ${plugin.id}.${spec.key}`).toBe(true);
          expect(isAutomatableSpec(spec), `numeric automation on ${plugin.id}.${spec.key}`).toBe(true);
        }
      }
    }
  });

  it('declares canonical envelope eligibility for every built-in instrument', () => {
    for (const plugin of listInstrumentPlugins()) {
      if (plugin.id === 'drum') {
        expect(supportsInstrumentEnvelope(plugin)).toBe(false);
      } else {
        expect(supportsInstrumentEnvelope(plugin)).toBe(true);
        // The shared track envelope replaces plugin-declared ADSR specs in editors/automation.
        const visibleKeys = visiblePluginParams(plugin.params, true).map(spec => spec.key);
        expect(visibleKeys).not.toContain('attack');
        expect(visibleKeys).not.toContain('decay');
        expect(visibleKeys).not.toContain('sustain');
        expect(visibleKeys).not.toContain('release');
      }
    }
  });
});
