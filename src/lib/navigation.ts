import { beatsPerBar, type TimeSignature } from './time';

export interface BarBeatPosition {
  bar: number;
  beat: number;
  sixteenths: number;
}

export function beatsToBarBeat(beats: number, signature: TimeSignature): BarBeatPosition {
  const perBar = beatsPerBar(signature);
  const safe = Math.max(0, Number.isFinite(beats) ? beats : 0);
  const bars = Math.floor(safe / perBar + 1e-9);
  let rem = Math.max(0, safe - bars * perBar);
  let beat = Math.floor(rem + 1e-9);
  let sixteenths = Math.round((rem - beat) * 4);
  if (sixteenths >= 4) { beat += 1; sixteenths = 0; }
  if (beat >= perBar) { return { bar: bars + 2, beat: 1, sixteenths: 0 }; }
  return { bar: bars + 1, beat: beat + 1, sixteenths };
}

export function formatBarsBeats(beats: number, signature: TimeSignature): string {
  const { bar, beat, sixteenths } = beatsToBarBeat(beats, signature);
  return `${bar}:${beat}:${sixteenths}`;
}

// Accepts "33" (bar number), "17:2" (bar:beat) or "17:2:3" (bar:beat:sixteenth),
// all 1-based like the ruler, and returns a quarter-note beat position.
export function parsePositionInput(input: string, signature: TimeSignature): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/[.:\s]+/).filter(Boolean);
  if (parts.length === 0 || parts.length > 3) return null;
  const nums = parts.map(part => Number(part));
  if (nums.some(value => !Number.isFinite(value) || value < 0)) return null;
  const perBar = beatsPerBar(signature);
  const [bar = 1, beat = 1, sixteenth = 0] = nums;
  if (parts.length === 1 && !trimmed.includes(':')) {
    return Math.max(0, (bar - 1) * perBar);
  }
  return Math.max(0, (bar - 1) * perBar + Math.max(0, beat - 1) + Math.max(0, sixteenth) / 4);
}

export function computeTimelineBeats(params: {
  clips: { start: number; duration: number }[];
  markers?: { position: number }[];
  loopStart?: number;
  loopEnd?: number;
  playhead?: number;
  minimumBeats?: number;
  padBeats?: number;
  signature: TimeSignature;
}): number {
  const perBar = beatsPerBar(params.signature);
  const minimum = params.minimumBeats ?? perBar * 16;
  const pad = params.padBeats ?? perBar * 8;
  let end = 0;
  for (const clip of params.clips) {
    if (Number.isFinite(clip.start) && Number.isFinite(clip.duration)) {
      end = Math.max(end, clip.start + clip.duration);
    }
  }
  for (const marker of params.markers ?? []) {
    if (Number.isFinite(marker.position)) end = Math.max(end, marker.position);
  }
  if (params.loopStart !== undefined && Number.isFinite(params.loopStart)) end = Math.max(end, params.loopStart);
  if (params.loopEnd !== undefined && Number.isFinite(params.loopEnd)) end = Math.max(end, params.loopEnd);
  if (params.playhead !== undefined && Number.isFinite(params.playhead)) end = Math.max(end, params.playhead + perBar * 2);
  if (end <= minimum) return minimum;
  const withPad = end + pad;
  return Math.max(minimum, Math.ceil(withPad / perBar) * perBar);
}

export interface TapResult {
  bpm: number;
  taps: number;
}

// Tap tempo tracker: averages the recent tap intervals, resets after a pause,
// and clamps to the transport's supported 20-300 BPM range.
export class TapTempoTracker {
  private times: number[] = [];
  private readonly timeoutMs: number;
  private readonly maxTaps: number;

  constructor(timeoutMs = 2000, maxTaps = 6) {
    this.timeoutMs = timeoutMs;
    this.maxTaps = maxTaps;
  }

  tap(now = Date.now()): TapResult | null {
    if (this.times.length > 0 && now - this.times[this.times.length - 1] > this.timeoutMs) {
      this.times = [];
    }
    // Ignore double-triggered events closer than 100ms.
    if (this.times.length > 0 && now - this.times[this.times.length - 1] < 100) {
      return this.current();
    }
    this.times.push(now);
    if (this.times.length > this.maxTaps) this.times.shift();
    return this.current();
  }

  reset() {
    this.times = [];
  }

  get tapCount() {
    return this.times.length;
  }

  private current(): TapResult | null {
    if (this.times.length < 2) return null;
    let sum = 0;
    for (let i = 1; i < this.times.length; i++) sum += this.times[i] - this.times[i - 1];
    const averageMs = sum / (this.times.length - 1);
    if (averageMs <= 0) return null;
    const bpm = Math.round(Math.max(20, Math.min(300, 60000 / averageMs)));
    return { bpm, taps: this.times.length };
  }
}

export function adaptiveBarStep(pxPerBar: number, minLabelPx = 64): number {
  const steps = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];
  for (const step of steps) {
    if (step * pxPerBar >= minLabelPx) return step;
  }
  return steps[steps.length - 1];
}

export function visibleBarRange(params: {
  scrollLeft: number;
  viewportWidth: number;
  pxPerBeat: number;
  signature: TimeSignature;
  totalBeats: number;
}): { firstBar: number; lastBar: number; step: number } {
  const perBar = beatsPerBar(params.signature);
  const pxPerBar = Math.max(1e-6, perBar * params.pxPerBeat);
  const firstBar = Math.max(0, Math.floor(params.scrollLeft / pxPerBar) - 1);
  const lastBar = Math.max(firstBar, Math.min(
    Math.ceil(params.totalBeats / perBar),
    Math.ceil((params.scrollLeft + params.viewportWidth) / pxPerBar) + 1,
  ));
  return { firstBar, lastBar, step: adaptiveBarStep(pxPerBar) };
}

export function zoomAroundCursor(params: {
  zoom: number;
  nextZoom: number;
  scrollLeft: number;
  cursorOffsetX: number;
  minZoom?: number;
  maxZoom?: number;
}): { zoom: number; scrollLeft: number } {
  const minZoom = params.minZoom ?? 5;
  const maxZoom = params.maxZoom ?? 160;
  const zoom = Math.max(minZoom, Math.min(maxZoom, params.nextZoom));
  const beatAtCursor = (params.scrollLeft + params.cursorOffsetX) / params.zoom;
  return {
    zoom,
    scrollLeft: Math.max(0, beatAtCursor * zoom - params.cursorOffsetX),
  };
}

export function fitZoom(params: {
  viewportWidth: number;
  startBeat: number;
  endBeat: number;
  paddingPx?: number;
  minZoom?: number;
  maxZoom?: number;
}): { zoom: number; scrollLeft: number } {
  const minZoom = params.minZoom ?? 5;
  const maxZoom = params.maxZoom ?? 160;
  const padding = params.paddingPx ?? 32;
  const span = Math.max(0.25, params.endBeat - params.startBeat);
  const zoom = Math.max(minZoom, Math.min(maxZoom, (params.viewportWidth - padding) / span));
  return { zoom, scrollLeft: Math.max(0, params.startBeat * zoom) };
}
