import { describe, expect, it } from 'vitest';
import {
  DUCK_OUTFITS,
  analyzeDuckAudio,
  chooseDuckAction,
  computeDuckPose,
  normalizeDuckOutfit,
  type DuckAudioFeatures,
  type DuckPose,
} from './duckVisual';

const SAMPLE_RATE = 48000;
const FFT_LENGTH = 256;

function spectrumWithBands(levels: { low?: number; mid?: number; high?: number }) {
  const fft = new Float32Array(FFT_LENGTH).fill(-100);
  const binWidth = SAMPLE_RATE / (FFT_LENGTH * 2);
  for (let bin = 0; bin < FFT_LENGTH; bin += 1) {
    const frequency = bin * binWidth;
    if (frequency >= 30 && frequency <= 250 && levels.low !== undefined) fft[bin] = levels.low;
    if (frequency > 250 && frequency <= 2000 && levels.mid !== undefined) fft[bin] = levels.mid;
    if (frequency > 2000 && frequency <= 16000 && levels.high !== undefined) fft[bin] = levels.high;
  }
  return fft;
}

const features = (over: Partial<DuckAudioFeatures> = {}): DuckAudioFeatures => ({
  level: 0,
  low: 0,
  mid: 0,
  high: 0,
  dominant: 'none',
  intensity: 0,
  ...over,
});

const expectFinitePose = (pose: DuckPose) => {
  for (const value of Object.values(pose)) {
    if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
  }
};

describe('duck outfits', () => {
  it('offers Normal, Christmas and Astronaut outfits', () => {
    expect(DUCK_OUTFITS.map(outfit => outfit.id)).toEqual(['normal', 'christmas', 'astronaut']);
  });

  it('normalizes unknown or missing outfit values to Normal', () => {
    expect(normalizeDuckOutfit('christmas')).toBe('christmas');
    expect(normalizeDuckOutfit('astronaut')).toBe('astronaut');
    expect(normalizeDuckOutfit('normal')).toBe('normal');
    expect(normalizeDuckOutfit('pirate')).toBe('normal');
    expect(normalizeDuckOutfit(undefined)).toBe('normal');
    expect(normalizeDuckOutfit(42)).toBe('normal');
  });
});

describe('duck audio analysis', () => {
  it('detects dominant low, mid and high frequency bands', () => {
    const low = analyzeDuckAudio(spectrumWithBands({ low: -10, mid: -90, high: -90 }), null, SAMPLE_RATE);
    expect(low.dominant).toBe('low');
    expect(low.low).toBeGreaterThan(0.8);
    expect(low.mid).toBe(0);
    expect(low.high).toBe(0);

    const mid = analyzeDuckAudio(spectrumWithBands({ low: -90, mid: -12, high: -90 }), null, SAMPLE_RATE);
    expect(mid.dominant).toBe('mid');
    expect(mid.mid).toBeGreaterThan(0.8);

    const high = analyzeDuckAudio(spectrumWithBands({ low: -90, mid: -90, high: -14 }), null, SAMPLE_RATE);
    expect(high.dominant).toBe('high');
    expect(high.high).toBeGreaterThan(0.8);
  });

  it('reports no dominant band for silence or missing analysers', () => {
    const silent = analyzeDuckAudio(null, null, SAMPLE_RATE);
    expect(silent).toEqual({ level: 0, low: 0, mid: 0, high: 0, dominant: 'none', intensity: 0 });

    const empty = analyzeDuckAudio(new Float32Array(0), new Float32Array(0), SAMPLE_RATE);
    expect(empty.dominant).toBe('none');
    expect(empty.intensity).toBe(0);

    const quiet = analyzeDuckAudio(spectrumWithBands({ low: -85, mid: -90, high: -90 }), null, SAMPLE_RATE);
    expect(quiet.dominant).toBe('none');
    expect(quiet.intensity).toBeLessThan(0.06);
  });

  it('derives level and intensity from the waveform RMS while ignoring non-finite samples', () => {
    const loud = analyzeDuckAudio(
      spectrumWithBands({ low: -90, mid: -90, high: -90 }),
      new Float32Array([0.25, -0.25, Number.NaN, 0.25]),
      SAMPLE_RATE,
    );
    expect(loud.level).toBeGreaterThan(0.25);
    expect(loud.intensity).toBeGreaterThan(0.25);

    const invalidRate = analyzeDuckAudio(spectrumWithBands({ low: -10 }), null, 0);
    expect(invalidRate.dominant).toBe('none');
    expect(invalidRate.intensity).toBe(0);
  });
});

describe('duck action selection', () => {
  it('chills when the transport is stopped', () => {
    expect(chooseDuckAction(features({ dominant: 'low', intensity: 1 }), false)).toBe('idle');
  });

  it('picks an action for each dominant band', () => {
    expect(chooseDuckAction(features({ dominant: 'low', intensity: 0.8 }), true)).toBe('stomp');
    expect(chooseDuckAction(features({ dominant: 'mid', intensity: 0.8 }), true)).toBe('sway');
    expect(chooseDuckAction(features({ dominant: 'high', intensity: 0.8 }), true)).toBe('flap');
  });

  it('falls back to bouncing when nothing dominates or the mix is too quiet', () => {
    expect(chooseDuckAction(features({ dominant: 'none', intensity: 0 }), true)).toBe('bounce');
    expect(chooseDuckAction(features({ dominant: 'low', intensity: 0.05 }), true)).toBe('bounce');
  });
});

describe('duck beat-synced poses', () => {
  it('pulses on the beat and decays through the beat phase', () => {
    const onBeat = computeDuckPose(4, 'bounce', 1, 1, true);
    const offBeat = computeDuckPose(4.5, 'bounce', 1, 1, true);
    expect(onBeat.pulse).toBeCloseTo(1, 5);
    expect(offBeat.pulse).toBeLessThan(onBeat.pulse);
    expect(onBeat.pulse).toBeGreaterThan(0);
  });

  it('stomps alternate feet on consecutive beats', () => {
    const first = computeDuckPose(0.5, 'stomp', 1, 1, true);
    const second = computeDuckPose(1.5, 'stomp', 1, 1, true);
    expect(first.footLiftLeft).toBeCloseTo(1, 5);
    expect(first.footLiftRight).toBe(0);
    expect(second.footLiftLeft).toBe(0);
    expect(second.footLiftRight).toBeCloseTo(1, 5);
  });

  it('synchronizes bouncing, swaying and flapping with the beat phase', () => {
    const bounce = computeDuckPose(0.5, 'bounce', 1, 1, true);
    expect(bounce.bounce).toBeLessThan(0);
    const bounceSquash = computeDuckPose(0.25, 'bounce', 1, 1, true);
    expect(bounceSquash.scaleY).not.toBe(1);

    const swayLeft = computeDuckPose(0.5, 'sway', 1, 1, true);
    const swayRight = computeDuckPose(1.5, 'sway', 1, 1, true);
    expect(swayLeft.sway).toBeGreaterThan(0);
    expect(swayRight.sway).toBeLessThan(0);

    const flap = computeDuckPose(0.5, 'flap', 1, 1, true);
    expect(flap.bounce).toBeLessThan(0);
    expect(flap.footLiftLeft).toBeGreaterThan(0);
    expect(flap.footLiftRight).toBeGreaterThan(0);
    expect(flap.wingAngle).toBeLessThan(-0.75);
  });

  it('stays idle when stopped and keeps finite output for invalid input', () => {
    const stopped = computeDuckPose(12.5, 'flap', 1, 2, false);
    expect(stopped.pulse).toBe(0);
    expect(stopped.footLiftLeft).toBe(0);
    expect(stopped.footLiftRight).toBe(0);

    const invalid = computeDuckPose(Number.NaN, 'bounce', Number.NaN, Number.POSITIVE_INFINITY, true);
    expectFinitePose(invalid);
  });

  it('blinks periodically without depending on transport state', () => {
    expect(computeDuckPose(0, 'idle', 0, 0, false).blink).toBe(false);
    expect(computeDuckPose(0, 'idle', 0, 4.1, false).blink).toBe(true);
    expect(computeDuckPose(0, 'idle', 0, 8.3, false).blink).toBe(true);
  });

  it('advances its walking phase with the beat while playing', () => {
    const early = computeDuckPose(0.25, 'sway', 1, 1, true);
    const late = computeDuckPose(0.75, 'sway', 1, 1, true);
    expect(late.walkPhase).toBeGreaterThan(early.walkPhase);
    expect(early.walkPhase).toBeGreaterThan(0);
  });
});
