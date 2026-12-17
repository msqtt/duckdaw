import type { AutomationLane, AutomationTarget, Bus, EffectInstanceData, EffectTarget, Track } from '../store/dawStore';
import { MASTER_BUS_ID } from '../store/dawStore';
import { getEffectPlugin, getInstrumentPlugin } from './plugins/registry';
import { isAutomatableSpec, normToParam, paramToNorm, visiblePluginParams } from './plugins/params';
import { envelopeFieldForParam, envelopeParamSpecs, defaultEnvelopeFor, supportsInstrumentEnvelope } from './plugins/envelope';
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

// Shared target constructors so editors, mixer controls and the target list
// always address the same lane.
export function trackAutomationTarget(trackId: string, param: string): AutomationTarget {
  return { scope: 'track', trackId, param };
}

export function busAutomationTarget(busId: string, param: string): AutomationTarget {
  return { scope: 'bus', busId, param };
}

export function masterAutomationTarget(param: string): AutomationTarget {
  return { scope: 'master', param };
}

export function sendAutomationTarget(trackId: string, sendId: string): AutomationTarget {
  return { scope: 'send', trackId, sendId, param: 'level' };
}

export function instrumentAutomationTarget(trackId: string, param: string): AutomationTarget {
  return { scope: 'instrument', trackId, param };
}

export function insertAutomationTarget(target: EffectTarget, effectId: string, param: string): AutomationTarget {
  if (target.kind === 'track') return { scope: 'insert', trackId: target.id, effectId, param };
  if (target.kind === 'bus') return { scope: 'insert', busId: target.id, effectId, param };
  return { scope: 'insert', effectId, param };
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
    if (!isAutomatableSpec(spec)) continue;
    result.push({ target: { ...targetBase, param: spec.key } as AutomationTarget, spec });
  }
  return result;
}

function addEffectTargets(
  result: AutomationDescriptor[],
  effectList: EffectInstanceData[],
  targetBase: Partial<AutomationTarget>,
  keyFor: (effect: EffectInstanceData, key: string) => string,
  labelPrefix: string,
) {
  for (const effect of effectList) {
    const plugin = getEffectPlugin(effect.pluginId);
    if (!plugin) continue;
    for (const { target, spec } of parameterSpecs({ ...targetBase, effectId: effect.id }, plugin.params)) {
      result.push({
        key: keyFor(effect, spec.key),
        label: `${labelPrefix}${plugin.name} · ${spec.label}`,
        target,
        spec,
      });
    }
  }
}

export function listAutomationTargets(ctx: AutomationContext): AutomationDescriptor[] {
  const result: AutomationDescriptor[] = [];
  const add = (key: string, label: string, target: AutomationTarget, spec: ParamSpec) => result.push({ key, label, target, spec });

  for (const track of ctx.tracks) {
    add(`track:${track.id}:volume`, `${track.name} · Volume`, trackAutomationTarget(track.id, 'volume'), volumeSpec(track.volume));
    add(`track:${track.id}:pan`, `${track.name} · Pan`, trackAutomationTarget(track.id, 'pan'), panSpec(track.pan));
    add(`track:${track.id}:reverb`, `${track.name} · Reverb Send`, trackAutomationTarget(track.id, 'reverb'), { key: 'reverb', label: 'Reverb Send', type: 'float', min: 0, max: 1, step: 0.01, default: track.reverb ?? 0 });
    add(`track:${track.id}:delay`, `${track.name} · Delay Send`, trackAutomationTarget(track.id, 'delay'), { key: 'delay', label: 'Delay Send', type: 'float', min: 0, max: 1, step: 0.01, default: track.delay ?? 0 });
    for (const send of track.sends ?? []) {
      const bus = ctx.buses.find(candidate => candidate.id === send.busId);
      add(`send:${track.id}:${send.id}`, `${track.name} · ${bus?.name ?? 'Bus'} Send`, sendAutomationTarget(track.id, send.id), sendSpec(send.level));
    }
    addEffectTargets(
      result,
      track.insertEffects ?? [],
      { scope: 'insert', trackId: track.id },
      (effect, key) => `insert:${track.id}:${effect.id}:${key}`,
      `${track.name} · `,
    );
    if (track.type === 'midi') {
      const instrumentId = track.instrument ?? 'synth';
      const plugin = getInstrumentPlugin(instrumentId);
      if (plugin) {
        const supportsEnv = supportsInstrumentEnvelope(plugin);
        if (supportsEnv) {
          const env = { ...defaultEnvelopeFor(instrumentId), ...(track.env ?? {}) };
          for (const spec of envelopeParamSpecs(env)) {
            add(
              `instrument:${track.id}:${spec.key}`,
              `${track.name} · ${plugin.name} · Envelope · ${spec.label}`,
              instrumentAutomationTarget(track.id, spec.key),
              spec,
            );
          }
        }
        const visibleParams = visiblePluginParams(plugin.params, supportsEnv);
        for (const { target, spec } of parameterSpecs({ scope: 'instrument', trackId: track.id }, visibleParams)) {
          add(`instrument:${track.id}:${spec.key}`, `${track.name} · ${plugin.name} · ${spec.label}`, target, spec);
        }
      }
    }
  }

  for (const bus of ctx.buses) {
    add(`bus:${bus.id}:volume`, `${bus.name} · Volume`, busAutomationTarget(bus.id, 'volume'), volumeSpec(bus.volume));
    add(`bus:${bus.id}:pan`, `${bus.name} · Pan`, busAutomationTarget(bus.id, 'pan'), panSpec(bus.pan));
    addEffectTargets(
      result,
      bus.insertEffects,
      { scope: 'insert', busId: bus.id },
      (effect, key) => `insert:${bus.id}:${effect.id}:${key}`,
      `${bus.name} · `,
    );
  }

  add('master:volume', 'Master · Volume', masterAutomationTarget('volume'), volumeSpec(ctx.masterVolume));
  addEffectTargets(
    result,
    ctx.masterInserts,
    { scope: 'insert' },
    (effect, key) => `insert:master:${effect.id}:${key}`,
    'Master · ',
  );
  return result;
}

export function resolveAutomationDescriptor(target: AutomationTarget, ctx: AutomationContext): AutomationDescriptor | null {
  const descriptors = listAutomationTargets(ctx);
  const key = automationTargetKey(target);
  const direct = descriptors.find(descriptor => automationTargetKey(descriptor.target) === key);
  if (direct) return direct;
  // Legacy lanes targeting plain amp-envelope keys map onto the canonical env.* targets.
  if (target.scope === 'instrument' && envelopeFieldForParam(target.param) === null) {
    const envKey = `env.${target.param}`;
    if (envelopeFieldForParam(envKey) !== null) {
      return descriptors.find(descriptor => automationTargetKey(descriptor.target) === automationTargetKey({ ...target, param: envKey })) ?? null;
    }
  }
  return null;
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
