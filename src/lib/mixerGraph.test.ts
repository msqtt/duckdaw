import { describe, expect, it } from 'vitest';
import type { Bus, Track } from '../store/dawStore';
import { MASTER_BUS_ID } from '../store/dawStore';
import {
  buildMixerGraphEdges,
  curveMidpoint,
  curvePath,
  defaultGraphPositions,
  edgeAnchors,
  effectiveSends,
  graphBusNodeId,
  graphMasterNodeId,
  graphTrackNodeId,
  normalizeSignalDb,
  planGraphConnection,
  sendSignalDb,
} from './mixerGraph';

const track = (overrides: Partial<Track> = {}): Track => ({
  id: 't1', name: 'Track', type: 'midi', volume: 0.8, pan: 0, isMuted: false, isSolo: false,
  color: '#22c55e', reverb: 0, delay: 0, ...overrides,
});

const bus = (id: string, overrides: Partial<Bus> = {}): Bus => ({
  id, name: id, volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#8b5cf6',
  insertEffects: [], outputBus: MASTER_BUS_ID, ...overrides,
});

describe('mixer graph helpers', () => {
  it('builds curved graph edges with one-to-many sends and deduplicates legacy sends', () => {
    const buses = [
      bus('bus-reverb', { name: 'Reverb' }),
      bus('bus-delay', { name: 'Delay', color: '#0ea5e9' }),
    ];
    const tracks = [
      track({
        id: 'bass', name: 'Bass', color: '#ef4444',
        sends: [
          { id: 's-rev', busId: 'bus-reverb', level: 0.4, preFader: false },
          { id: 's-dly', busId: 'bus-delay', level: 0.25, preFader: true },
        ],
        reverb: 0.9,
      }),
    ];

    const edges = buildMixerGraphEdges(tracks, buses);
    const sends = edges.filter(edge => edge.kind === 'send');
    expect(sends).toHaveLength(2);
    expect(sends.map(edge => edge.targetId).sort()).toEqual(['bus-delay', 'bus-reverb']);
    expect(sends.find(edge => edge.targetId === 'bus-reverb')).toMatchObject({ level: 0.4, sendId: 's-rev', preFader: false });
    expect(sends.find(edge => edge.targetId === 'bus-delay')).toMatchObject({ level: 0.25, sendId: 's-dly', preFader: true, color: '#0ea5e9' });
    expect(edges.find(edge => edge.id === 'output:track:bass')).toMatchObject({ targetNodeId: graphMasterNodeId() });
    expect(edges.find(edge => edge.id === 'output:bus:bus-reverb')).toMatchObject({ targetNodeId: graphMasterNodeId() });
    for (const edge of edges) {
      const geometry = edgeAnchors(edge, defaultGraphPositions(tracks, buses));
      expect(curvePath(geometry.start, geometry.end)).toMatch(/^M .+ C .+, .+, .+$/);
    }
  });

  it('exposes legacy reverb and delay scalars as effective sends', () => {
    const buses = [bus('bus-reverb'), bus('bus-delay')];
    const value = track({ reverb: 0.3, delay: 0.2 });
    const sends = effectiveSends(value, buses);
    expect(sends).toEqual([
      { id: '__reverb', busId: 'bus-reverb', level: 0.3, preFader: false, legacyField: 'reverb' },
      { id: '__delay', busId: 'bus-delay', level: 0.2, preFader: false, legacyField: 'delay' },
    ]);
    const edges = buildMixerGraphEdges([value], buses).filter(edge => edge.kind === 'send');
    expect(edges).toHaveLength(2);
    expect(edges.map(edge => edge.legacyField).sort()).toEqual(['delay', 'reverb']);
    expect(edges.every(edge => edge.sendId === undefined)).toBe(true);
  });

  it('creates cubic curves and midpoint coordinates for arbitrary node positions', () => {
    const start = { x: 100, y: 50 };
    const end = { x: 500, y: 130 };
    expect(curvePath(start, end)).toBe('M 100 50 C 300 50, 300 130, 500 130');
    const midpoint = curveMidpoint(start, end);
    expect(midpoint.x).toBeCloseTo(300, 5);
    expect(midpoint.y).toBeCloseTo(90, 5);
    const backwardPath = curvePath({ x: 500, y: 50 }, { x: 100, y: 50 });
    expect(backwardPath).toContain('C 790 50, -190 50, 100 50');
  });

  it('plans valid output and send drag connections and blocks cycles', () => {
    const buses = [
      bus('b1', { outputBus: 'b2' }),
      bus('b2', { outputBus: MASTER_BUS_ID }),
    ];
    const tracks = [track({ id: 't1', outputBus: 'b1', sends: [{ id: 's1', busId: 'b1', level: 0.5, preFader: false }] })];

    expect(planGraphConnection({ sourceNodeId: graphTrackNodeId('t1'), sourcePort: 'out', targetNodeId: graphMasterNodeId(), tracks, buses }))
      .toEqual({ kind: 'set-track-output', trackId: 't1', targetId: MASTER_BUS_ID });
    expect(planGraphConnection({ sourceNodeId: graphTrackNodeId('t1'), sourcePort: 'out', targetNodeId: graphBusNodeId('b1'), tracks, buses }))
      .toBeNull();
    expect(planGraphConnection({ sourceNodeId: graphTrackNodeId('t1'), sourcePort: 'out', targetNodeId: graphBusNodeId('b2'), tracks, buses }))
      .toEqual({ kind: 'set-track-output', trackId: 't1', targetId: 'b2' });
    expect(planGraphConnection({ sourceNodeId: graphTrackNodeId('t1'), sourcePort: 'out', targetNodeId: graphTrackNodeId('t1'), tracks, buses }))
      .toBeNull();
    expect(planGraphConnection({ sourceNodeId: graphTrackNodeId('t1'), sourcePort: 'send', targetNodeId: graphBusNodeId('b2'), tracks, buses }))
      .toEqual({ kind: 'add-send', trackId: 't1', busId: 'b2' });
    expect(planGraphConnection({ sourceNodeId: graphTrackNodeId('t1'), sourcePort: 'send', targetNodeId: graphBusNodeId('b1'), tracks, buses }))
      .toBeNull();
    expect(planGraphConnection({ sourceNodeId: graphTrackNodeId('t1'), sourcePort: 'send', targetNodeId: graphMasterNodeId(), tracks, buses }))
      .toBeNull();

    expect(planGraphConnection({ sourceNodeId: graphBusNodeId('b2'), sourcePort: 'out', targetNodeId: graphMasterNodeId(), tracks, buses }))
      .toBeNull();
    expect(planGraphConnection({ sourceNodeId: graphBusNodeId('b2'), sourcePort: 'out', targetNodeId: graphBusNodeId('b1'), tracks, buses }))
      .toBeNull();
    expect(planGraphConnection({ sourceNodeId: graphBusNodeId('b1'), sourcePort: 'out', targetNodeId: graphMasterNodeId(), tracks, buses }))
      .toEqual({ kind: 'set-bus-output', busId: 'b1', targetId: MASTER_BUS_ID });
    expect(planGraphConnection({ sourceNodeId: graphMasterNodeId(), sourcePort: 'out', targetNodeId: graphBusNodeId('b1'), tracks, buses }))
      .toBeNull();
  });

  it('normalizes meter levels and applies send attenuation for signal animation', () => {
    expect(normalizeSignalDb(-100)).toBe(0);
    expect(normalizeSignalDb(-60)).toBe(0);
    expect(normalizeSignalDb(0)).toBe(1);
    expect(normalizeSignalDb(-30)).toBeCloseTo(0.5, 5);
    expect(sendSignalDb(-12, 0.5)).toBeCloseTo(-18.0206, 3);
    expect(sendSignalDb(-12, 0)).toBe(-100);
  });

  it('lays out tracks, buses and master as separate columns', () => {
    const tracks = [track({ id: 'a' }), track({ id: 'b' })];
    const buses = [bus('b1'), bus('b2')];
    const positions = defaultGraphPositions(tracks, buses);
    expect(positions[graphTrackNodeId('a')].x).toBe(40);
    expect(positions[graphTrackNodeId('b')].y).toBeGreaterThan(positions[graphTrackNodeId('a')].y);
    expect(positions[graphBusNodeId('b1')].x).toBe(500);
    expect(positions[graphMasterNodeId()].x).toBe(960);
  });
});
