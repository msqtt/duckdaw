import { describe, expect, it } from 'vitest';
import { setOfflineRenderContext } from '../offlineContext';
import { createRawOfflineEffect } from './offline';

describe('raw offline effects', () => {
  it('uses a hard-knee limiter matching the live Limiter plugin', () => {
    const compressors: any[] = [];
    const param = (initial: number) => ({ value: initial });
    setOfflineRenderContext({
      sampleRate: 48000,
      createDynamicsCompressor: () => {
        const node = {
          threshold: param(0), knee: param(0), ratio: param(0), attack: param(0), release: param(0),
          connect() { return this; }, disconnect() {},
        };
        compressors.push(node);
        return node;
      },
    } as any, 120);
    try {
      const effect = createRawOfflineEffect('limiter', { threshold: -1 }, { sampleRate: 48000, bpm: 120, isOffline: true });
      expect(effect).not.toBeNull();
      expect(compressors).toHaveLength(1);
      expect(compressors[0].threshold.value).toBe(-1);
      expect(compressors[0].knee.value).toBe(0);
      expect(compressors[0].ratio.value).toBe(20);
      expect(compressors[0].attack.value).toBeCloseTo(0.003, 6);
      expect(compressors[0].release.value).toBeCloseTo(0.01, 6);
      effect?.dispose();
    } finally {
      setOfflineRenderContext(null);
    }
  });
});
