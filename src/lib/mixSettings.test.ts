import { describe, expect, it } from 'vitest';
import { createBusMixSettings, createTrackMixSettings, levelToDb, resolveAudibility, resolveRouting } from './mixSettings';
import type { Bus, Track } from '../store/dawStore';

const track = (over: Partial<Track> = {}): Track => ({
  id: 't1', name: 'T', type: 'midi', volume: 0.8, pan: 0, isMuted: false, isSolo: false,
  color: '#fff', reverb: 0, delay: 0, ...over,
});
const bus = (over: Partial<Bus> = {}): Bus => ({
  id: 'b1', name: 'B', volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#fff',
  insertEffects: [], outputBus: 'master', ...over,
});

describe('levelToDb', () => {
  it('maps zero to -Infinity and unity to 0dB', () => {
    expect(levelToDb(0)).toBe(-Infinity);
    expect(levelToDb(1)).toBe(0);
    expect(levelToDb(0.5)).toBeCloseTo(-6.0206, 3);
  });
});

describe('createTrackMixSettings / createBusMixSettings', () => {
  it('derives dB fader and carries legacy send scalars', () => {
    const mix = createTrackMixSettings(track({ volume: 0.5, reverb: 0.3, delay: 0.2 }));
    expect(mix.volumeDb).toBeCloseTo(-6.0206, 3);
    expect(mix.reverbWet).toBe(0.3);
    expect(mix.delayWet).toBe(0.2);
    expect(createBusMixSettings(bus({ volume: 0 })).volumeDb).toBe(-Infinity);
  });
});

describe('resolveAudibility', () => {
  it('respects mute when nothing is soloed', () => {
    const aud = resolveAudibility([track({ id: 'a' }), track({ id: 'b', isMuted: true })], [bus()]);
    expect(aud.get('a')).toBe(true);
    expect(aud.get('b')).toBe(false);
    expect(aud.get('b1')).toBe(true);
  });

  it('soloing a track silences siblings but opens its path bus', () => {
    const tracks = [track({ id: 'a', isSolo: true, outputBus: 'b1' }), track({ id: 'b', outputBus: 'b1' })];
    const aud = resolveAudibility(tracks, [bus({ id: 'b1' })]);
    expect(aud.get('a')).toBe(true);
    expect(aud.get('b')).toBe(false);
    expect(aud.get('b1')).toBe(true);
  });

  it('soloing a bus opens every track feeding it', () => {
    const tracks = [track({ id: 'a', outputBus: 'b1' }), track({ id: 'b', sends: [{ id: 's', busId: 'b1', level: 0.5, preFader: false }] }), track({ id: 'c' })];
    const aud = resolveAudibility(tracks, [bus({ id: 'b1', isSolo: true })]);
    expect(aud.get('a')).toBe(true);
    expect(aud.get('b')).toBe(true);
    expect(aud.get('c')).toBe(false);
    expect(aud.get('b1')).toBe(true);
  });

  it('soloing a bus follows nested upstream buses to their sources', () => {
    const tracks = [
      track({ id: 'a', outputBus: 'b2' }),
      track({ id: 'b', sends: [{ id: 's', busId: 'b1', level: 0.5, preFader: false }] }),
      track({ id: 'c' }),
    ];
    const buses = [
      bus({ id: 'b1', isSolo: true }),
      bus({ id: 'b2', outputBus: 'b1' }),
    ];
    const aud = resolveAudibility(tracks, buses);
    expect(aud.get('a')).toBe(true);
    expect(aud.get('b')).toBe(true);
    expect(aud.get('c')).toBe(false);
    expect(aud.get('b1')).toBe(true);
    expect(aud.get('b2')).toBe(true);
  });

  it('mute always wins over solo', () => {
    const aud = resolveAudibility([track({ id: 'a', isSolo: true, isMuted: true })], []);
    expect(aud.get('a')).toBe(false);
  });
});

describe('resolveRouting', () => {
  it('returns direct next hops', () => {
    const routing = resolveRouting([track({ id: 'a', outputBus: 'b1' })], [bus({ id: 'b1', outputBus: 'b2' }), bus({ id: 'b2' })]);
    expect(routing.get('a')).toBe('b1');
    expect(routing.get('b1')).toBe('b2');
    expect(routing.get('b2')).toBe('master');
  });

  it('breaks cycles back to master', () => {
    const routing = resolveRouting([], [bus({ id: 'b1', outputBus: 'b2' }), bus({ id: 'b2', outputBus: 'b1' })]);
    expect(routing.get('b1')).toBe('master');
    expect(routing.get('b2')).toBe('master');
  });

  it('falls back to master for unknown or self outputs', () => {
    const routing = resolveRouting([track({ id: 'a', outputBus: 'ghost' })], [bus({ id: 'b1', outputBus: 'b1' })]);
    expect(routing.get('a')).toBe('master');
    expect(routing.get('b1')).toBe('master');
  });
});