import type { Clip, Track } from '../store/dawStore';
import {
  applySwingToNotes, DEFAULT_KEY_SIGNATURE, DEFAULT_SWING, normalizeKeySignature, normalizeSwing,
  normalizeTempoEvents, normalizeTimeSignatureEvents, type KeySignature, type SwingSettings,
  type TempoEvent, type TimeSignatureEvent,
} from './timing';

// Minimal Type-1 Standard MIDI File writer (no dependency).

const TICKS_PER_QUARTER = 480;

function noteToMidi(name: string): number {
  const match = /^([A-G])([#b]?)(-?\d+)$/.exec(name);
  if (!match) return 60;
  const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const accidental = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0;
  return (Number(match[3]) + 1) * 12 + base[match[1]] + accidental;
}

function vlq(value: number): number[] {
  let v = Math.max(0, Math.round(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function chunk(id: string, data: number[]): number[] {
  const length = data.length;
  return [
    ...id.split('').map(c => c.charCodeAt(0)),
    (length >>> 24) & 0xff, (length >>> 16) & 0xff, (length >>> 8) & 0xff, length & 0xff,
    ...data,
  ];
}

function metaText(type: number, text: string): number[] {
  const bytes = [...text].map(c => c.charCodeAt(0) & 0xff);
  return [0, 0xff, type, ...vlq(bytes.length), ...bytes];
}

interface MidiEvent {
  tick: number;
  order: number; // note-off before note-on at the same tick
  bytes: number[];
}

function trackChunk(name: string, events: MidiEvent[], extraMeta: number[][] = []): number[] {
  const sorted = [...events].sort((a, b) => a.tick - b.tick || a.order - b.order);
  const data: number[] = [...metaText(0x03, name)];
  for (const meta of extraMeta) data.push(...meta);
  let lastTick = 0;
  for (const event of sorted) {
    data.push(...vlq(event.tick - lastTick), ...event.bytes);
    lastTick = event.tick;
  }
  data.push(0, 0xff, 0x2f, 0); // end of track
  return chunk('MTrk', data);
}

export interface MidiExportState {
  projectName: string;
  bpm: number;
  timeSignature: [number, number];
  tracks: Track[];
  clips: Clip[];
  activeArrangementId: string | null;
  tempoEvents?: TempoEvent[];
  timeSignatureEvents?: TimeSignatureEvent[];
  swing?: SwingSettings;
  keySignature?: KeySignature;
}

function metaBytes(type: number, payload: number[]): number[] {
  return [0xff, type, ...vlq(payload.length), ...payload];
}

const MAJOR_FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];

function keySignatureBytes(key: KeySignature): number[] {
  const normalized = normalizeKeySignature(key);
  const minorLike = ['minor', 'dorian', 'phrygian', 'locrian', 'harmonicMinor', 'pentatonicMinor', 'blues'].includes(normalized.scale);
  let fifths = MAJOR_FIFTHS[normalized.root] ?? 0;
  if (minorLike) fifths -= 3;
  if (normalized.scale !== 'major' && normalized.scale !== 'minor') fifths = 0;
  return metaBytes(0x59, [fifths & 0xff, minorLike ? 1 : 0]);
}

function serializeConductor(events: MidiEvent[]): number[] {
  const sorted = [...events].sort((a, b) => a.tick - b.tick || a.order - b.order);
  const data: number[] = [];
  let lastTick = 0;
  for (const event of sorted) {
    data.push(...vlq(event.tick - lastTick), ...event.bytes);
    lastTick = event.tick;
  }
  data.push(0, 0xff, 0x2f, 0);
  return chunk('MTrk', data);
}

export function buildMidiBytes(state: MidiExportState): Uint8Array {
  const tempoEvents = normalizeTempoEvents(state.tempoEvents, state.bpm);
  const meterEvents = normalizeTimeSignatureEvents(state.timeSignatureEvents, state.timeSignature);
  const swing = normalizeSwing(state.swing ?? DEFAULT_SWING);
  const keySignature = normalizeKeySignature(state.keySignature ?? DEFAULT_KEY_SIGNATURE);
  const conductorEvents: MidiEvent[] = [
    { tick: 0, order: 0, bytes: metaBytes(0x03, [...(state.projectName || 'DuckDAW Project')].map(c => c.charCodeAt(0) & 0xff)) },
  ];
  tempoEvents.forEach(event => {
    const usPerQuarter = Math.max(1, Math.round(60_000_000 / event.bpm));
    conductorEvents.push({
      tick: Math.round(event.beat * TICKS_PER_QUARTER),
      order: 1,
      bytes: metaBytes(0x51, [(usPerQuarter >> 16) & 0xff, (usPerQuarter >> 8) & 0xff, usPerQuarter & 0xff]),
    });
  });
  meterEvents.forEach(event => {
    const denominatorPower = Math.max(0, Math.round(Math.log2(event.denominator)));
    conductorEvents.push({
      tick: Math.round(event.beat * TICKS_PER_QUARTER),
      order: 2,
      bytes: metaBytes(0x58, [event.numerator, denominatorPower, 24, 8]),
    });
  });
  conductorEvents.push({ tick: 0, order: 3, bytes: keySignatureBytes(keySignature) });

  const trackChunks: number[][] = [serializeConductor(conductorEvents)];
  const activeClips = state.clips.filter(clip => clip.arrangementId === state.activeArrangementId);

  for (const track of state.tracks) {
    if (track.type !== 'midi') continue;
    const events: MidiEvent[] = [];
    for (const clip of activeClips.filter(c => c.trackId === track.id)) {
      const notes = applySwingToNotes(clip.notes ?? [], swing);
      for (const note of notes) {
        if (note.start >= clip.duration) continue;
        const midi = Math.min(127, Math.max(0, noteToMidi(note.note)));
        const velocity = Math.min(127, Math.max(1, Math.round(note.velocity * 127)));
        const startTick = Math.round((clip.start + note.start) * TICKS_PER_QUARTER);
        const endTick = Math.round((clip.start + Math.min(note.start + note.duration, clip.duration)) * TICKS_PER_QUARTER);
        events.push({ tick: startTick, order: 1, bytes: [0x90, midi, velocity] });
        events.push({ tick: Math.max(startTick + 1, endTick), order: 0, bytes: [0x80, midi, 0] });
      }
    }
    trackChunks.push(trackChunk(track.name, events));
  }

  const header = chunk('MThd', [0, 1, (trackChunks.length >> 8) & 0xff, trackChunks.length & 0xff, (TICKS_PER_QUARTER >> 8) & 0xff, TICKS_PER_QUARTER & 0xff]);
  return new Uint8Array([...header, ...trackChunks.flat()]);
}

export function buildMidiBlob(state: MidiExportState): Blob {
  return new Blob([buildMidiBytes(state).buffer as ArrayBuffer], { type: 'audio/midi' });
}