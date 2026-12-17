import { describe, expect, it } from 'vitest';
import { buildMidiBytes } from './midiExport';
import { parseMidiFile } from './midiImport';
import type { Clip, Track } from '../store/dawStore';

const track: Track = {
  id: 't1', name: 'Lead', type: 'midi', volume: 0.8, pan: 0,
  isMuted: false, isSolo: false, instrument: 'synth', color: '#fff', reverb: 0, delay: 0,
};

const clip: Clip = {
  id: 'c1', trackId: 't1', arrangementId: 'main', start: 0, duration: 4,
  type: 'midi', notes: [
    { id: 'n1', note: 'A4', start: 1, duration: 1, velocity: 0.8 },
    { id: 'n2', note: 'C5', start: 2, duration: 0.5, velocity: 0.5 },
  ],
};

const state = {
  projectName: 'Test', bpm: 128, timeSignature: [3, 4] as [number, number],
  tracks: [track], clips: [clip], activeArrangementId: 'main',
};

function bytesFrom(hex: string): Uint8Array {
  return new Uint8Array(hex.trim().split(/\s+/).map(h => parseInt(h, 16)));
}

describe('MIDI import', () => {
  it('round-trips exported MIDI notes, velocities, tempo and time signature', () => {
    const parsed = parseMidiFile(buildMidiBytes(state));
    expect(parsed.format).toBe(1);
    expect(parsed.ppq).toBe(480);
    expect(parsed.bpm).toBeCloseTo(128, 2);
    expect(parsed.timeSignature).toEqual([3, 4]);
    expect(parsed.tracks).toHaveLength(1);
    const imported = parsed.tracks[0];
    expect(imported.name).toBe('Lead');
    expect(imported.notes).toHaveLength(2);
    expect(imported.notes[0].note).toBe('A4');
    expect(imported.notes[0].start).toBeCloseTo(1, 5);
    expect(imported.notes[0].duration).toBeCloseTo(1, 5);
    expect(imported.notes[0].velocity).toBeCloseTo(102 / 127, 3);
    expect(imported.notes[1].note).toBe('C5');
    expect(imported.notes[1].start).toBeCloseTo(2, 5);
    expect(imported.notes[1].duration).toBeCloseTo(0.5, 5);
  });

  function smf(format: number, ppq: number, tracks: string[]): Uint8Array {
    const bytes: number[] = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, format, 0, tracks.length, (ppq >> 8) & 0xff, ppq & 0xff];
    for (const hex of tracks) {
      const data = hex.trim().split(/\s+/).filter(Boolean).map(h => parseInt(h, 16));
      bytes.push(0x4d, 0x54, 0x72, 0x6b, (data.length >>> 24) & 0xff, (data.length >>> 16) & 0xff, (data.length >>> 8) & 0xff, data.length & 0xff, ...data);
    }
    return new Uint8Array(bytes);
  }

  it('parses format 0 with running status and splits channels', () => {
    const bytes = smf(0, 96, [`
      00 ff 03 05 4d 69 78 65 64
      00 ff 51 03 07 a1 20
      00 90 3c 64
      00 3e 40
      00 99 3e 50
      60 80 3c 00
      00 80 3e 00
      00 89 3e 00
      00 3e 00
      00 ff 2f 00
    `]);
    const parsed = parseMidiFile(bytes);
    expect(parsed.format).toBe(0);
    expect(parsed.tracks).toHaveLength(2);
    expect(parsed.tracks[0].channel).toBe(0);
    expect(parsed.tracks[0].notes).toHaveLength(2);
    expect(parsed.tracks[0].notes[0].note).toBe('C4');
    expect(parsed.tracks[0].notes[1].note).toBe('D4');
    expect(parsed.tracks[0].notes[0].duration).toBeCloseTo(1, 5);
    expect(parsed.tracks[1].channel).toBe(9);
    expect(parsed.tracks[1].notes).toHaveLength(1);
    expect(parsed.tracks[1].notes[0].note).toBe('D4');
  });

  it('handles multi-byte VLQ and overlapping same-pitch notes', () => {
    const bytes = smf(1, 96, [
      `00 ff 51 03 07 a1 20
       00 90 3c 7f
       00 90 3c 40
       60 80 3c 00
       60 80 3c 00
       00 ff 2f 00`,
      `00 ff 03 04 42 61 73 73
       83 60 91 24 60
       60 81 24 00
       00 ff 2f 00`,
    ]);
    const parsed = parseMidiFile(bytes);
    expect(parsed.tracks).toHaveLength(2);
    const leadNotes = parsed.tracks[0].notes;
    expect(leadNotes).toHaveLength(2);
    expect(leadNotes[0].start).toBeCloseTo(0, 5);
    expect(leadNotes[1].start).toBeCloseTo(0, 5);
    expect(leadNotes[0].duration).toBeCloseTo(1, 5);
    expect(leadNotes[1].duration).toBeCloseTo(2, 5);
    const bassNotes = parsed.tracks[1].notes;
    expect(bassNotes).toHaveLength(1);
    expect(bassNotes[0].note).toBe('C2');
    expect(bassNotes[0].start).toBeCloseTo(5, 5);
    expect(bassNotes[0].duration).toBeCloseTo(1, 5);
  });

  it('formats minor key signatures with their actual tonic and rounds imported tempo', () => {
    const bytes = smf(0, 96, [`
      00 ff 51 03 07 a1 21
      00 ff 59 02 fd 01
      00 90 3c 64
      60 80 3c 00
      00 ff 2f 00
    `]);
    const parsed = parseMidiFile(bytes);
    expect(parsed.keySignatureData).toEqual({ root: 0, scale: 'minor' });
    expect(parsed.keySignature).toBe('C minor');
    expect(parsed.bpm).toBe(120);
    expect(parsed.tempoEvents[0].bpm).toBe(120);
  });

  it('rejects malformed files with clear errors', () => {
    expect(() => parseMidiFile(new Uint8Array([1, 2, 3]))).toThrow(/too short/i);
    expect(() => parseMidiFile(new TextEncoder().encode('not a midi file at all'))).toThrow(/MThd/);
    expect(() => parseMidiFile(bytesFrom('4d 54 68 64 00 00 00 06 00 01 00 01 00 60 4d 54 72 6b 00 00 00 ff 00'))).toThrow(/exceeds file length/i);
    expect(() => parseMidiFile(bytesFrom('4d 54 68 64 00 00 00 06 00 01 00 01 00 60 4d 54 72 6b 00 00 00 03 81'))).toThrow(/Malformed MIDI/i);
  });
});
