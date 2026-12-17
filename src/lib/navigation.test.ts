import { describe, it, expect } from 'vitest';
import {
  beatsToBarBeat,
  formatBarsBeats,
  parsePositionInput,
  computeTimelineBeats,
  TapTempoTracker,
  adaptiveBarStep,
  visibleBarRange,
  zoomAroundCursor,
  fitZoom,
} from './navigation';

describe('navigation helpers', () => {
  it('formats bars:beats:sixteenths for several meters', () => {
    expect(beatsToBarBeat(0, [4, 4])).toEqual({ bar: 1, beat: 1, sixteenths: 0 });
    expect(formatBarsBeats(4, [4, 4])).toBe('2:1:0');
    expect(formatBarsBeats(3.5, [4, 4])).toBe('1:4:2');
    expect(formatBarsBeats(3, [3, 4])).toBe('2:1:0');
    expect(formatBarsBeats(3, [6, 8])).toBe('2:1:0');
    expect(formatBarsBeats(3.5, [7, 8])).toBe('2:1:0');
  });

  it('parses go-to-position inputs with 1-based bars and beats', () => {
    expect(parsePositionInput('33', [4, 4])).toBe(128);
    expect(parsePositionInput('17:2', [4, 4])).toBe(65);
    expect(parsePositionInput('2:1', [3, 4])).toBe(3);
    expect(parsePositionInput('2:1:2', [4, 4])).toBe(4.5);
    expect(parsePositionInput('3:1', [6, 8])).toBe(6);
    expect(parsePositionInput('', [4, 4])).toBeNull();
    expect(parsePositionInput('foo', [4, 4])).toBeNull();
    expect(parsePositionInput('-2', [4, 4])).toBeNull();
  });

  it('computes dynamic timeline beyond 1000 beats', () => {
    const small = computeTimelineBeats({ clips: [], signature: [4, 4] });
    expect(small).toBe(64);
    const long = computeTimelineBeats({
      clips: [{ start: 1200, duration: 8 }],
      markers: [{ position: 1100 }],
      signature: [4, 4],
    });
    expect(long).toBeGreaterThan(1208);
    expect(long % 4).toBe(0);
    const loop = computeTimelineBeats({ clips: [], loopEnd: 40, signature: [3, 4] });
    expect(loop).toBeGreaterThanOrEqual(43);
  });

  it('tap tempo averages intervals and resets after timeout', () => {
    const tracker = new TapTempoTracker(2000, 6);
    expect(tracker.tap(0)).toBeNull();
    expect(tracker.tap(500)?.bpm).toBe(120);
    expect(tracker.tap(1000)?.bpm).toBe(120);
    expect(tracker.tap(1450)?.bpm).toBe(124);
    // Long pause resets the tap history.
    expect(tracker.tap(4000)).toBeNull();
    expect(tracker.tap(4400)?.bpm).toBe(150);
  });

  it('virtualizes ruler ticks adaptively and keeps zoom anchored', () => {
    expect(adaptiveBarStep(200)).toBe(1);
    expect(adaptiveBarStep(30)).toBe(4);
    const range = visibleBarRange({ scrollLeft: 4000, viewportWidth: 800, pxPerBeat: 20, signature: [4, 4], totalBeats: 1064 });
    expect(range.firstBar).toBe(49);
    expect(range.lastBar).toBeLessThan(65);
    expect(range.step).toBe(1);
    const zoomed = zoomAroundCursor({ zoom: 20, nextZoom: 40, scrollLeft: 1000, cursorOffsetX: 200 });
    expect(zoomed.zoom).toBe(40);
    expect(zoomed.scrollLeft).toBeCloseTo(2200);
    const fit = fitZoom({ viewportWidth: 1032, startBeat: 16, endBeat: 48 });
    expect(fit.zoom).toBeCloseTo((1000) / 32);
    expect(fit.scrollLeft).toBeCloseTo(16 * (1000 / 32));
  });
});
