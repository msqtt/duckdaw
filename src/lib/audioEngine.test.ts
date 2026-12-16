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
    Distortion: class extends BaseNode { distortion = 0; wet = param(); },
    BitCrusher: class extends BaseNode { bits = param(); wet = param(); },
    Volume: class extends BaseNode { volume = param(); },
    WaveShaper: class extends BaseNode {},
    Gain: class extends BaseNode { gain = { value: 1 }; },
    Filter: class extends BaseNode { Q = param(); frequency = param(); type = 'lowpass'; rolloff = -24; },
    LFO: class extends BaseNode { start() { return this; } },
    Destination: { connect: vi.fn(), volume: { value: 0 } },
    Transport: {
      bpm: { value: 120 },
      timeSignature: [4, 4],
      position: '0:0:0',
      loop: false,
      start: vi.fn(), pause: vi.fn(), stop: vi.fn(), cancel: vi.fn(),
    },
    PolySynth: class extends BaseNode {},
    Synth: class extends BaseNode {},
    MonoSynth: class extends BaseNode {},
    FMSynth: class extends BaseNode {},
    NoiseSynth: class extends BaseNode {},
    Sampler: class extends BaseNode {},
    MembraneSynth: class extends BaseNode {},
    Player: class extends BaseNode {},
    Part: class extends BaseNode {},
    Loop: class extends BaseNode {},
    getContext: () => ({ sampleRate: 44100, lookAhead: 0 }),
    context: { createMediaStreamDestination: () => ({ stream: {} }) },
    start: vi.fn(),
  };
});

import { engine } from './audioEngine';
import { createDefaultBuses } from '../store/dawStore';
import type { Track } from '../store/dawStore';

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