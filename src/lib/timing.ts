import type { TimeSignature } from './time';

interface SwingableNote { start: number; duration: number }

export interface TempoEvent {
  beat: number;
  bpm: number;
}

export interface TimeSignatureEvent {
  beat: number;
  numerator: number;
  denominator: number;
}

export type SwingGrid = '8th' | '16th';

export interface SwingSettings {
  grid: SwingGrid;
  amount: number; // 0 = straight, 1 = 75% triplet-feel swing
}

export type ScaleType =
  | 'major' | 'minor' | 'dorian' | 'phrygian' | 'lydian' | 'mixolydian' | 'locrian'
  | 'harmonicMinor' | 'pentatonicMajor' | 'pentatonicMinor' | 'blues';

export interface KeySignature {
  root: number; // pitch class 0..11 (0 = C)
  scale: ScaleType;
}

export const DEFAULT_SWING: SwingSettings = { grid: '8th', amount: 0 };
export const DEFAULT_KEY_SIGNATURE: KeySignature = { root: 0, scale: 'minor' };

export const SCALE_INTERVALS: Record<ScaleType, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  pentatonicMajor: [0, 2, 4, 7, 9],
  pentatonicMinor: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
};

export const SCALE_LABELS: Record<ScaleType, string> = {
  major: 'Major', minor: 'Minor', dorian: 'Dorian', phrygian: 'Phrygian',
  lydian: 'Lydian', mixolydian: 'Mixolydian', locrian: 'Locrian',
  harmonicMinor: 'Harmonic Minor', pentatonicMajor: 'Pentatonic Major',
  pentatonicMinor: 'Pentatonic Minor', blues: 'Blues',
};

export const PITCH_CLASS_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function scalePitchClasses(key: KeySignature): number[] {
  const root = ((Math.round(key.root) % 12) + 12) % 12;
  return (SCALE_INTERVALS[key.scale] ?? SCALE_INTERVALS.minor).map(interval => (root + interval) % 12);
}

export function isPitchInKey(midi: number, key: KeySignature): boolean {
  return scalePitchClasses(key).includes(((midi % 12) + 12) % 12);
}

export function normalizeKeySignature(key: Partial<KeySignature> | undefined): KeySignature {
  const root = Math.max(0, Math.min(11, Math.round(Number(key?.root ?? 0))));
  const scale = key?.scale && key.scale in SCALE_INTERVALS ? key.scale : 'minor';
  return { root, scale };
}

export function normalizeSwing(swing: Partial<SwingSettings> | undefined): SwingSettings {
  const grid: SwingGrid = swing?.grid === '16th' ? '16th' : '8th';
  const raw = Number(swing?.amount ?? 0);
  const amount = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0;
  return { grid, amount };
}

export function normalizeTempoEvents(events: Partial<TempoEvent>[] | undefined, fallbackBpm = 120): TempoEvent[] {
  const safeFallback = Number.isFinite(fallbackBpm) ? Math.max(20, Math.min(300, fallbackBpm)) : 120;
  const byBeat = new Map<number, number>();
  for (const event of events ?? []) {
    const beat = Number(event?.beat);
    const bpm = Number(event?.bpm);
    if (!Number.isFinite(beat) || !Number.isFinite(bpm)) continue;
    byBeat.set(Math.max(0, beat), Math.max(20, Math.min(300, bpm)));
  }
  let normalized = [...byBeat.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([beat, bpm]) => ({ beat, bpm }));
  if (normalized.length === 0 || normalized[0].beat > 0) {
    normalized = [{ beat: 0, bpm: normalized[0]?.bpm ?? safeFallback }, ...normalized];
  }
  return normalized;
}

export function normalizeTimeSignatureEvents(
  events: Partial<TimeSignatureEvent>[] | undefined,
  fallback: TimeSignature = [4, 4],
): TimeSignatureEvent[] {
  const byBeat = new Map<number, { numerator: number; denominator: number }>();
  for (const event of events ?? []) {
    const beat = Number(event?.beat);
    const numerator = Math.round(Number(event?.numerator));
    const rawDen = Math.round(Number(event?.denominator));
    if (!Number.isFinite(beat) || !Number.isFinite(numerator) || !Number.isFinite(rawDen)) continue;
    if (numerator < 1 || numerator > 32 || rawDen < 1 || rawDen > 32) continue;
    const denominator = 2 ** Math.round(Math.log2(rawDen));
    byBeat.set(Math.max(0, beat), { numerator, denominator });
  }
  let normalized = [...byBeat.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([beat, value]) => ({ beat, ...value }));
  if (normalized.length === 0 || normalized[0].beat > 0) {
    normalized = [{ beat: 0, numerator: fallback[0], denominator: fallback[1] }, ...normalized];
  }
  return normalized;
}

export function bpmAtBeat(events: TempoEvent[], beat: number): number {
  let bpm = events[0]?.bpm ?? 120;
  for (const event of events) {
    if (event.beat <= beat + 1e-9) bpm = event.bpm;
    else break;
  }
  return bpm;
}

export function timeSignatureAtBeat(events: TimeSignatureEvent[], beat: number): TimeSignature {
  let sig: TimeSignature = [events[0]?.numerator ?? 4, events[0]?.denominator ?? 4];
  for (const event of events) {
    if (event.beat <= beat + 1e-9) sig = [event.numerator, event.denominator];
    else break;
  }
  return sig;
}

export function beatsToSecondsMapped(events: TempoEvent[], beat: number): number {
  const normalized = normalizeTempoEvents(events);
  if (!Number.isFinite(beat)) return 0;
  if (beat <= 0) return beat * (60 / normalized[0].bpm);
  let seconds = 0;
  let currentBeat = 0;
  let bpm = normalized[0].bpm;
  for (const event of normalized) {
    if (event.beat <= 0) { bpm = event.bpm; continue; }
    if (event.beat >= beat) break;
    seconds += (event.beat - currentBeat) * (60 / bpm);
    currentBeat = event.beat;
    bpm = event.bpm;
  }
  seconds += (beat - currentBeat) * (60 / bpm);
  return seconds;
}

export function secondsToBeatsMapped(events: TempoEvent[], seconds: number): number {
  const normalized = normalizeTempoEvents(events);
  if (!Number.isFinite(seconds)) return 0;
  if (seconds <= 0) return seconds * (normalized[0].bpm / 60);
  let remaining = seconds;
  let beat = 0;
  let bpm = normalized[0].bpm;
  for (let index = 0; index < normalized.length; index++) {
    const next = normalized[index + 1];
    const segmentSeconds = next
      ? (next.beat - normalized[index].beat) * (60 / bpm)
      : Infinity;
    if (remaining <= segmentSeconds) return beat + remaining * (bpm / 60);
    remaining -= segmentSeconds;
    if (next) {
      beat = next.beat;
      bpm = next.bpm;
    }
  }
  return beat + remaining * (bpm / 60);
}

export function beatsToSecondsBetweenMapped(events: TempoEvent[], startBeat: number, endBeat: number): number {
  return beatsToSecondsMapped(events, endBeat) - beatsToSecondsMapped(events, startBeat);
}

export interface MappedBarBeat {
  bar: number;
  beat: number;
  sixteenths: number;
}

export function beatToBarBeatMapped(events: TimeSignatureEvent[], beat: number): MappedBarBeat {
  const normalized = normalizeTimeSignatureEvents(events);
  const safe = Math.max(0, Number.isFinite(beat) ? beat : 0);
  let barBase = 1;
  let segmentStart = 0;
  for (let index = 0; index < normalized.length; index++) {
    const current = normalized[index];
    const next = normalized[index + 1];
    const nextBeat = next ? next.beat : Infinity;
    if (safe < nextBeat - 1e-9 || nextBeat === Infinity) {
      const perBar = current.numerator * (4 / current.denominator);
      if (perBar <= 0) return { bar: 1, beat: 1, sixteenths: 0 };
      const relative = Math.max(0, safe - segmentStart);
      const bars = Math.floor(relative / perBar + 1e-9);
      const within = Math.max(0, relative - bars * perBar);
      let wholeBeat = Math.floor(within + 1e-9);
      let sixteenths = Math.round((within - wholeBeat) * 4);
      if (sixteenths >= 4) { wholeBeat += 1; sixteenths = 0; }
      if (wholeBeat >= perBar) {
        return { bar: barBase + bars + 1, beat: 1, sixteenths: 0 };
      }
      return { bar: barBase + bars, beat: wholeBeat + 1, sixteenths };
    }
    const perBar = current.numerator * (4 / current.denominator);
    const consumed = Math.max(0, nextBeat - segmentStart);
    barBase += perBar > 0 ? Math.max(1, Math.ceil(consumed / perBar - 1e-9)) : 1;
    segmentStart = nextBeat;
  }
  return { bar: barBase, beat: 1, sixteenths: 0 };
}

export function formatMappedBarsBeats(events: TimeSignatureEvent[], beat: number): string {
  const { bar, beat: beatInBar, sixteenths } = beatToBarBeatMapped(events, beat);
  return `${bar}:${beatInBar}:${sixteenths}`;
}

export function parseMappedPositionInput(input: string, events: TimeSignatureEvent[]): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/[.:\s]+/).filter(Boolean);
  if (parts.length === 0 || parts.length > 3) return null;
  const nums = parts.map(part => Number(part));
  if (nums.some(value => !Number.isFinite(value) || value < 0)) return null;
  const targetBar = parts.length === 1 && !trimmed.includes(':') ? nums[0] : nums[0];
  const targetBeat = parts.length === 1 && !trimmed.includes(':') ? 1 : nums[1] ?? 1;
  const targetSixteenth = parts.length >= 3 ? nums[2] : 0;
  if (targetBar < 1) return 0;
  const normalized = normalizeTimeSignatureEvents(events);
  let barBase = 1;
  let segmentStart = 0;
  for (let index = 0; index < normalized.length; index++) {
    const current = normalized[index];
    const next = normalized[index + 1];
    const perBar = current.numerator * (4 / current.denominator);
    const nextBeat = next ? next.beat : Infinity;
    if (next) {
      const consumed = Math.max(0, nextBeat - segmentStart);
      const bars = perBar > 0 ? Math.max(1, Math.ceil(consumed / perBar - 1e-9)) : 1;
      const nextBarBase = barBase + bars;
      if (targetBar >= nextBarBase) {
        barBase = nextBarBase;
        segmentStart = nextBeat;
        continue;
      }
    }
    return Math.max(0, segmentStart + (targetBar - barBase) * perBar + (Math.max(1, targetBeat) - 1) + Math.max(0, targetSixteenth) / 4);
  }
  return 0;
}

export function swingGridBeats(grid: SwingGrid): number {
  return grid === '16th' ? 0.25 : 0.5;
}

// Delay every second grid subdivision to produce a 50%..75% swing ratio.
export function swingBeat(beat: number, swing: SwingSettings): number {
  const normalized = normalizeSwing(swing);
  if (normalized.amount <= 0 || !Number.isFinite(beat)) return beat;
  const grid = swingGridBeats(normalized.grid);
  const pair = grid * 2;
  const sign = beat < 0 ? -1 : 1;
  const abs = Math.abs(beat);
  const pairIndex = Math.floor(abs / pair + 1e-9);
  const within = abs - pairIndex * pair;
  if (within < grid - 1e-9) return beat;
  return sign * (pairIndex * pair + within + normalized.amount * grid * 0.5);
}

export function applySwingToNotes<T extends SwingableNote>(notes: T[], swing: SwingSettings): T[] {
  const normalized = normalizeSwing(swing);
  if (normalized.amount <= 0) return notes;
  return notes.map(note => {
    const shiftedStart = swingBeat(note.start, normalized);
    const originalEnd = note.start + note.duration;
    return {
      ...note,
      start: Math.max(0, shiftedStart),
      duration: Math.max(1 / 64, originalEnd - shiftedStart),
    };
  });
}

export function quantizeNotesToGrid<T extends SwingableNote>(notes: T[], grid: number, swing?: SwingSettings): T[] {
  const safeGrid = Math.max(1 / 64, grid);
  const quantized = notes.map(note => ({
    ...note,
    start: Math.round(note.start / safeGrid) * safeGrid,
  }));
  return swing ? applySwingToNotes(quantized, swing) : quantized;
}
