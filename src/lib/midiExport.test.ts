import { describe, expect, it } from 'vitest';
import { buildMidiBytes } from './midiExport';
import type { Clip, Track } from '../store/dawStore';

const track: Track = {
  id: 't1', name: 'Lead', type: 'midi', volume: 0.8, pan: 0,
  isMuted: false, isSolo: false, instrument: 'synth', color: '#fff', reverb: 0, delay: 0,
};

const clip: Clip = {
  id: 'c1', trackId: 't1', arrangementId: 'main', start: 0, duration: 4,
  type: 'midi', notes: [{ id: 'n1', note: 'A4', start: 1, duration: 1, velocity: 0.8 }],
};

const state = {
  projectName: 'Test', bpm: 120, timeSignature: [4, 4] as [number, number],
  tracks: [track], clips: [clip], activeArrangementId: 'main',
};

describe('MIDI export', () => {
  it('writes a valid Type-1 SMF header with one track per MIDI track plus conductor', () => {
    const bytes = buildMidiBytes(state);
    const text = String.fromCharCode(...bytes.slice(0, 4));
    expect(text).toBe('MThd');
    expect(bytes[8]).toBe(0); expect(bytes[9]).toBe(1); // format 1
    expect(bytes[10]).toBe(0); expect(bytes[11]).toBe(2); // 2 tracks
    expect(bytes[12]).toBe(1); expect(bytes[13]).toBe(0xe0); // 480 ticks/quarter
  });

  it('encodes tempo from BPM and note events at the right ticks', () => {
    const bytes = buildMidiBytes(state);
    const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    // 120 BPM = 500000 us/quarter = 0x07A120
    expect(hex).toContain('ff510307a120');
    // A4 = midi 69 = 0x45, velocity round(0.8*127) = 102 = 0x66
    // note on at tick 480 (vlq 0x83 0x60), note off at tick 960
    expect(hex).toContain('8360904566');
    expect(hex).toContain('8360804500');
  });

  it('parses sharps, flats and octaves', () => {
    const notes = [
      { id: 'a', note: 'C4', start: 0, duration: 1, velocity: 1 },
      { id: 'b', note: 'C#4', start: 1, duration: 1, velocity: 1 },
      { id: 'c', note: 'Bb3', start: 2, duration: 1, velocity: 1 },
    ];
    const bytes = buildMidiBytes({ ...state, clips: [{ ...clip, notes }] });
    const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    expect(hex).toContain('903c7f'); // C4 = 60
    expect(hex).toContain('903d7f'); // C#4 = 61
    expect(hex).toContain('903a7f'); // Bb3 = 58
  });

  it('encodes long delta times as multi-byte variable-length quantities', () => {
    const lateNote = { id: 'n', note: 'C4', start: 200, duration: 1, velocity: 1 };
    const bytes = buildMidiBytes({ ...state, clips: [{ ...clip, duration: 202, notes: [lateNote] }] });
    const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    // 200 beats * 480 = 96000 ticks = 0x17700 → vlq 0x85 0xEE 0x00
    expect(hex).toContain('85ee00903c7f');
  });

  it('writes tempo/meter change meta events, key signature and swing-shifted notes', () => {
    const bytes = buildMidiBytes({
      ...state,
      tempoEvents: [{ beat: 0, bpm: 120 }, { beat: 16, bpm: 140 }],
      timeSignatureEvents: [{ beat: 0, numerator: 4, denominator: 4 }, { beat: 16, numerator: 6, denominator: 8 }],
      keySignature: { root: 9, scale: 'minor' },
      swing: { grid: '8th', amount: 1 },
      clips: [{ ...clip, notes: [{ id: 's', note: 'C4', start: 0.5, duration: 0.5, velocity: 1 }] }],
    });
    const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    expect(hex).toContain('ff5103068a1b'); // 140 BPM at beat 16
    expect(hex).toContain('ff580406031808'); // 6/8 at beat 16
    expect(hex).toContain('ff59020001'); // A minor key signature
    expect(hex).toContain('8268903c7f'); // swung 8th at 0.75 beats = 360 ticks
  });

  it('skips audio tracks and clips outside the active arrangement', () => {
    const audioTrack: Track = { ...track, id: 't2', type: 'audio', instrument: undefined };
    const otherClip: Clip = { ...clip, id: 'c2', arrangementId: 'other' };
    const bytes = buildMidiBytes({ ...state, tracks: [track, audioTrack], clips: [clip, otherClip] });
    expect(bytes[11]).toBe(2); // conductor + 1 MIDI track
  });
});