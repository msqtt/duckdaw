import { describe, expect, it } from 'vitest';
import {
  automationActualValue,
  automationValuesAtBeat,
  busAutomationTarget,
  evaluateAutomationLane,
  insertAutomationTarget,
  instrumentAutomationTarget,
  listAutomationTargets,
  masterAutomationTarget,
  resolveAutomationDescriptor,
  sendAutomationTarget,
  trackAutomationTarget,
} from './automation';
import { isAutomatableSpec, visiblePluginParams } from './plugins/params';
import { supportsInstrumentEnvelope } from './plugins/envelope';
import { listEffectPlugins, listInstrumentPlugins } from './plugins/registry';
import type { AutomationLane, Bus, EffectInstanceData, InstrumentType, Track } from '../store/dawStore';
import './plugins/builtins';

const track = (overrides: Partial<Track> = {}): Track => ({
  id: 't1', name: 'Lead', type: 'midi', volume: 0.8, pan: 0, isMuted: false, isSolo: false,
  color: '#fff', reverb: 0, delay: 0,
  insertEffects: [{ id: 'fx1', pluginId: 'filter', params: { cutoff: 1000 }, bypass: false }],
  ...overrides,
});

const lane = (overrides: Partial<AutomationLane> = {}): AutomationLane => ({
  id: 'l1', target: { scope: 'track', trackId: 't1', param: 'volume' }, points: [], visible: true, armed: true, ...overrides,
});

const bus = (overrides: Partial<Bus> = {}): Bus => ({
  id: 'bus1', name: 'FX Bus', volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#fff',
  insertEffects: [], outputBus: 'master', ...overrides,
});

describe('automation evaluation', () => {
  const base = { id: 'l', target: { scope: 'track' as const, trackId: 't1', param: 'volume' }, visible: true, armed: true };
  const points = [
    { id: 'a', beat: 0, value: 0, curve: 'linear' as const },
    { id: 'b', beat: 4, value: 1, curve: 'hold' as const },
    { id: 'c', beat: 8, value: 0.5, curve: 'exp' as const },
    { id: 'd', beat: 12, value: 0.25, curve: 'linear' as const },
  ];

  it('handles linear, hold and exp segments with clamping outside the range', () => {
    expect(evaluateAutomationLane({ points }, -2)).toBe(0);
    expect(evaluateAutomationLane({ points }, 2)).toBeCloseTo(0.5, 5);
    expect(evaluateAutomationLane({ points }, 5)).toBe(1);
    expect(evaluateAutomationLane({ points }, 6)).toBe(1);
    expect(evaluateAutomationLane({ points }, 10)).toBeCloseTo(Math.sqrt(0.5 * 0.25), 5);
    expect(evaluateAutomationLane({ points }, 14)).toBe(0.25);
    expect(evaluateAutomationLane({ points: [] }, 4, 0.7)).toBe(0.7);
    expect(evaluateAutomationLane({ ...base, points: [{ id: 'x', beat: 2, value: 0.3, curve: 'linear' }] }, 0)).toBe(0.3);
  });

  it('resolves track, send, insert and master targets with correct specs', () => {
    const tracks = [track({ sends: [{ id: 's1', busId: 'bus-reverb', level: 0.4, preFader: false }] })];
    const buses: Bus[] = [{ id: 'bus-reverb', name: 'Reverb', volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#fff', insertEffects: [], outputBus: 'master' }];
    const targets = listAutomationTargets({ tracks, buses, masterInserts: [], masterVolume: 0.8 });
    const keys = targets.map(t => t.key);
    expect(keys).toContain('track:t1:volume');
    expect(keys).toContain('send:t1:s1');
    expect(keys).toContain('insert:t1:fx1:cutoff');
    expect(keys).toContain('master:volume');
    const cutoff = targets.find(t => t.key === 'insert:t1:fx1:cutoff')!;
    expect(cutoff.spec.min).toBe(20);
    expect(cutoff.spec.max).toBe(18000);
  });

  it('computes normalized and actual values per tick and skips disarmed lanes', () => {
    const tracks = [track()];
    const ctx = { tracks, buses: [], masterInserts: [], masterVolume: 0.8 };
    const lanes = [lane({ points }), lane({ id: 'l2', armed: false, points })];
    const values = automationValuesAtBeat(lanes, ctx, 4);
    expect(values).toHaveLength(1);
    expect(values[0].actual).toBeCloseTo(1.5, 5);
  });
});

describe('automation target + plugin contract', () => {
  it('addresses the same lane through constructors and the generated target list', () => {
    const inserts: EffectInstanceData[] = [
      { id: 'fx1', pluginId: 'filter', params: {}, bypass: false },
      { id: 'fx2', pluginId: 'compressor', params: {}, bypass: false },
    ];
    const ctx = {
      tracks: [track({ sends: [{ id: 's1', busId: 'bus1', level: 0.4, preFader: false }] }), track({ id: 't2', name: 'Pad', type: 'midi', instrument: 'pad' })],
      buses: [bus({ insertEffects: inserts })],
      masterInserts: inserts,
      masterVolume: 0.8,
    };
    const expectResolved = (target: Parameters<typeof resolveAutomationDescriptor>[0]) => {
      const descriptor = resolveAutomationDescriptor(target, ctx);
      expect(descriptor, `unresolved ${JSON.stringify(target)}`).not.toBeNull();
      return descriptor!;
    };
    expect(expectResolved(trackAutomationTarget('t1', 'volume')).target).toEqual(trackAutomationTarget('t1', 'volume'));
    expect(expectResolved(busAutomationTarget('bus1', 'pan')).target).toEqual(busAutomationTarget('bus1', 'pan'));
    expect(expectResolved(masterAutomationTarget('volume')).target).toEqual(masterAutomationTarget('volume'));
    expect(expectResolved(sendAutomationTarget('t1', 's1')).target).toEqual(sendAutomationTarget('t1', 's1'));
    expect(expectResolved(instrumentAutomationTarget('t1', 'env.attack')).target).toEqual(instrumentAutomationTarget('t1', 'env.attack'));
    expect(expectResolved(insertAutomationTarget({ kind: 'track', id: 't1' }, 'fx1', 'cutoff')).target).toEqual({ scope: 'insert', trackId: 't1', effectId: 'fx1', param: 'cutoff' });
    expect(expectResolved(insertAutomationTarget({ kind: 'bus', id: 'bus1' }, 'fx1', 'cutoff')).target).toEqual({ scope: 'insert', busId: 'bus1', effectId: 'fx1', param: 'cutoff' });
    expect(expectResolved(insertAutomationTarget({ kind: 'master' }, 'fx1', 'cutoff')).target).toEqual({ scope: 'insert', effectId: 'fx1', param: 'cutoff' });
  });

  it('generates env.* automation lanes for melodic instruments using the track envelope defaults', () => {
    const tracks = [track({ instrument: 'pad', env: { attack: 0.4, decay: 0.3, sustain: 0.6, release: 1.1 } })];
    const ctx = { tracks, buses: [], masterInserts: [], masterVolume: 0.8 };
    const targets = listAutomationTargets(ctx);
    for (const key of ['env.attack', 'env.decay', 'env.sustain', 'env.release']) {
      const descriptor = targets.find(candidate => candidate.key === `instrument:t1:${key}`);
      expect(descriptor, `missing ${key}`).toBeDefined();
      expect(descriptor!.target).toEqual(instrumentAutomationTarget('t1', key));
    }
    expect(targets.find(candidate => candidate.key === 'instrument:t1:env.attack')?.spec.default).toBe(0.4);
    expect(targets.find(candidate => candidate.key === 'instrument:t1:env.release')?.spec.max).toBe(4);
  });

  it('omits envelope targets for instruments that opt out and maps legacy plain ADSR lanes', () => {
    const drumCtx = { tracks: [track({ instrument: 'drum' })], buses: [], masterInserts: [], masterVolume: 0.8 };
    expect(listAutomationTargets(drumCtx).some(target => target.key.startsWith('instrument:t1:env.'))).toBe(false);

    const ctx = { tracks: [track({ instrument: 'synth' })], buses: [], masterInserts: [], masterVolume: 0.8 };
    const legacy: AutomationLane = {
      id: 'legacy', target: instrumentAutomationTarget('t1', 'attack'),
      points: [{ id: 'a', beat: 0, value: 0, curve: 'linear' }, { id: 'b', beat: 4, value: 1, curve: 'linear' }],
      visible: true, armed: true,
    };
    const values = automationValuesAtBeat([legacy], ctx, 2);
    expect(values).toHaveLength(1);
    expect(values[0].descriptor.target).toEqual(instrumentAutomationTarget('t1', 'env.attack'));
    expect(values[0].norm).toBeCloseTo(0.5, 5);
    expect(automationActualValue(values[0].descriptor, values[0].norm)).toBeCloseTo(1.0005, 5);
  });

  it('derives automation targets for every numeric parameter of every built-in instrument and effect', () => {
    const effects: EffectInstanceData[] = listEffectPlugins().map(plugin => ({
      id: `fx-${plugin.id}`, pluginId: plugin.id, params: {}, bypass: false,
    }));
    const tracks = listInstrumentPlugins().map(plugin => track({
      id: `track-${plugin.id}`, name: plugin.name, instrument: plugin.id as InstrumentType,
      insertEffects: effects,
    }));
    const ctx = {
      tracks,
      buses: [bus({ id: 'bus-auto', insertEffects: effects })],
      masterInserts: effects,
      masterVolume: 0.8,
    };
    const keys = new Set(listAutomationTargets(ctx).map(target => target.key));

    for (const plugin of listInstrumentPlugins()) {
      const supportsEnv = supportsInstrumentEnvelope(plugin);
      if (supportsEnv) {
        for (const field of ['attack', 'decay', 'sustain', 'release']) {
          expect(keys.has(`instrument:track-${plugin.id}:env.${field}`), `${plugin.id} env.${field}`).toBe(true);
        }
      } else {
        expect(keys.has(`instrument:track-${plugin.id}:env.attack`)).toBe(false);
      }
      for (const spec of visiblePluginParams(plugin.params, supportsEnv)) {
        if (!isAutomatableSpec(spec)) continue;
        expect(keys.has(`instrument:track-${plugin.id}:${spec.key}`), `${plugin.id}.${spec.key}`).toBe(true);
      }
    }

    for (const plugin of listEffectPlugins()) {
      for (const spec of plugin.params) {
        if (!isAutomatableSpec(spec)) continue;
        expect(keys.has(`insert:track-synth:fx-${plugin.id}:${spec.key}`), `track ${plugin.id}.${spec.key}`).toBe(true);
        expect(keys.has(`insert:bus-auto:fx-${plugin.id}:${spec.key}`), `bus ${plugin.id}.${spec.key}`).toBe(true);
        expect(keys.has(`insert:master:fx-${plugin.id}:${spec.key}`), `master ${plugin.id}.${spec.key}`).toBe(true);
      }
      const descriptor = resolveAutomationDescriptor(insertAutomationTarget({ kind: 'master' }, `fx-${plugin.id}`, 'bogus'), ctx);
      expect(descriptor).toBeNull();
    }
  });
});
