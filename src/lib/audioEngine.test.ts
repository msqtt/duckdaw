import { describe, expect, it, vi } from 'vitest';

const disposed = vi.hoisted(() => ({
  channel: vi.fn(),
  meter: vi.fn(),
  reverb: vi.fn(),
  delay: vi.fn(),
}));

vi.mock('tone', () => {
  class BaseNode {
    connect() { return this; }
    chain() { return this; }
    disconnect() { return this; }
    toDestination() { return this; }
    disposed = false;
    dispose() { this.disposed = true; }
  }
  class Channel extends BaseNode {
    volume = { value: 0 };
    pan = { value: 0 };
    mute = false;
    solo = false;
    dispose() { disposed.channel(); }
  }
  class Meter extends BaseNode {
    getValue() { return -100; }
    dispose() { disposed.meter(); }
  }
  class Reverb extends BaseNode {
    wet = { value: 0 };
    decay = 2;
    preDelay = 0.01;
    ready = Promise.resolve();
    dispose() { disposed.reverb(); }
  }
  class FeedbackDelay extends BaseNode {
    wet = { value: 0 };
    delayTime = { value: '8n' };
    feedback = { value: 0.3 };
    dispose() { disposed.delay(); }
  }
  class UserMedia extends BaseNode {
    async open() {}
    close() {}
  }
  const param = () => ({ value: 0 });
  return {
    Channel,
    Meter,
    Reverb,
    FeedbackDelay,
    UserMedia,
    Limiter: class extends BaseNode { threshold = param(); },
    Compressor: class extends BaseNode { threshold = param(); ratio = param(); attack = param(); release = param(); knee = param(); },
    EQ3: class extends BaseNode { low = param(); mid = param(); high = param(); lowFrequency = param(); highFrequency = param(); },
    BiquadFilter: class extends BaseNode { frequency = param(); Q = param(); gain = param(); type = 'peaking'; },
    Distortion: class extends BaseNode { distortion = 0; wet = param(); },
    BitCrusher: class extends BaseNode { bits = param(); wet = param(); },
    Volume: class extends BaseNode { volume = param(); },
    WaveShaper: class extends BaseNode {},
    Gain: class extends BaseNode { gain = { value: 1 }; },
    Filter: class extends BaseNode { Q = param(); frequency = param(); type = 'lowpass'; rolloff = -24; },
    LFO: class extends BaseNode { frequency = { value: 0 }; start() { return this; } },
    Destination: { connect: vi.fn(), volume: { value: 0 } },
    Transport: {
      bpm: { value: 120 },
      timeSignature: [4, 4],
      state: 'stopped',
      ticks: 0,
      position: '0:0:0',
      loop: false,
      start: vi.fn(), pause: vi.fn(), stop: vi.fn(), cancel: vi.fn(),
    },
    PolySynth: class extends BaseNode { set() { return this; } triggerAttackRelease() {} },
    Synth: class extends BaseNode {},
    MonoSynth: class extends BaseNode {},
    FMSynth: class extends BaseNode {},
    NoiseSynth: class extends BaseNode {},
    Sampler: class extends BaseNode {},
    MembraneSynth: class extends BaseNode {},
    Player: class extends BaseNode { url?: string; constructor(opts?: { url?: string }) { super(); this.url = opts?.url; } sync() { return this; } start() { return this; } },
    Part: class extends BaseNode { events: unknown[]; constructor(events: unknown[]) { super(); this.events = events; } start() { return this; } },
    Loop: class extends BaseNode {},
    getContext: () => ({ sampleRate: 44100, lookAhead: 0 }),
    context: { createMediaStreamDestination: () => ({ stream: {} }) },
    start: vi.fn(),
  };
});

import { engine } from './audioEngine';
import * as Tone from 'tone';
import { createDefaultBuses } from '../store/dawStore';
import type { Track } from '../store/dawStore';

describe('AudioEngine transport stop', () => {
  const transport = Tone.Transport as any;

  it('does not re-dispatch a stop event when already stopped at the start', () => {
    transport.state = 'stopped';
    transport.ticks = 0;
    transport.position = '0:0:0';
    transport.stop.mockClear();

    engine.stop();

    expect(transport.stop).not.toHaveBeenCalled();
    expect(transport.position).toBe('0:0:0');
  });

  it('stops once when running and makes a repeated stop a no-op', () => {
    transport.state = 'started';
    transport.ticks = 480;
    transport.position = '0:2:2';
    transport.stop.mockClear();
    transport.stop.mockImplementation(() => {
      transport.state = 'stopped';
      transport.ticks = 0;
      return transport;
    });

    engine.stop();
    engine.stop();

    expect(transport.stop).toHaveBeenCalledOnce();
    expect(transport.ticks).toBe(0);
    transport.stop.mockReset();
  });

  it('rewinds a stopped transport parked away from the start without stopping again', () => {
    transport.state = 'stopped';
    transport.ticks = 480;
    transport.position = '0:2:2';
    transport.stop.mockClear();

    engine.stop();

    expect(transport.stop).not.toHaveBeenCalled();
    expect(transport.position).toBe(0);
    transport.stop.mockReset();
    transport.ticks = 0;
    transport.position = '0:0:0';
  });
});

const audioTrack: Track = {
  id: 'audio-1', name: 'Audio', type: 'audio',
  volume: 0.8, pan: 0, isMuted: false, isSolo: false,
  color: '#fff', reverb: 0.2, delay: 0.3,
};

describe('AudioEngine resource lifecycle', () => {
  it('disposes the track channel and meter when a track is removed', () => {
    engine.syncMixer([audioTrack], [], []);
    engine.syncMixer([], [], []);

    expect(disposed.channel).toHaveBeenCalledOnce();
    expect(disposed.meter).toHaveBeenCalledOnce();
  });

  it('disposes aux bus reverb/delay at the bus level when buses are removed', () => {
    engine.syncMixer([], createDefaultBuses(), []);
    engine.syncMixer([], [], []);

    expect(disposed.reverb).toHaveBeenCalledOnce();
    expect(disposed.delay).toHaveBeenCalledOnce();
  });
});
describe('AudioEngine incremental sync', () => {
  it('keeps the synth instance for live parameter edits and rebuilds for structural edits', () => {
    const track: Track = {
      id: 'midi-live', name: 'Wobble', type: 'midi', instrument: 'wobble',
      instrumentParams: { cutoff: 500 }, volume: 0.8, pan: 0,
      isMuted: false, isSolo: false, color: '#fff', reverb: 0, delay: 0,
    };
    engine.syncMixer([track], [], []);
    const first = engine.synths.get('midi-live');
    expect(first).toBeDefined();

    engine.syncMixer([{ ...track, volume: 0.5 }], [], []);
    expect(engine.synths.get('midi-live')).toBe(first);

    engine.syncMixer([{ ...track, instrumentParams: { cutoff: 900, q: 4 } }], [], []);
    expect(engine.synths.get('midi-live')).toBe(first);

    engine.syncMixer([{ ...track, instrumentParams: { cutoff: 900, q: 4, osc: 'square' } }], [], []);
    const rebuilt = engine.synths.get('midi-live');
    expect(rebuilt).toBeDefined();
    expect(rebuilt).not.toBe(first);

    engine.syncMixer([], [], []);
  });

  it('rebuilds a voice when a live parameter update throws instead of aborting sync', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const track: Track = {
      id: 'midi-throw', name: 'Wobble', type: 'midi', instrument: 'wobble',
      instrumentParams: { cutoff: 500 }, volume: 0.8, pan: 0,
      isMuted: false, isSolo: false, color: '#fff', reverb: 0, delay: 0,
    };
    engine.syncMixer([track], [], []);
    const first = engine.synths.get('midi-throw');
    expect(first).toBeDefined();
    first!.setParam = () => { throw new Error('boom'); };

    expect(() => engine.syncMixer([{ ...track, instrumentParams: { cutoff: 900 } }], [], [])).not.toThrow();
    const rebuilt = engine.synths.get('midi-throw');
    expect(rebuilt).toBeDefined();
    expect(rebuilt).not.toBe(first);
    expect(engine.instrumentParamsMap.get('midi-throw')).toEqual({ cutoff: 900 });

    expect(() => engine.syncMixer([{ ...track, instrumentParams: { cutoff: 1200 } }], [], [])).not.toThrow();
    expect(engine.instrumentParamsMap.get('midi-throw')).toEqual({ cutoff: 1200 });

    engine.syncMixer([], [], []);
    warn.mockRestore();
  });

  it('skips re-serializing unchanged clip objects and rebuilds changed clips', () => {
    const track: Track = {
      id: 'midi-clips', name: 'Synth', type: 'midi', instrument: 'synth',
      volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#fff', reverb: 0, delay: 0,
    };
    engine.syncMixer([track], [], []);
    const clip = {
      id: 'clip-cache', trackId: 'midi-clips', arrangementId: 'main', start: 0, duration: 4,
      type: 'midi' as const, notes: [{ id: 'n1', note: 'C4', start: 0, duration: 1, velocity: 0.8 }],
    };
    engine.syncClips([clip]);
    const firstPart = engine.partMap.get('clip-cache');
    expect(firstPart).toBeDefined();

    engine.syncClips([clip]);
    expect(engine.partMap.get('clip-cache')).toBe(firstPart);

    // A new object with identical content still reuses the part after signature check.
    engine.syncClips([{ ...clip, notes: [...clip.notes] }]);
    expect(engine.partMap.get('clip-cache')).toBe(firstPart);

    engine.syncClips([{ ...clip, start: 1 }]);
    expect(engine.partMap.get('clip-cache')).not.toBe(firstPart);

    engine.syncClips([]);
    engine.syncMixer([], [], []);
  });

  it('reschedules audio clips with a new offset when BPM changes', () => {
    const run = (bpm: number) => {
      engine.setBpm(bpm);
      return engine;
    };
    const track: Track = {
      id: 'audio-bpm', name: 'Audio', type: 'audio',
      volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#fff', reverb: 0, delay: 0,
    };
    engine.syncMixer([track], [], []);
    const clip = {
      id: 'clip-bpm', trackId: 'audio-bpm', arrangementId: 'main', start: 0, duration: 4,
      type: 'audio' as const, notes: [], bufferUrl: 'blob:bpm', offset: 2,
    };
    run(120);
    engine.syncClips([clip]);
    const firstPlayer = engine.audioPlayers.get('clip-bpm');
    expect(firstPlayer).toBeDefined();

    run(60);
    engine.syncClips([clip]);
    expect(engine.audioPlayers.get('clip-bpm')).not.toBe(firstPlayer);
    run(120);
    engine.syncClips([]);
    engine.syncMixer([], [], []);
  });
});
