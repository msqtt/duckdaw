import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeOfflineAudioContext {
  static instances: FakeOfflineAudioContext[] = [];
  sampleRate: number;
  length: number;
  destination = {};
  suspends: { time: number; resolve: () => void }[] = [];
  resumes = 0;
  private resolveRender: (buffer: AudioBuffer) => void = () => {};
  private renderResult: Promise<AudioBuffer>;
  constructor(_channels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    FakeOfflineAudioContext.instances.push(this);
    this.renderResult = new Promise(resolve => { this.resolveRender = resolve; });
  }
  finishRender() {
    this.resolveRender({ duration: this.length / this.sampleRate } as AudioBuffer);
  }
  suspend(time: number) {
    return new Promise<void>(resolve => this.suspends.push({ time, resolve }));
  }
  resume() {
    this.resumes += 1;
  }
  startRendering(): Promise<AudioBuffer> {
    return this.renderResult;
  }
}

import { canRenderParallel, isAbortError, renderOfflineContext, type ParallelRenderArgs } from './offlineRender';
import './plugins/builtins';
import { createExportPlan } from './exportPlan';
import type { AutomationLane, Bus, Clip, Track } from '../store/dawStore';

const track = (over: Partial<Track> = {}): Track => ({
  id: 't1', name: 'T', type: 'midi', volume: 0.8, pan: 0, isMuted: false, isSolo: false,
  color: '#fff', reverb: 0, delay: 0, ...over,
});

const clip = (over: Partial<Clip> = {}): Clip => ({
  id: 'c1', trackId: 't1', name: 'C', type: 'midi', start: 0, duration: 4, offset: 0,
  arrangementId: 'a1', notes: [{ id: 'n1', note: 'C4', start: 0, duration: 1, velocity: 0.8 }],
  ...over,
});

const makeArgs = (over: Partial<ParallelRenderArgs> = {}): ParallelRenderArgs => {
  const clips = over.clips ?? [clip()];
  return {
    tracks: [track()],
    clips,
    buses: [] as Bus[],
    masterInserts: [],
    bpm: 120,
    masterVolume: 1,
    automationLanes: [],
    plan: createExportPlan({ clips, bpm: 120, region: 'full', loopStart: 0, loopEnd: 4, sampleRate: 44100, tailSeconds: 1 }),
    tempoEvents: undefined,
    swing: undefined,
    ...over,
  };
};

beforeEach(() => {
  FakeOfflineAudioContext.instances = [];
  vi.stubGlobal('window', { OfflineAudioContext: FakeOfflineAudioContext });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parallel offline render eligibility', () => {
  it('accepts native midi projects with native insert effects', () => {
    const args = makeArgs({
      tracks: [track({
        insertEffects: [
          { id: 'fx', pluginId: 'eq3', params: { low: 2 }, bypass: false },
          { id: 'vis', pluginId: 'spectrum', params: {}, bypass: false },
          { id: 'byp', pluginId: 'third-party', params: {}, bypass: true },
        ],
      })],
    });
    expect(canRenderParallel(args)).toBe(true);
  });

  it('rejects audio clips, armed automation and unsupported plugins', () => {
    expect(canRenderParallel(makeArgs({ clips: [clip({ type: 'audio', bufferUrl: 'blob:x' })] }))).toBe(false);
    const armed: AutomationLane[] = [{
      id: 'lane', target: { scope: 'track', trackId: 't1', param: 'volume' },
      visible: true, armed: true, points: [{ id: 'p', beat: 0, value: 0.5, curve: 'linear' }],
    }];
    expect(canRenderParallel(makeArgs({ automationLanes: armed }))).toBe(false);
    expect(canRenderParallel(makeArgs({
      tracks: [track({ insertEffects: [{ id: 'fx', pluginId: 'chorus', params: {}, bypass: false }] })],
    }))).toBe(false);
    expect(canRenderParallel(makeArgs({ tracks: [track({ instrument: 'third-party-synth' as Track['instrument'] })] }))).toBe(false);
  });

  it('requires decoded sample data for the offline sampler', () => {
    expect(canRenderParallel(makeArgs({ tracks: [track({ instrument: 'sampler' })] }))).toBe(false);
    expect(canRenderParallel(makeArgs({
      tracks: [track({ instrument: 'sampler', instrumentParams: { sampleData: 'data:audio/wav;base64,AAAA' } })],
    }))).toBe(true);
  });
});

describe('offline context cancellation checkpoints', () => {
  it('parks the suspended context and rejects with AbortError when cancelled', async () => {
    const ctx = new FakeOfflineAudioContext(2, 44100 * 2, 44100) as unknown as OfflineAudioContext;
    const fake = ctx as unknown as FakeOfflineAudioContext;
    const controller = new AbortController();
    const pending = renderOfflineContext(ctx, 2, controller.signal);
    expect(fake.suspends).toHaveLength(1);
    expect(fake.suspends[0].time).toBe(0.5);

    controller.abort();
    await expect(pending).rejects.toSatisfy(isAbortError);

    // The renderer reaches the pending checkpoint after abort; it must not resume.
    fake.suspends[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(fake.resumes).toBe(0);
  });

  it('rejects immediately for an already-aborted signal without starting render', async () => {
    const ctx = new FakeOfflineAudioContext(2, 44100, 44100) as unknown as OfflineAudioContext;
    const controller = new AbortController();
    controller.abort();
    await expect(renderOfflineContext(ctx, 1, controller.signal)).rejects.toSatisfy(isAbortError);
  });

  it('resolves with the rendered buffer on success', async () => {
    const ctx = new FakeOfflineAudioContext(2, 44100 * 2, 44100) as unknown as OfflineAudioContext;
    const fake = ctx as unknown as FakeOfflineAudioContext;
    const pending = renderOfflineContext(ctx, 2, undefined);
    fake.finishRender();
    const result = await pending;
    expect(result.duration).toBeCloseTo(2, 5);
  });
});
