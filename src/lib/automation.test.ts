import { describe, expect, it } from 'vitest';
import { automationValuesAtBeat, evaluateAutomationLane, listAutomationTargets } from './automation';
import type { AutomationLane, Bus, Track } from '../store/dawStore';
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
