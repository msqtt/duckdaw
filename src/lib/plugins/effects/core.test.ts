import { beforeEach, describe, expect, it, vi } from 'vitest';

const rec = vi.hoisted(() => ({
  context: {
    currentTime: 10,
    setTimeout: undefined as undefined | ((callback: () => void, delay: number) => unknown),
    scheduled: [] as { callback: () => void; delay: number }[],
  },
}));

vi.mock('tone', () => {
  class Gain {
    connect() { return this; }
    disconnect() { return this; }
    dispose() {}
  }
  return {
    Gain,
    getContext: () => rec.context,
  };
});

import { wrapEffect } from './core';

describe('wrapEffect automation scheduling', () => {
  beforeEach(() => {
    rec.context.currentTime = 10;
    rec.context.setTimeout = undefined;
    rec.context.scheduled = [];
  });

  it('exposes setParamAtTime on every wrapped effect and falls back to immediate setParam', () => {
    const setParam = vi.fn();
    const effect = wrapEffect({ connect() { return this; }, disconnect() { return this; }, dispose() {} } as never, { setParam });
    expect(typeof effect.setParamAtTime).toBe('function');
    effect.setParamAtTime?.('cutoff', 1200, 15, 0.05);
    expect(setParam).toHaveBeenCalledWith('cutoff', 1200);
  });

  it('schedules default automation at the target audio time plus ramp time', () => {
    rec.context.setTimeout = (callback, delay) => {
      rec.context.scheduled.push({ callback, delay });
      return 0;
    };
    const setParam = vi.fn();
    const effect = wrapEffect({ connect() { return this; }, disconnect() { return this; }, dispose() {} } as never, { setParam });
    effect.setParamAtTime?.('drive', 0.7, 12, 0.25);
    expect(setParam).not.toHaveBeenCalled();
    expect(rec.context.scheduled).toHaveLength(1);
    expect(rec.context.scheduled[0].delay).toBeCloseTo(2.25, 5);
    rec.context.scheduled[0].callback();
    expect(setParam).toHaveBeenCalledWith('drive', 0.7);
  });

  it('clamps past or negative timing to zero delay', () => {
    rec.context.setTimeout = (callback, delay) => {
      rec.context.scheduled.push({ callback, delay });
      return 0;
    };
    const effect = wrapEffect({ connect() { return this; }, disconnect() { return this; }, dispose() {} } as never, { setParam: () => {} });
    effect.setParamAtTime?.('q', 4, 2, -1);
    expect(rec.context.scheduled[0].delay).toBe(0);
  });

  it('prefers a plugin-supplied native ramp implementation', () => {
    const setParam = vi.fn();
    const setParamAtTime = vi.fn();
    const effect = wrapEffect(
      { connect() { return this; }, disconnect() { return this; }, dispose() {} } as never,
      { setParam, setParamAtTime },
    );
    effect.setParamAtTime?.('cutoff', 500, 11, 0.1);
    expect(setParamAtTime).toHaveBeenCalledWith('cutoff', 500, 11, 0.1);
    expect(setParam).not.toHaveBeenCalled();
  });
});
