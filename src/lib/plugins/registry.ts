import { isNumericSpec } from './params';
import type { EffectPlugin, InstrumentPlugin, ParamSpec } from './types';

// Compile-time registry: a third party writes a module conforming to the plugin
// contract and calls register* once (see builtins.ts). No runtime dynamic load.
const instrumentPlugins = new Map<string, InstrumentPlugin>();
const effectPlugins = new Map<string, EffectPlugin>();

// ids may carry a version suffix (reese@1); the registry keys on the base id so
// track.instrument / EffectInstanceData.pluginId stay stable across revisions.
const baseId = (id: string) => id.split('@')[0];

// Every plugin's declared params must be unambiguous so the generated editor,
// preset validation and automation target list stay in sync automatically.
export function validatePluginParams(pluginId: string, params: ParamSpec[]): void {
  const seen = new Set<string>();
  for (const spec of params) {
    if (!spec.key) throw new Error(`Plugin "${pluginId}" declares a parameter without a key`);
    if (seen.has(spec.key)) throw new Error(`Plugin "${pluginId}" declares duplicate parameter key "${spec.key}"`);
    seen.add(spec.key);
    if (spec.type === 'float' || spec.type === 'int') {
      if (!isNumericSpec(spec)) throw new Error(`Numeric parameter "${spec.key}" on "${pluginId}" requires finite min and max`);
      if ((spec.min as number) >= (spec.max as number)) throw new Error(`Numeric parameter "${spec.key}" on "${pluginId}" requires min < max`);
      const defaultNumber = Number(spec.default);
      if (!Number.isFinite(defaultNumber) || defaultNumber < (spec.min as number) || defaultNumber > (spec.max as number)) {
        throw new Error(`Numeric parameter "${spec.key}" on "${pluginId}" has a default outside [min, max]`);
      }
      if (spec.type === 'int' && !Number.isInteger(defaultNumber)) throw new Error(`Int parameter "${spec.key}" on "${pluginId}" requires an integer default`);
      if (spec.step !== undefined && (!Number.isFinite(spec.step) || spec.step <= 0)) throw new Error(`Parameter "${spec.key}" on "${pluginId}" has an invalid step`);
    } else if (spec.type === 'enum') {
      const options = spec.options ?? [];
      if (options.length === 0) throw new Error(`Enum parameter "${spec.key}" on "${pluginId}" must declare options`);
      if (!options.some(option => option.value === spec.default)) throw new Error(`Enum parameter "${spec.key}" on "${pluginId}" default must be one of its options`);
    } else if (spec.type === 'bool' && typeof spec.default !== 'boolean') {
      throw new Error(`Bool parameter "${spec.key}" on "${pluginId}" requires a boolean default`);
    }
  }
}

export function registerInstrumentPlugin(plugin: InstrumentPlugin): void {
  validatePluginParams(plugin.id, plugin.params);
  instrumentPlugins.set(baseId(plugin.id), plugin);
}

export function registerEffectPlugin(plugin: EffectPlugin): void {
  validatePluginParams(plugin.id, plugin.params);
  effectPlugins.set(baseId(plugin.id), plugin);
}

export function getInstrumentPlugin(id: string): InstrumentPlugin | undefined {
  return instrumentPlugins.get(baseId(id));
}

export function getEffectPlugin(id: string): EffectPlugin | undefined {
  return effectPlugins.get(baseId(id));
}

export function listInstrumentPlugins(): InstrumentPlugin[] {
  return [...instrumentPlugins.values()];
}

export function listEffectPlugins(): EffectPlugin[] {
  return [...effectPlugins.values()];
}

export function hasInstrumentPlugin(id: string): boolean {
  return instrumentPlugins.has(baseId(id));
}

export function hasEffectPlugin(id: string): boolean {
  return effectPlugins.has(baseId(id));
}