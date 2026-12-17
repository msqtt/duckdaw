import { describe, expect, it, vi } from 'vitest';
import { collectClipSnapTargets, resolveClipSnap, startPointerDrag } from './pointerDrag';

function createWindowStub() {
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  return {
    addEventListener: vi.fn((type: string, fn: (...args: any[]) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: (...args: any[]) => void) => {
      listeners.get(type)?.delete(fn);
    }),
    dispatch(type: string, event: any) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

describe('pointer drag controller', () => {
  it('activates after threshold, reports moves and commits on pointerup', () => {
    const win = createWindowStub();
    vi.stubGlobal('window', win);
    const onStart = vi.fn();
    const onMove = vi.fn();
    const onEnd = vi.fn();
    startPointerDrag({ startX: 10, startY: 10, threshold: 4, onStart, onMove, onEnd });

    win.dispatch('pointermove', { clientX: 12, clientY: 10, altKey: false, shiftKey: false });
    expect(onStart).not.toHaveBeenCalled();
    win.dispatch('pointermove', { clientX: 30, clientY: 20, altKey: true, shiftKey: false });
    expect(onStart).toHaveBeenCalledOnce();
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ dx: 20, dy: 10, altKey: true }));
    win.dispatch('pointerup', { clientX: 30, clientY: 20, altKey: true, shiftKey: false });
    expect(onEnd).toHaveBeenCalledWith(expect.objectContaining({ dx: 20, dy: 10, moved: true }));
    expect(win.listenerCount('pointermove')).toBe(0);
  });

  it('cancels with Escape and cleans up listeners', () => {
    const win = createWindowStub();
    vi.stubGlobal('window', win);
    const onCancel = vi.fn();
    const onEnd = vi.fn();
    const handle = startPointerDrag({ startX: 0, startY: 0, threshold: 1, onCancel, onEnd });
    win.dispatch('pointermove', { clientX: 10, clientY: 0, altKey: false, shiftKey: false });
    win.dispatch('keydown', { key: 'Escape', preventDefault: vi.fn() });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(handle.isActive()).toBe(false);
    win.dispatch('pointerup', { clientX: 10, clientY: 0, altKey: false, shiftKey: false });
    expect(onEnd).not.toHaveBeenCalled();
    expect(win.listenerCount('pointerup')).toBe(0);
  });
});

describe('clip snap resolver', () => {
  const base = { grid: 1, snapToGrid: true, bypassSnap: false, thresholdBeats: 0.25, duration: 2 };

  it('snaps start and end to nearby clip edges, markers and loop bounds', () => {
    const targets = collectClipSnapTargets({
      clips: [{ id: 'a', start: 8, duration: 4 }],
      excludeIds: ['moving'],
      markers: [{ position: 16 }],
      playhead: 3.1,
      isLooping: true,
      loopStart: 0,
      loopEnd: 12,
    });
    const byEnd = resolveClipSnap({ ...base, rawStart: 6.1, targets });
    expect(byEnd.beat).toBeCloseTo(6);
    expect(byEnd.guideBeat).toBeCloseTo(8);
    expect(byEnd.kind).toBe('edge');

    const byMarker = resolveClipSnap({ ...base, rawStart: 13.9, duration: 2, targets });
    expect(byMarker.beat).toBeCloseTo(14);
    expect(byMarker.guideBeat).toBeCloseTo(16);
    expect(byMarker.kind).toBe('marker');
  });

  it('falls back to grid and bypasses all snapping with Shift', () => {
    const targets = collectClipSnapTargets({ clips: [] });
    const snapped = resolveClipSnap({ ...base, rawStart: 2.31, targets });
    expect(snapped.beat).toBeCloseTo(2);
    expect(snapped.kind).toBe('grid');
    const bypassed = resolveClipSnap({ ...base, rawStart: 2.31, bypassSnap: true, targets });
    expect(bypassed.beat).toBeCloseTo(2.31);
    expect(bypassed.guideBeat).toBeNull();
  });
});
