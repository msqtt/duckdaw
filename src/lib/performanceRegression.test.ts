import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

describe('native Web Audio alias', () => {
  it('routes standardized-audio-context to the native Web Audio shim', () => {
    const config = readFileSync(path.resolve(__dirname, '../../vite.config.ts'), 'utf8');
    expect(config).toContain("'standardized-audio-context': path.resolve(__dirname, 'src/lib/nativeWebAudio.ts')");
    const shim = readFileSync(path.resolve(__dirname, 'nativeWebAudio.ts'), 'utf8');
    expect(shim).toContain('isAnyAudioNode');
    expect(shim).toContain('isAnyAudioContext');
  });

  it('detects native Web Audio constructors without wrapper internals', async () => {
    class FakeAudioNode {}
    class FakeAudioContext {}
    vi.stubGlobal('AudioNode', FakeAudioNode);
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.resetModules();
    try {
      const native = await import('./nativeWebAudio');
      expect(await native.isSupported()).toBe(true);
      expect(native.isAnyAudioNode(new FakeAudioNode())).toBe(true);
      expect(native.isAnyAudioNode({})).toBe(false);
      expect(native.isAnyAudioContext(new FakeAudioContext())).toBe(true);
      expect(native.isAnyOfflineAudioContext(new FakeAudioContext())).toBe(false);
      expect(native.AudioContext).toBe(FakeAudioContext);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});

const reverbRec = vi.hoisted(() => ({
  constructions: [] as { decay?: number; preDelay?: number; wet?: number }[],
  writes: [] as string[],
}));

vi.mock('tone', () => {
  class Gain {
    connect() { return this; }
    disconnect() { return this; }
    dispose() {}
  }
  class Reverb {
    private _decay = 2;
    private _preDelay = 0.01;
    wet = { value: 1 };
    ready = Promise.resolve();
    constructor(options?: { decay?: number; preDelay?: number; wet?: number }) {
      reverbRec.constructions.push({ ...(options ?? {}) });
      if (options?.decay !== undefined) this._decay = options.decay;
      if (options?.preDelay !== undefined) this._preDelay = options.preDelay;
      if (options?.wet !== undefined) this.wet.value = options.wet;
    }
    get decay() { return this._decay; }
    set decay(value: number) { reverbRec.writes.push('decay'); this._decay = value; }
    get preDelay() { return this._preDelay; }
    set preDelay(value: number) { reverbRec.writes.push('preDelay'); this._preDelay = value; }
    connect() { return this; }
    disconnect() { return this; }
    dispose() {}
  }
  return {
    Gain,
    Reverb,
    getContext: () => ({ currentTime: 0, setTimeout: undefined }),
  };
});

import './plugins/builtins';
import { getEffectPlugin } from './plugins/registry';

describe('reverb plugin construction performance', () => {
  it('constructs once with initial params and regenerates only on decay/preDelay changes', () => {
    reverbRec.constructions = [];
    reverbRec.writes = [];
    const reverb = getEffectPlugin('reverb')!;
    const instance = reverb.create({ sampleRate: 44100, bpm: 120, isOffline: false }, { decay: 4, preDelay: 0.03, wet: 0.5 });
    expect(reverbRec.constructions).toEqual([{ decay: 4, preDelay: 0.03, wet: 0.5 }]);

    instance.setParam('decay', 4);
    instance.setParam('preDelay', 0.03);
    expect(reverbRec.writes).toEqual([]);

    instance.setParam('wet', 0.8);
    expect(reverbRec.writes).toEqual([]);

    instance.setParam('decay', 8);
    instance.setParam('decay', 8);
    instance.setParam('preDelay', 0.06);
    expect(reverbRec.writes).toEqual(['decay', 'preDelay']);
    expect(reverbRec.constructions).toHaveLength(1);
  });
});
