type FrameCallback = () => void;

const subscribers = new Set<FrameCallback>();
let rafId: number | null = null;
let frameNumber = 0;

export function getFrameNumber() {
  return frameNumber;
}

function tick() {
  rafId = null;
  frameNumber += 1;
  for (const callback of [...subscribers]) {
    try {
      callback();
    } catch (error) {
      console.error('Frame ticker callback failed', error);
    }
  }
  if (subscribers.size > 0) schedule();
}

function schedule() {
  if (rafId !== null) return;
  if (typeof requestAnimationFrame === 'undefined') return;
  rafId = requestAnimationFrame(tick);
}

// One shared requestAnimationFrame loop for all playheads and meters, so the
// number of visual animations does not multiply native frame callbacks.
export function subscribeFrame(callback: FrameCallback): () => void {
  subscribers.add(callback);
  schedule();
  return () => {
    subscribers.delete(callback);
    if (subscribers.size === 0 && rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
}

export function frameSubscriberCount() {
  return subscribers.size;
}
