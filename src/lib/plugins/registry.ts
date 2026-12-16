import type { EffectPlugin, InstrumentPlugin } from './types';

// Compile-time registry: a third party writes a module conforming to the plugin
// contract and calls register* once (see builtins.ts). No runtime dynamic load.
const instrumentPlugins = new Map<string, InstrumentPlugin>();
const effectPlugins = new Map<string, EffectPlugin>();

// ids may carry a version suffix (reese@1); the registry keys on the base id so
// track.instrument / EffectInstanceData.pluginId stay stable across revisions.
const baseId = (id: string) => id.split('@')[0];

export function registerInstrumentPlugin(plugin: InstrumentPlugin): void {
  instrumentPlugins.set(baseId(plugin.id), plugin);
}

export function registerEffectPlugin(plugin: EffectPlugin): void {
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