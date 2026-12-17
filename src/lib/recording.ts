import type { Note } from '../store/dawStore';

export interface RecordSettings {
  countInBars: 0 | 1 | 2;
  punchEnabled: boolean;
  punchIn: number;
  punchOut: number;
  mode: 'overdub' | 'replace';
  quantizeOnRecord: boolean;
  quantizeGrid: number;
  latencyMs: number;
  loopTakes: boolean;
  autoMetronome: boolean;
  midiDeviceId: string | null;
  midiChannel: number | null;
  micDeviceId: string | null;
  micGain: number;
  micMonitor: boolean;
}

export const DEFAULT_RECORD_SETTINGS: RecordSettings = {
  countInBars: 0,
  punchEnabled: false,
  punchIn: 0,
  punchOut: 16,
  mode: 'overdub',
  quantizeOnRecord: false,
  quantizeGrid: 0.25,
  latencyMs: 0,
  loopTakes: false,
  autoMetronome: true,
  midiDeviceId: null,
  midiChannel: null,
  micDeviceId: null,
  micGain: 1,
  micMonitor: false,
};

export function normalizeRecordSettings(settings: Partial<RecordSettings> | undefined): RecordSettings {
  const merged = { ...DEFAULT_RECORD_SETTINGS, ...(settings ?? {}) };
  return {
    ...merged,
    countInBars: merged.countInBars === 1 || merged.countInBars === 2 ? merged.countInBars : 0,
    mode: merged.mode === 'replace' ? 'replace' : 'overdub',
    punchIn: Math.max(0, Number.isFinite(merged.punchIn) ? merged.punchIn : 0),
    punchOut: Math.max(0, Number.isFinite(merged.punchOut) ? merged.punchOut : 16),
    quantizeGrid: Math.max(1 / 64, Number.isFinite(merged.quantizeGrid) ? merged.quantizeGrid : 0.25),
    latencyMs: Math.max(-1000, Math.min(1000, Number.isFinite(merged.latencyMs) ? merged.latencyMs : 0)),
    micGain: Math.max(0, Math.min(4, Number.isFinite(merged.micGain) ? merged.micGain : 1)),
  };
}

// Convert a DOM/Web-MIDI event timestamp (performance.now() milliseconds) into a
// transport beat using the callback's transport beat as the reference point, with
// compensation for reported input latency and transport playing state.
export function timestampToBeat(params: {
  eventTimeMs: number;
  nowMs: number;
  nowBeat: number;
  bpm: number;
  latencyMs: number;
  isPlaying: boolean;
}): number {
  if (!params.isPlaying) return Math.max(0, params.nowBeat - params.latencyMs / 1000 * (params.bpm / 60));
  const elapsedMs = Math.max(0, Math.min(5000, params.nowMs - params.eventTimeMs));
  const totalMs = elapsedMs + params.latencyMs;
  return Math.max(0, params.nowBeat - (totalMs / 1000) * (params.bpm / 60));
}

export function quantizeRecordedNotes(notes: Note[], grid: number, strength = 1): Note[] {
  if (!Number.isFinite(grid) || grid <= 0) return notes;
  const amount = Math.max(0, Math.min(1, strength));
  return notes.map(note => {
    const target = Math.round(note.start / grid) * grid;
    return { ...note, start: Math.max(0, note.start + (target - note.start) * amount) };
  });
}

export interface PunchOptions {
  enabled: boolean;
  punchIn: number;
  punchOut: number;
}

// Clip a recording pass to the punch window. `notes` use start relative to
// `recordingStartBeat` (absolute transport beat at capture start).
export function applyPunchToNotes(
  notes: Note[],
  recordingStartBeat: number,
  punch: PunchOptions,
): { startBeat: number; notes: Note[]; endBeat: number } {
  const absoluteNotes = notes.map(note => ({
    ...note,
    absStart: recordingStartBeat + note.start,
    absEnd: recordingStartBeat + note.start + note.duration,
  }));
  if (!punch.enabled || punch.punchOut <= punch.punchIn) {
    const endBeat = absoluteNotes.reduce((max, note) => Math.max(max, note.absEnd), recordingStartBeat);
    return {
      startBeat: recordingStartBeat,
      endBeat,
      notes: absoluteNotes.map(({ absStart, absEnd, ...note }) => ({ ...note, start: absStart - recordingStartBeat })),
    };
  }
  const windowStart = punch.punchIn;
  const windowEnd = punch.punchOut;
  const startBeat = Math.max(recordingStartBeat, windowStart);
  const endBeat = Math.max(startBeat, Math.min(
    windowEnd,
    absoluteNotes.reduce((max, note) => Math.max(max, note.absEnd), startBeat),
  ));
  const clipped: Note[] = [];
  for (const note of absoluteNotes) {
    if (note.absEnd <= windowStart || note.absStart >= windowEnd) continue;
    const absStart = Math.max(note.absStart, windowStart);
    const absEnd = Math.min(note.absEnd, windowEnd);
    if (absEnd <= absStart) continue;
    clipped.push({
      ...note,
      start: absStart - startBeat,
      duration: Math.max(1 / 64, absEnd - absStart),
    } as Note);
  }
  return {
    startBeat,
    endBeat: Math.max(endBeat, startBeat + 1 / 4),
    notes: clipped.map(({ absStart, absEnd, ...note }: any) => note),
  };
}

export function countInBeats(bars: number, beatsPerBar: number): number {
  if (bars <= 0) return 0;
  return bars * beatsPerBar;
}

export function nextTakeName(existingNames: string[]): string {
  const takeNumbers = existingNames
    .map(name => /^Take (\d+)$/.exec(name))
    .filter((match): match is RegExpExecArray => match !== null)
    .map(match => Number(match[1]));
  return `Take ${(takeNumbers.length > 0 ? Math.max(...takeNumbers) : 0) + 1}`;
}
