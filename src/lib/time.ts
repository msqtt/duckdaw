export type TimeSignature = [number, number];

export function beatsPerBar([numerator, denominator]: TimeSignature): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || numerator <= 0 || denominator <= 0) {
    throw new Error('Invalid time signature');
  }
  return numerator * (4 / denominator);
}

export function beatsToTransportPosition(beats: number, signature: TimeSignature): string {
  const safeBeats = Math.max(0, Number.isFinite(beats) ? beats : 0);
  const perBar = beatsPerBar(signature);
  let bars = Math.floor(safeBeats / perBar);
  let remainder = safeBeats - bars * perBar;
  let quarterBeats = Math.floor(remainder);
  let sixteenths = Math.round((remainder - quarterBeats) * 4);

  if (sixteenths === 4) {
    quarterBeats += 1;
    sixteenths = 0;
  }
  if (quarterBeats >= perBar) {
    bars += 1;
    quarterBeats = 0;
  }
  return `${bars}:${quarterBeats}:${sixteenths}`;
}

export function transportPositionToBeats(position: string | number, signature: TimeSignature): number {
  if (typeof position === 'number') return Math.max(0, position);
  const [bars = '0', quarterBeats = '0', sixteenths = '0'] = position.split(':');
  return Math.max(
    0,
    Number(bars) * beatsPerBar(signature) + Number(quarterBeats) + Number(sixteenths) / 4,
  );
}

export function beatsToSeconds(beats: number, bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) throw new Error('Invalid BPM');
  return beats * 60 / bpm;
}

export function secondsToBeats(seconds: number, bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) throw new Error('Invalid BPM');
  return seconds * bpm / 60;
}

export type SnapMode =
  | 'bar'
  | 'half'
  | 'quarter'
  | 'quarterT'
  | 'eighth'
  | 'eighthT'
  | 'sixteenth'
  | 'sixteenthT'
  | 'thirtySecond'
  | 'thirtySecondT';

export const SNAP_MODES: { value: SnapMode; label: string }[] = [
  { value: 'bar', label: 'Bar' },
  { value: 'half', label: '1/2' },
  { value: 'quarter', label: '1/4' },
  { value: 'quarterT', label: '1/4T' },
  { value: 'eighth', label: '1/8' },
  { value: 'eighthT', label: '1/8T' },
  { value: 'sixteenth', label: '1/16' },
  { value: 'sixteenthT', label: '1/16T' },
  { value: 'thirtySecond', label: '1/32' },
  { value: 'thirtySecondT', label: '1/32T' },
];

// Resolve a snap mode to a quarter-note beat interval. "bar" depends on the
// current meter (e.g. 3 beats in 3/4, 3 in 6/8, 3.5 in 7/8).
export function resolveSnapBeats(mode: SnapMode, signature: TimeSignature): number {
  switch (mode) {
    case 'bar': return beatsPerBar(signature);
    case 'half': return 2;
    case 'quarter': return 1;
    case 'quarterT': return 2 / 3;
    case 'eighth': return 0.5;
    case 'eighthT': return 1 / 3;
    case 'sixteenth': return 0.25;
    case 'sixteenthT': return 1 / 6;
    case 'thirtySecond': return 0.125;
    case 'thirtySecondT': return 1 / 12;
  }
}

// True when a grid line at `beats` is a beat boundary (for brighter styling).
export function isBeatBoundary(beats: number): boolean {
  return Math.abs(beats - Math.round(beats)) < 0.001;
}
