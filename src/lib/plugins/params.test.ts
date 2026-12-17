import { describe, expect, it } from 'vitest';
import { normToParam, paramToNorm, resolveParams, visiblePluginParams } from './params';
import type { ParamSpec } from './types';

const specs: ParamSpec[] = [
  { key: 'cutoff', label: 'Cutoff', type: 'float', min: 20, max: 20000, default: 1000, taper: 'log' },
  { key: 'voices', label: 'Voices', type: 'int', min: 1, max: 8, default: 3 },
  { key: 'wave', label: 'Wave', type: 'enum', default: 'saw', options: [{ value: 'saw', label: 'Saw' }, { value: 'square', label: 'Square' }] },
  { key: 'sync', label: 'Sync', type: 'bool', default: false },
];

describe('resolveParams', () => {
  it('fills defaults for missing values', () => {
    expect(resolveParams(specs)).toEqual({ cutoff: 1000, voices: 3, wave: 'saw', sync: false });
  });

  it('clamps out-of-range numbers and rounds ints', () => {
    expect(resolveParams(specs, { cutoff: 99999, voices: 4.7 })).toMatchObject({ cutoff: 20000, voices: 5 });
    expect(resolveParams(specs, { cutoff: 1 })).toMatchObject({ cutoff: 20 });
  });

  it('rejects unknown enum values and non-finite numbers', () => {
    expect(resolveParams(specs, { wave: 'triangle', cutoff: NaN })).toMatchObject({ wave: 'saw', cutoff: 1000 });
  });

  it('coerces bool-ish stored values', () => {
    expect(resolveParams(specs, { sync: 'true' }).sync).toBe(true);
    expect(resolveParams(specs, { sync: 1 }).sync).toBe(true);
    expect(resolveParams(specs, { sync: 0 }).sync).toBe(false);
  });

  it('ignores stored keys with no spec', () => {
    expect(resolveParams(specs, { bogus: 5 })).not.toHaveProperty('bogus');
  });
});

describe('param taper mapping', () => {
  const cutoff = specs[0];

  it('round-trips a log-tapered value through norm space', () => {
    const norm = paramToNorm(cutoff, 1000);
    expect(normToParam(cutoff, norm)).toBeCloseTo(1000, 5);
  });

  it('maps the geometric midpoint to norm 0.5 for log taper', () => {
    expect(paramToNorm(cutoff, Math.sqrt(20 * 20000))).toBeCloseTo(0.5, 5);
  });

  it('clamps norm to [0,1] and rounds int params', () => {
    expect(normToParam(cutoff, 2)).toBe(20000);
    expect(normToParam(cutoff, -1)).toBe(20);
    expect(normToParam(specs[1], 0.5)).toBe(Math.round(1 + 0.5 * 7));
  });
});

describe('visiblePluginParams', () => {
  const withEnv: ParamSpec[] = [
    ...specs,
    { key: 'attack', label: 'Attack', type: 'float', default: 0.01 },
    { key: 'decay', label: 'Decay', type: 'float', default: 0.2 },
    { key: 'sustain', label: 'Sustain', type: 'float', default: 0.5 },
    { key: 'release', label: 'Release', type: 'float', default: 0.5 },
  ];

  it('hides plugin ADSR specs when the track owns the amp envelope', () => {
    expect(visiblePluginParams(withEnv, true).map(spec => spec.key)).toEqual(['cutoff', 'voices', 'wave', 'sync']);
  });

  it('keeps plugin ADSR specs when there is no shared track envelope', () => {
    expect(visiblePluginParams(withEnv, false)).toHaveLength(withEnv.length);
  });
});