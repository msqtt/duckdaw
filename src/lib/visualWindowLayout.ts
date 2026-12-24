export const VISUAL_WINDOW_WIDTH = 320;
export const VISUAL_WINDOW_EDGE = 8;
export const VISUAL_WINDOW_HEADER_HEIGHT = 44;

export interface VisualWindowPoint {
  x: number;
  y: number;
}

export function cascadeVisualWindowPosition(openCount: number): VisualWindowPoint {
  const slot = Math.max(0, Math.floor(openCount)) % 6;
  return { x: 96 + slot * 28, y: 96 + slot * 28 };
}

export function clampVisualWindowPosition(
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number,
  width = VISUAL_WINDOW_WIDTH,
): VisualWindowPoint {
  const maxX = Math.max(VISUAL_WINDOW_EDGE, viewportWidth - width - VISUAL_WINDOW_EDGE);
  const maxY = Math.max(VISUAL_WINDOW_EDGE, viewportHeight - VISUAL_WINDOW_HEADER_HEIGHT - VISUAL_WINDOW_EDGE);
  return {
    x: Math.min(Math.max(VISUAL_WINDOW_EDGE, x), maxX),
    y: Math.min(Math.max(VISUAL_WINDOW_EDGE, y), maxY),
  };
}

export function visualWindowZIndex(pinned: boolean, order: number): number {
  const safeOrder = Number.isFinite(order) ? Math.max(0, Math.floor(order)) : 0;
  return pinned ? 300 + (safeOrder % 100) : 60 + (safeOrder % 30);
}
