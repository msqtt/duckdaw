import { midiToNoteName } from './noteUtils';
import type { KeySignature, TempoEvent, TimeSignatureEvent } from './timing';

export interface ImportedMidiNote {
  note: string;
  midi: number;
  start: number; // beats
  duration: number; // beats
  velocity: number;
  channel: number;
}

export interface ImportedMidiTrack {
  index: number;
  name: string;
  channel: number;
  noteCount: number;
  durationBeats: number;
  notes: ImportedMidiNote[];
}

export interface ParsedMidiFile {
  format: number;
  ppq: number;
  bpm: number;
  timeSignature: [number, number];
  keySignature?: string;
  keySignatureData?: KeySignature;
  tempoEvents: TempoEvent[];
  timeSignatureEvents: TimeSignatureEvent[];
  tracks: ImportedMidiTrack[];
  durationBeats: number;
}

class MidiReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  public pos = 0;

  constructor(data: ArrayBuffer | Uint8Array) {
    this.bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
  }

  get length() { return this.bytes.length; }

  ensure(count: number, label: string) {
    if (this.pos + count > this.bytes.length) {
      throw new Error(`Malformed MIDI file: unexpected end while reading ${label}`);
    }
  }

  seek(pos: number) { this.pos = pos; }
  u8() { this.ensure(1, 'byte'); return this.bytes[this.pos++]; }
  u16() { this.ensure(2, '16-bit value'); const value = this.view.getUint16(this.pos); this.pos += 2; return value; }
  u32() { this.ensure(4, '32-bit value'); const value = this.view.getUint32(this.pos); this.pos += 4; return value; }
  ascii(count: number) {
    this.ensure(count, 'chunk id');
    let result = '';
    for (let i = 0; i < count; i++) result += String.fromCharCode(this.bytes[this.pos++]);
    return result;
  }
  slice(count: number) {
    this.ensure(count, 'event data');
    const result = this.bytes.slice(this.pos, this.pos + count);
    this.pos += count;
    return result;
  }
  vlq(): number {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const byte = this.u8();
      value = (value << 7) | (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
    throw new Error('Malformed MIDI file: invalid variable-length quantity');
  }
}

const KEY_SIGNATURES: Record<string, string> = {
  '-7': 'Cb', '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F',
  '0': 'C', '1': 'G', '2': 'D', '3': 'A', '4': 'E', '5': 'B', '6': 'F#', '7': 'C#',
};

interface RawNote {
  channel: number;
  midi: number;
  startTick: number;
  endTick: number;
  velocity: number;
}

interface RawTrack {
  name: string;
  notes: RawNote[];
}

function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8').decode(bytes).replace(/\0/g, '').trim();
  } catch {
    return String.fromCharCode(...bytes).trim();
  }
}

function parseTrack(reader: MidiReader, length: number, index: number): {
  track: RawTrack;
  tempo?: number;
  tempoEvents: Array<{ tick: number; bpm: number }>;
  timeSignature?: [number, number];
  timeSignatureEvents: Array<{ tick: number; numerator: number; denominator: number }>;
  keySignature?: string;
  keySignatureData?: KeySignature;
  endTick: number;
} {
  const end = reader.pos + length;
  if (end > reader.length) throw new Error('Malformed MIDI file: track chunk exceeds file length');
  let tick = 0;
  let runningStatus = 0;
  let name = '';
  const active = new Map<string, Array<{ tick: number; velocity: number }>>();
  const notes: RawNote[] = [];
  let tempo: number | undefined;
  let timeSignature: [number, number] | undefined;
  let keySignature: string | undefined;
  let keySignatureData: KeySignature | undefined;
  const tempoEvents: Array<{ tick: number; bpm: number }> = [];
  const timeSignatureEvents: Array<{ tick: number; numerator: number; denominator: number }> = [];

  const closeNote = (channel: number, midi: number, endTick: number) => {
    const key = `${channel}:${midi}`;
    const stack = active.get(key);
    if (!stack || stack.length === 0) return;
    const start = stack.shift()!;
    if (stack.length === 0) active.delete(key);
    const durationTicks = Math.max(1, endTick - start.tick);
    notes.push({ channel, midi, startTick: start.tick, endTick: start.tick + durationTicks, velocity: start.velocity });
  };

  while (reader.pos < end) {
    tick += reader.vlq();
    if (reader.pos >= end) break;
    let status = reader.u8();

    if (status === 0xff) {
      const type = reader.u8();
      const metaLength = reader.vlq();
      const data = reader.slice(metaLength);
      if (type === 0x2f) break;
      if (type === 0x03) name = decodeText(data);
      else if (type === 0x51 && data.length >= 3) {
        const us = (data[0] << 16) | (data[1] << 8) | data[2];
        if (us > 0) {
          const eventBpm = 60_000_000 / us;
          if (tempo === undefined) tempo = eventBpm;
          tempoEvents.push({ tick, bpm: eventBpm });
        }
      } else if (type === 0x58 && data.length >= 2) {
        const numerator = data[0];
        const denominator = Math.pow(2, data[1]);
        if (numerator > 0 && denominator >= 1 && denominator <= 64) {
          if (timeSignature === undefined) timeSignature = [numerator, denominator];
          timeSignatureEvents.push({ tick, numerator, denominator });
        }
      } else if (type === 0x59 && data.length >= 1) {
        const sf = data[0] > 127 ? data[0] - 256 : data[0];
        const mi = data.length >= 2 ? data[1] : 0;
        keySignature = KEY_SIGNATURES[String(sf)] ?? `${sf}`;
        const majorFifths = mi ? sf + 3 : sf;
        keySignatureData = {
          root: (((majorFifths * 7) % 12) + 12) % 12,
          scale: mi ? 'minor' : 'major',
        };
      }
      continue;
    }

    if (status === 0xf0 || status === 0xf7) {
      const sysExLength = reader.vlq();
      reader.slice(sysExLength);
      runningStatus = 0;
      continue;
    }

    let data1: number;
    if (status & 0x80) {
      if (status >= 0xf0) {
        runningStatus = 0;
        continue;
      }
      runningStatus = status;
      data1 = reader.u8();
    } else {
      if (runningStatus === 0) throw new Error('Malformed MIDI file: data byte without running status');
      data1 = status;
      status = runningStatus;
    }

    const kind = status & 0xf0;
    const channel = status & 0x0f;
    if (kind === 0xc0 || kind === 0xd0) {
      continue;
    }
    if (reader.pos + 1 > end) throw new Error('Malformed MIDI file: truncated channel event');
    const data2 = reader.u8();

    if (kind === 0x90 && data2 > 0) {
      const key = `${channel}:${data1}`;
      const stack = active.get(key) ?? [];
      stack.push({ tick, velocity: Math.max(0, Math.min(1, data2 / 127)) });
      active.set(key, stack);
    } else if (kind === 0x80 || (kind === 0x90 && data2 === 0)) {
      closeNote(channel, data1, tick);
    } else if (kind === 0xa0) {
      const key = `${channel}:${data1}`;
      if (data2 === 0) closeNote(channel, data1, tick);
    }
  }

  for (const [key, stack] of active) {
    const [channel, midiText] = key.split(':');
    const midi = Number(midiText);
    for (const start of stack) {
      notes.push({ channel: Number(channel), midi, startTick: start.tick, endTick: Math.max(start.tick + 1, tick), velocity: start.velocity });
    }
  }

  notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
  return {
    track: { name: name || `Track ${index + 1}`, notes },
    tempo,
    tempoEvents,
    timeSignature,
    timeSignatureEvents,
    keySignature,
    keySignatureData,
    endTick: tick,
  };
}

export function parseMidiFile(data: ArrayBuffer | Uint8Array): ParsedMidiFile {
  const reader = new MidiReader(data);
  if (reader.length < 14) throw new Error('Malformed MIDI file: file is too short');
  if (reader.ascii(4) !== 'MThd') throw new Error('Not a Standard MIDI File (missing MThd header)');
  const headerLength = reader.u32();
  if (headerLength < 6) throw new Error('Malformed MIDI file: header too short');
  const format = reader.u16();
  if (format > 2) throw new Error(`Unsupported MIDI file format ${format}`);
  const declaredTracks = reader.u16();
  const division = reader.u16();
  reader.slice(headerLength - 6);

  const isSmpte = (division & 0x8000) !== 0;
  let ppq = 480;
  let smpteTicksPerSecond = 0;
  if (isSmpte) {
    const fpsByte = 256 - ((division >> 8) & 0xff);
    const fps = fpsByte === 29 ? 29.97 : fpsByte;
    const ticksPerFrame = division & 0xff;
    if (fps <= 0 || ticksPerFrame <= 0) throw new Error('Malformed MIDI file: invalid SMPTE division');
    smpteTicksPerSecond = fps * ticksPerFrame;
  } else {
    ppq = division;
    if (ppq <= 0) throw new Error('Malformed MIDI file: invalid PPQ division');
  }

  const rawTracks: RawTrack[] = [];
  let bpm = 120;
  let timeSignature: [number, number] = [4, 4];
  let timeSignatureFound = false;
  let keySignature: string | undefined;
  let keySignatureData: KeySignature | undefined;
  let tempoFound = false;
  let maxEndTick = 0;
  const rawTempoEvents: Array<{ tick: number; bpm: number }> = [];
  const rawTimeSignatureEvents: Array<{ tick: number; numerator: number; denominator: number }> = [];

  let chunksRead = 0;
  while (reader.pos < reader.length && chunksRead < 4096) {
    if (reader.pos + 8 > reader.length) {
      throw new Error('Malformed MIDI file: truncated chunk header');
    }
    const id = reader.ascii(4);
    const length = reader.u32();
    if (length > reader.length - reader.pos) {
      throw new Error(`Malformed MIDI file: chunk ${id} exceeds file length`);
    }
    chunksRead++;
    if (id !== 'MTrk') {
      reader.slice(length);
      continue;
    }
    const parsed = parseTrack(reader, length, rawTracks.length);
    rawTracks.push(parsed.track);
    maxEndTick = Math.max(maxEndTick, parsed.endTick);
    rawTempoEvents.push(...parsed.tempoEvents);
    rawTimeSignatureEvents.push(...parsed.timeSignatureEvents);
    if (parsed.tempo !== undefined && !tempoFound) { bpm = parsed.tempo; tempoFound = true; }
    if (parsed.timeSignature !== undefined && !timeSignatureFound) {
      timeSignature = parsed.timeSignature;
      timeSignatureFound = true;
    }
    if (parsed.keySignature && !keySignature) keySignature = parsed.keySignature;
    if (parsed.keySignatureData && !keySignatureData) keySignatureData = parsed.keySignatureData;
  }

  if (rawTracks.length === 0) throw new Error('Malformed MIDI file: no track chunks found');
  if (rawTracks.length !== declaredTracks && declaredTracks > 0) {
    // Some writers declare wrong counts; keep parsing what exists unless nothing was declared.
  }

  const ticksPerQuarter = isSmpte ? smpteTicksPerSecond * (60 / bpm) : ppq;
  const ticksToBeats = (tick: number) => tick / ticksPerQuarter;

  const tracks: ImportedMidiTrack[] = [];
  rawTracks.forEach((raw, rawIndex) => {
    if (raw.notes.length === 0) return;
    const byChannel = new Map<number, RawNote[]>();
    for (const note of raw.notes) {
      const list = byChannel.get(note.channel);
      if (list) list.push(note);
      else byChannel.set(note.channel, [note]);
    }
    for (const [channel, channelNotes] of [...byChannel.entries()].sort((a, b) => a[0] - b[0])) {
      const notes: ImportedMidiNote[] = channelNotes.map(note => ({
        note: midiToNoteName(note.midi),
        midi: note.midi,
        start: Math.max(0, ticksToBeats(note.startTick)),
        duration: Math.max(0.015625, ticksToBeats(note.endTick - note.startTick)),
        velocity: note.velocity,
        channel,
      }));
      const durationBeats = Math.max(...notes.map(note => note.start + note.duration));
      const multi = byChannel.size > 1;
      tracks.push({
        index: tracks.length,
        name: multi ? `${raw.name} · Ch ${channel + 1}` : raw.name,
        channel,
        noteCount: notes.length,
        durationBeats,
        notes,
      });
    }
  });

  const durationBeats = tracks.reduce((max, track) => Math.max(max, track.durationBeats), 0);
  const tempoEvents: TempoEvent[] = rawTempoEvents
    .filter(event => event.tick >= 0)
    .map(event => ({ beat: Math.max(0, event.tick / ticksPerQuarter), bpm: event.bpm }));
  const timeSignatureEvents: TimeSignatureEvent[] = rawTimeSignatureEvents
    .filter(event => event.tick >= 0)
    .map(event => ({ beat: Math.max(0, event.tick / ticksPerQuarter), numerator: event.numerator, denominator: event.denominator }));
  return {
    format,
    ppq: Math.round(ticksPerQuarter),
    bpm: Math.round(bpm * 1000) / 1000,
    timeSignature,
    keySignature,
    keySignatureData,
    tempoEvents,
    timeSignatureEvents,
    tracks,
    durationBeats,
  };
}

export async function parseMidiFileBlob(file: Blob): Promise<ParsedMidiFile> {
  const buffer = await file.arrayBuffer();
  return parseMidiFile(buffer);
}

export function isMidiFile(file: { name: string; type?: string }): boolean {
  const lower = file.name.toLowerCase();
  return lower.endsWith('.mid') || lower.endsWith('.midi') || file.type === 'audio/midi' || file.type === 'audio/x-midi';
}

export function guessInstrumentForMidiTrack(track: Pick<ImportedMidiTrack, 'channel' | 'name'>): string {
  if (track.channel === 9) return 'drum';
  const name = track.name.toLowerCase();
  if (name.includes('bass') || name.includes('sub')) return 'bass';
  if (name.includes('drum') || name.includes('kick') || name.includes('snare') || name.includes('perc')) return 'drum';
  if (name.includes('pad')) return 'pad';
  if (name.includes('pluck')) return 'pluck';
  if (name.includes('piano') || name.includes('keys')) return 'piano';
  if (name.includes('lead') || name.includes('growl')) return 'synth';
  return 'synth';
}
