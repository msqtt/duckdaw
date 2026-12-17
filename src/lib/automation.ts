import type { AutomationLane, AutomationTarget, Bus, EffectInstanceData, Track } from '../store/dawStore';
import { MASTER_BUS_ID } from '../store/dawStore';
import { getEffectPlugin, getInstrumentPlugin } from './plugins/registry';
import { normToParam, paramToNorm } from './plugins/params';
import type { ParamSpec } from './plugins/types';

export interface AutomationContext {
  tracks: Track[];
  buses: Bus[];
  masterInserts: EffectInstanceData[];
  masterVolume: number;
}

export interface AutomationDescriptor {
  key: string;
  label: string;
  target: AutomationTarget;
  spec: ParamSpec;
}

export function automationTargetKey(target: AutomationTarget): string {
  return [target.scope, target.trackId ?? '', target.busId ?? '', target.effectId ?? '', target.sendId ?? '', target.param].join('|');
}

export function sortAutomationPoints<T extends { beat: number }>(points: T[]): T[] {
  return [...points].sort((a, b) => a.beat - b.beat);
}

// Segments use the outgoing point's curve type. Exp interpolation stays in the
// positive domain and falls back to linear when either endpoint is non-positive.
export function evaluateAutomationLane(lane: Pick<AutomationLane, 'points'>, beat: number, fallback = 0): number {
  const points = lane.points;
  if (points.length === 0) return fallback;
  if (points.length === 1) return points[0].value;
  if (beat <= points[0].beat) return points[0].value;
  const last = points[points.length - 1];
  if (beat >= last.beat) return last.value;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (beat < a.beat || beat > b.beat) continue;
    const span = b.beat - a.beat;
    if (span <= 0) return b.value;
    const t = (beat - a.beat) / span;
    if (a.curve === 'hold') return a.value;
    if (a.curve === 'exp' && a.value > 0 && b.value > 0) {
      return a.value * Math.pow(b.value / a.value, t);
    }
    return a.value + (b.value - a.value) * t;
  }
  return last.value;
}

const volumeSpec = (value: number): ParamSpec => ({ key: 'volume', label: 'Volume', type: 'float', min: 0, max: 1.5, step: 0.01, default: value });
const panSpec = (value: number): ParamSpec => ({ key: 'pan', label: 'Pan', type: 'float', min: -1, max: 1, step: 0.01, default: value });
const sendSpec = (value: number): ParamSpec => ({ key: 'level', label: 'Send Level', type: 'float', min: 0, max: 1, step: 0.01, default: value });

function toNumericSpec(keyPrefix: string, spec: ParamSpec): ParamSpec | null {
  if (spec.type !== 'float' && spec.type !== 'int') return null;
  if (spec.min === undefined || spec.max === undefined) return null;
  return { ...spec, key: `${keyPrefix}${spec.key}` };
}

function parameterSpecs(targetBase: Partial<AutomationTarget>, specs: ParamSpec[]): { target: AutomationTarget; spec: ParamSpec }[] {
  const result: { target: AutomationTarget; spec: ParamSpec }[] = [];
  for (const spec of specs) {
    if (spec.type !== 'float' && spec.type !== 'int') continue;
    if (spec.min === undefined || spec.max === undefined) continue;
    result.push({ target: { ...targetBase, param: spec.key } as AutomationTarget, spec });
  }
  return result;
}

export function listAutomationTargets(ctx: AutomationContext): AutomationDescriptor[] {
  const result: AutomationDescriptor[] = [];
  const add = (key: string, label: string, target: AutomationTarget, spec: ParamSpec) => result.push({ key, label, target, spec });

  for (const track of ctx.tracks) {
    add(`track:${track.id}:volume`, `${track.name} · Volume`, { scope: 'track', trackId: track.id, param: 'volume' }, volumeSpec(track.volume));
    add(`track:${track.id}:pan`, `${track.name} · Pan`, { scope: 'track', trackId: track.id, param: 'pan' }, panSpec(track.pan));
    add(`track:${track.id}:reverb`, `${track.name} · Reverb Send`, { scope: 'track', trackId: track.id, param: 'reverb' }, { key: 'reverb', label: 'Reverb Send', type: 'float', min: 0, max: 1, step: 0.01, default: track.reverb ?? 0 });
    add(`track:${track.id}:delay`, `${track.name} · Delay Send`, { scope: 'track', trackId: track.id, param: 'delay' }, { key: 'delay', label: 'Delay Send', type: 'float', min: 0, max: 1, step: 0.01, default: track.delay ?? 0 });
    for (const send of track.sends ?? []) {
      const bus = ctx.buses.find(candidate => candidate.id === send.busId);
      add(`send:${track.id}:${send.id}`, `${track.name} · ${bus?.name ?? 'Bus'} Send`, { scope: 'send', trackId: track.id, sendId: send.id, param: 'level' }, sendSpec(send.level));
    }
    for (const effect of track.insertEffects ?? []) {
      const plugin = getEffectPlugin(effect.pluginId);
      if (!plugin) continue;
      for (const { target, spec } of parameterSpecs({ scope: 'insert', trackId: track.id, effectId: effect.id }, plugin.params)) {
        add(`insert:${track.id}:${effect.id}:${spec.key}`, `${track.name} · ${plugin.name} · ${spec.label}`, target, spec);
      }
    }
    if (track.type === 'midi') {
      const plugin = getInstrumentPlugin(track.instrument ?? 'synth');
      if (plugin) {
        for (const { target, spec } of parameterSpecs({ scope: 'instrument', trackId: track.id }, plugin.params)) {
          add(`instrument:${track.id}:${spec.key}`, `${track.name} · ${plugin.name} · ${spec.label}`, target, spec);
        }
      }
    }
  }

  for (const bus of ctx.buses) {
    add(`bus:${bus.id}:volume`, `${bus.name} · Volume`, { scope: 'bus', busId: bus.id, param: 'volume' }, volumeSpec(bus.volume));
    add(`bus:${bus.id}:pan`, `${bus.name} · Pan`, { scope: 'bus', busId: bus.id, param: 'pan' }, panSpec(bus.pan));
    for (const effect of bus.insertEffects) {
      const plugin = getEffectPlugin(effect.pluginId);
      if (!plugin) continue;
      for (const { target, spec } of parameterSpecs({ scope: 'insert', busId: bus.id, effectId: effect.id }, plugin.params)) {
        add(`insert:${bus.id}:${effect.id}:${spec.key}`, `${bus.name} · ${plugin.name} · ${spec.label}`, target, spec);
      }
    }
  }

  add('master:volume', 'Master · Volume', { scope: 'master', param: 'volume' }, volumeSpec(ctx.masterVolume));
  for (const effect of ctx.masterInserts) {
    const plugin = getEffectPlugin(effect.pluginId);
    if (!plugin) continue;
    for (const { target, spec } of parameterSpecs({ scope: 'insert', effectId: effect.id }, plugin.params)) {
      add(`insert:master:${effect.id}:${spec.key}`, `Master · ${plugin.name} · ${spec.label}`, target, spec);
    }
  }
  return result;
}

export function resolveAutomationDescriptor(target: AutomationTarget, ctx: AutomationContext): AutomationDescriptor | null {
  return listAutomationTargets(ctx).find(descriptor => automationTargetKey(descriptor.target) === automationTargetKey(target)) ?? null;
}

export function defaultAutomationValue(ctx: AutomationContext, key: string): number {
  const descriptor = listAutomationTargets(ctx).find(candidate => candidate.key === key);
  if (!descriptor) return 0.5;
  return paramToNorm(descriptor.spec, Number(descriptor.spec.default));
}

export function automationActualValue(descriptor: AutomationDescriptor, norm: number): number {
  return normToParam(descriptor.spec, norm);
}

export function formatAutomationValue(descriptor: AutomationDescriptor, norm: number): string {
  const actual = automationActualValue(descriptor, norm);
  const digits = descriptor.spec.type === 'int' ? 0 : Math.abs(actual) < 1 && actual !== 0 ? 2 : 1;
  return `${actual.toFixed(digits)}${descriptor.spec.unit ? ` ${descriptor.spec.unit}` : ''}`;
}

export interface AutomationTickValue {
  descriptor: AutomationDescriptor;
  norm: number;
  actual: number;
}

export function automationValuesAtBeat(lanes: AutomationLane[], ctx: AutomationContext, beat: number): AutomationTickValue[] {
  const result: AutomationTickValue[] = [];
  for (const lane of lanes) {
    if (!lane.armed) continue;
    const descriptor = resolveAutomationDescriptor(lane.target, ctx);
    if (!descriptor || lane.points.length === 0) continue;
    const norm = Math.min(1, Math.max(0, evaluateAutomationLane(lane, beat)));
    result.push({ descriptor, norm, actual: automationActualValue(descriptor, norm) });
  }
  return result;
}

// Unused helper kept for callers needing target labels in menus.
export function describeAutomationTarget(target: AutomationTarget, ctx: AutomationContext): string {
  return resolveAutomationDescriptor(target, ctx)?.label ?? `${target.scope} ${target.param}`;
}

export { MASTER_BUS_ID, toNumericSpec };

export interface AutomatableTransport {
  getTicksAtTime?: (time: number) => number;
  PPQ?: number;
  ticks?: number;
}

export function beatAtTransportTime(transport: AutomatableTransport, time: number): number {
  try {
    if (typeof transport.getTicksAtTime === 'function' && transport.PPQ) {
      return transport.getTicksAtTime(time) / transport.PPQ;
    }
  } catch { /* fall back to current ticks */ }
  return (transport.ticks ?? 0) / (transport.PPQ ?? 192);
}
