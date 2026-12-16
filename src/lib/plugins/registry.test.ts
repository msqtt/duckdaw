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
} from './registry';
import type { EffectPlugin, InstrumentPlugin } from './types';

const instrument: InstrumentPlugin = {
  id: 'test-inst@1', name: 'Test Inst', category: 'synth', version: 1, params: [],
  create: () => ({}) as never,
};
const effect: EffectPlugin = {
  id: 'test-fx@2', name: 'Test FX', category: 'filter', version: 2, params: [],
  create: () => ({}) as never,
};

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
  });

  it('lets a later registration replace the same base id', () => {
    const v2: InstrumentPlugin = { ...instrument, id: 'test-inst@2', version: 2 };
    registerInstrumentPlugin(v2);
    expect(getInstrumentPlugin('test-inst')).toBe(v2);
  });
});