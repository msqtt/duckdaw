import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearWaveformCache, computeWaveformData, getWaveformData, primeWaveformFromBuffer, sampleWaveform } from './waveformCache';

function fakeBuffer() {
  const left = new Float32Array([0, 0.5, -0.5, 1, -1, 0.25, -0.25, 0]);
  const right = new Float32Array([0, -0.25, 0.75, -0.5, 0.5, 0, 0, 0]);
  return {
    duration: 0.8,
    numberOfChannels: 2,
    sampleRate: 10,
    getChannelData: (channel: number) => (channel === 0 ? left : right),
  };
}

describe('waveform cache', () => {
  beforeEach(() => clearWaveformCache());

  it('computes min/max peaks for multi-channel audio', () => {
    const data = computeWaveformData(fakeBuffer() as unknown as AudioBuffer);
    expect(data.channelCount).toBe(2);
    expect(data.duration).toBe(0.8);
    expect(data.bins).toBeGreaterThan(0);
    expect(data.peak).toBeGreaterThanOrEqual(0.75);
    expect(data.max[3]).toBe(1);
    expect(data.min[4]).toBeLessThanOrEqual(-1);
  });

  it('downsamples cached peaks for any canvas width', () => {
    const data = computeWaveformData(fakeBuffer() as unknown as AudioBuffer);
    const wide = sampleWaveform(data, 64);
    const narrow = sampleWaveform(data, 4);
    expect(wide.min).toHaveLength(64);
    expect(narrow.min).toHaveLength(4);
    expect(Math.max(...narrow.max)).toBeGreaterThanOrEqual(0.75);
    expect(Math.min(...narrow.min)).toBeLessThanOrEqual(-0.75);
  });

  it('reuses primed waveform data without fetching again', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const data = primeWaveformFromBuffer('blob:cached', fakeBuffer() as unknown as AudioBuffer);
    await expect(getWaveformData('blob:cached')).resolves.toBe(data);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
