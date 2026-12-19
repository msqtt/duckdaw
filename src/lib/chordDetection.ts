import type { Clip } from '../store/dawStore';
import { expandClipNotes } from './clipEdits';
import { noteNameToMidi } from './noteUtils';
import { applySwingToNotes, type SwingSettings } from './timing';

export const PITCH_CLASS_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export interface ChordQuality {
  id: string;
  label: string;
  symbol: string;
  intervals: number[];
}

export interface ChordMatch {
  root: number;
  rootName: string;
  qualityId: string;
  quality: string;
  symbol: string;
  name: string;
  bass: number;
  bassName: string;
  inversion: boolean;
  slash: boolean;
  pitchClasses: number[];
  notes: number[];
}

export interface NoteSpan {
  midi: number;
  start: number;
  end: number;
}

export interface ActiveNote {
  midi: number;
  note: string;
}

export const CHORD_QUALITIES: ChordQuality[] = [
  { id: 'major', label: 'Major', symbol: '', intervals: [0, 4, 7] },
  { id: 'minor', label: 'Minor', symbol: 'm', intervals: [0, 3, 7] },
  { id: 'diminished', label: 'Diminished', symbol: 'dim', intervals: [0, 3, 6] },
  { id: 'augmented', label: 'Augmented', symbol: 'aug', intervals: [0, 4, 8] },
  { id: 'sus2', label: 'Suspended 2', symbol: 'sus2', intervals: [0, 2, 7] },
  { id: 'sus4', label: 'Suspended 4', symbol: 'sus4', intervals: [0, 5, 7] },
  { id: 'major7', label: 'Major 7', symbol: 'maj7', intervals: [0, 4, 7, 11] },
  { id: 'minor7', label: 'Minor 7', symbol: 'm7', intervals: [0, 3, 7, 10] },
  { id: 'dominant7', label: 'Dominant 7', symbol: '7', intervals: [0, 4, 7, 10] },
  { id: 'halfDiminished7', label: 'Half-diminished 7', symbol: 'm7b5', intervals: [0, 3, 6, 10] },
  { id: 'diminished7', label: 'Diminished 7', symbol: 'dim7', intervals: [0, 3, 6, 9] },
  { id: 'minorMajor7', label: 'Minor-major 7', symbol: 'mMaj7', intervals: [0, 3, 7, 11] },
  { id: 'augmented7', label: 'Augmented 7', symbol: '7#5', intervals: [0, 4, 8, 10] },
  { id: 'major6', label: 'Major 6', symbol: '6', intervals: [0, 4, 7, 9] },
  { id: 'minor6', label: 'Minor 6', symbol: 'm6', intervals: [0, 3, 7, 9] },
  { id: 'dominant7sus4', label: 'Dominant 7 sus4', symbol: '7sus4', intervals: [0, 5, 7, 10] },
  { id: 'add9', label: 'Add 9', symbol: 'add9', intervals: [0, 2, 4, 7] },
  { id: 'minorAdd9', label: 'Minor add 9', symbol: 'm(add9)', intervals: [0, 2, 3, 7] },
  { id: 'major9', label: 'Major 9', symbol: 'maj9', intervals: [0, 2, 4, 7, 11] },
  { id: 'minor9', label: 'Minor 9', symbol: 'm9', intervals: [0, 2, 3, 7, 10] },
  { id: 'dominant9', label: 'Dominant 9', symbol: '9', intervals: [0, 2, 4, 7, 10] },
];

const pitchClass = (midi: number) => ((Math.round(midi) % 12) + 12) % 12;

function intervalSet(root: number, quality: ChordQuality): Set<number> {
  return new Set(quality.intervals.map(interval => (root + interval) % 12));
}

function equalSets(a: Set<number>, b: Set<number>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

function isSubset(subset: Set<number>, superset: Set<number>): boolean {
  for (const value of subset) if (!superset.has(value)) return false;
  return true;
}

interface Candidate {
  root: number;
  quality: ChordQuality;
  priority: number;
  score: number;
  size: number;
}

function buildMatch(root: number, quality: ChordQuality, notes: number[], bass: number): ChordMatch {
  const rootName = PITCH_CLASS_NAMES[root];
  const bassPc = pitchClass(bass);
  const inversion = bassPc !== root;
  const baseSymbol = `${rootName}${quality.symbol}`;
  return {
    root,
    rootName,
    qualityId: quality.id,
    quality: quality.label,
    symbol: inversion ? `${baseSymbol}/${PITCH_CLASS_NAMES[bassPc]}` : baseSymbol,
    name: inversion ? `${rootName} ${quality.label.toLowerCase()} / ${PITCH_CLASS_NAMES[bassPc]} bass` : `${rootName} ${quality.label.toLowerCase()}`,
    bass,
    bassName: PITCH_CLASS_NAMES[bassPc],
    inversion,
    slash: inversion,
    pitchClasses: [...new Set(notes.map(pitchClass))].sort((a, b) => a - b),
    notes,
  };
}

// Finds the best chord for the sounding MIDI pitches. Exact pitch-class matches
// beat subset matches; among ties the bass note wins (C-E-G-A is C6 over C but
// Am7 over A), then the first declared quality.
export function detectChord(midiNotes: number[]): ChordMatch | null {
  const valid = midiNotes
    .filter(value => Number.isFinite(value))
    .map(value => Math.round(value))
    .filter(value => value >= 0 && value <= 127);
  if (valid.length === 0) return null;
  const sortedNotes = [...new Set(valid)].sort((a, b) => a - b);
  const pcs = new Set(sortedNotes.map(pitchClass));
  if (pcs.size < 2) return null;
  const bass = sortedNotes[0];
  const bassPc = pitchClass(bass);

  const candidates: Candidate[] = [];
  for (let root = 0; root < 12; root += 1) {
    if (!pcs.has(root)) continue;
    CHORD_QUALITIES.forEach((quality, priority) => {
      const template = intervalSet(root, quality);
      if (template.size < 3) return;
      if (equalSets(template, pcs)) {
        candidates.push({
          root,
          quality,
          priority,
          score: 1000 + (root === bassPc ? 200 : 0) - priority,
          size: template.size,
        });
      } else if (pcs.size > template.size && isSubset(template, pcs)) {
        const extraNotes = pcs.size - template.size;
        candidates.push({
          root,
          quality,
          priority,
          score: 500 + template.size * 40 - extraNotes * 30 + (root === bassPc ? 120 : 0) - priority * 2,
          size: template.size,
        });
      }
    });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score || a.priority - b.priority);
  const best = candidates[0];
  return buildMatch(best.root, best.quality, sortedNotes, bass);
}

export function collectTrackNoteSpans(
  clips: Clip[],
  trackId: string,
  arrangementId?: string | null,
  swing?: SwingSettings,
): NoteSpan[] {
  const spans: NoteSpan[] = [];
  for (const clip of clips) {
    if (clip.type !== 'midi' || clip.trackId !== trackId) continue;
    if (arrangementId != null && clip.arrangementId !== arrangementId) continue;
    const expanded = expandClipNotes(clip);
    const notes = swing ? applySwingToNotes(expanded, swing) : expanded;
    for (const note of notes) {
      const midi = noteNameToMidi(note.note);
      if (midi == null) continue;
      const start = clip.start + note.start;
      const end = Math.min(start + note.duration, clip.start + clip.duration);
      if (end <= start) continue;
      spans.push({ midi, start, end });
    }
  }
  return spans;
}

export function activeMidiFromSpans(spans: NoteSpan[], beat: number): number[] {
  const active: number[] = [];
  for (const span of spans) {
    if (beat + 1e-6 >= span.start && beat < span.end - 1e-6) active.push(span.midi);
  }
  return [...new Set(active)].sort((a, b) => a - b);
}

export function activeMidiNotesAtBeat(
  clips: Clip[],
  trackId: string,
  beat: number,
  arrangementId?: string | null,
): number[] {
  return activeMidiFromSpans(collectTrackNoteSpans(clips, trackId, arrangementId), beat);
}
