export interface PointerDragEvent {
  dx: number;
  dy: number;
  clientX: number;
  clientY: number;
  altKey: boolean;
  shiftKey: boolean;
  pointerId: number;
}

export interface PointerDragOptions {
  startX: number;
  startY: number;
  pointerId?: number;
  threshold?: number;
  onStart?: () => void;
  onMove?: (event: PointerDragEvent) => void;
  onEnd?: (event: PointerDragEvent & { moved: boolean }) => void;
  onCancel?: () => void;
}

export interface PointerDragHandle {
  cancel: () => void;
  isActive: () => boolean;
}

// Shared pointer-event drag runner: thresholded activation, window-level move/up
// tracking, and Escape-to-cancel with cleanup. Works for mouse, pen and touch.
export function startPointerDrag(options: PointerDragOptions): PointerDragHandle {
  const threshold = options.threshold ?? 4;
  const startX = options.startX;
  const startY = options.startY;
  let moved = false;
  let done = false;

  const buildEvent = (event: PointerEvent | MouseEvent | KeyboardEvent): PointerDragEvent => ({
    dx: 'clientX' in event ? event.clientX - startX : 0,
    dy: 'clientY' in event ? event.clientY - startY : 0,
    clientX: 'clientX' in event ? event.clientX : startX,
    clientY: 'clientY' in event ? event.clientY : startY,
    altKey: 'altKey' in event ? Boolean(event.altKey) : false,
    shiftKey: 'shiftKey' in event ? Boolean(event.shiftKey) : false,
    pointerId: options.pointerId ?? 0,
  });

  const cleanup = () => {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('keydown', onKeyDown);
  };

  const cancel = () => {
    if (done) return;
    done = true;
    cleanup();
    options.onCancel?.();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (done) return;
    const dragEvent = buildEvent(event);
    if (!moved) {
      if (Math.hypot(dragEvent.dx, dragEvent.dy) < threshold) return;
      moved = true;
      options.onStart?.();
    }
    options.onMove?.(dragEvent);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (done) return;
    const dragEvent = buildEvent(event);
    if (!moved && Math.hypot(dragEvent.dx, dragEvent.dy) >= threshold) {
      moved = true;
      options.onStart?.();
      options.onMove?.(dragEvent);
    }
    done = true;
    cleanup();
    options.onEnd?.({ ...dragEvent, moved });
  };

  const onPointerCancel = () => cancel();
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    }
  };

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  window.addEventListener('keydown', onKeyDown);

  return { cancel, isActive: () => !done };
}

export type SnapKind = 'grid' | 'edge' | 'marker' | 'playhead' | 'loop' | 'zero';

export interface SnapTarget {
  beat: number;
  kind: SnapKind;
}

export interface ClipSnapOptions {
  rawStart: number;
  duration: number;
  grid: number;
  snapToGrid: boolean;
  bypassSnap: boolean;
  thresholdBeats: number;
  targets: SnapTarget[];
}

export interface ClipSnapResult {
  beat: number;
  guideBeat: number | null;
  kind: SnapKind;
}

// Resolves a clip move to the nearest candidate: grid, other clip edges, markers,
// playhead, loop bounds or zero. Both clip start and end are considered.
export function resolveClipSnap(options: ClipSnapOptions): ClipSnapResult {
  const { rawStart, duration, grid, snapToGrid, bypassSnap, thresholdBeats, targets } = options;
  if (bypassSnap) return { beat: Math.max(0, rawStart), guideBeat: null, kind: 'grid' };

  let best: { beat: number; diff: number; guideBeat: number | null; kind: SnapKind } | null = null;
  const consider = (beat: number, diff: number, guideBeat: number | null, kind: SnapKind, always = false) => {
    if (!always && diff > thresholdBeats) return;
    if (!best || diff < best.diff - 1e-9 || (Math.abs(diff - best.diff) <= 1e-9 && best.kind === 'grid' && kind !== 'grid')) {
      best = { beat, diff, guideBeat, kind };
    }
  };

  if (snapToGrid && grid > 0) {
    for (const anchor of [rawStart, rawStart + duration]) {
      const gridBeat = Math.round(anchor / grid) * grid;
      const candidate = anchor === rawStart ? gridBeat : gridBeat - duration;
      consider(Math.max(0, candidate), Math.abs(anchor - gridBeat), gridBeat, 'grid', true);
    }
  }
  for (const target of targets) {
    if (!Number.isFinite(target.beat)) continue;
    const startDiff = Math.abs(rawStart - target.beat);
    consider(Math.max(0, target.beat), startDiff, target.beat, target.kind);
    const endDiff = Math.abs(rawStart + duration - target.beat);
    consider(Math.max(0, target.beat - duration), endDiff, target.beat, target.kind);
  }
  if (best) return best;
  return { beat: Math.max(0, rawStart), guideBeat: null, kind: 'grid' };
}

export function collectClipSnapTargets(params: {
  clips: { id: string; start: number; duration: number }[];
  excludeIds?: Iterable<string>;
  markers?: { position: number }[];
  playhead?: number;
  loopStart?: number;
  loopEnd?: number;
  isLooping?: boolean;
}): SnapTarget[] {
  const excluded = new Set(params.excludeIds ?? []);
  const targets: SnapTarget[] = [{ beat: 0, kind: 'zero' }];
  for (const clip of params.clips) {
    if (excluded.has(clip.id)) continue;
    targets.push({ beat: clip.start, kind: 'edge' }, { beat: clip.start + clip.duration, kind: 'edge' });
  }
  for (const marker of params.markers ?? []) targets.push({ beat: marker.position, kind: 'marker' });
  if (typeof params.playhead === 'number') targets.push({ beat: params.playhead, kind: 'playhead' });
  if (params.isLooping) {
    if (typeof params.loopStart === 'number') targets.push({ beat: params.loopStart, kind: 'loop' });
    if (typeof params.loopEnd === 'number') targets.push({ beat: params.loopEnd, kind: 'loop' });
  }
  return targets;
}
