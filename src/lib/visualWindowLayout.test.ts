import { describe, expect, it } from 'vitest';
import {
  cascadeVisualWindowPosition,
  clampVisualWindowPosition,
  VISUAL_WINDOW_EDGE,
  VISUAL_WINDOW_HEADER_HEIGHT,
  VISUAL_WINDOW_WIDTH,
  visualWindowZIndex,
} from './visualWindowLayout';

describe('visual window layout', () => {
  it('cascades new windows and wraps after six slots', () => {
    expect(cascadeVisualWindowPosition(0)).toEqual({ x: 96, y: 96 });
    expect(cascadeVisualWindowPosition(1)).toEqual({ x: 124, y: 124 });
    expect(cascadeVisualWindowPosition(6)).toEqual(cascadeVisualWindowPosition(0));
  });

  it('clamps windows inside the viewport while keeping the header reachable', () => {
    expect(clampVisualWindowPosition(-50, -20, 1280, 800)).toEqual({
      x: VISUAL_WINDOW_EDGE,
      y: VISUAL_WINDOW_EDGE,
    });
    expect(clampVisualWindowPosition(5000, 5000, 1280, 800)).toEqual({
      x: 1280 - VISUAL_WINDOW_WIDTH - VISUAL_WINDOW_EDGE,
      y: 800 - VISUAL_WINDOW_HEADER_HEIGHT - VISUAL_WINDOW_EDGE,
    });
  });

  it('keeps pinned windows above normal windows and dialogs', () => {
    const normal = visualWindowZIndex(false, 5);
    const pinned = visualWindowZIndex(true, 5);
    expect(normal).toBeLessThan(100);
    expect(pinned).toBeGreaterThan(200);
    expect(pinned).toBeLessThan(900);
    expect(visualWindowZIndex(true, 6)).toBeGreaterThan(pinned);
  });
});
