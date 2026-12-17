import type { Clip, Note } from '../store/dawStore';

export interface SplitResult {
  left: Clip;
  right: Clip;
}

const MIN_DURATION = 0.015625;

export function clipLoopLength(clip: Clip): number {
  return clip.loopLength && clip.loopLength > 0 ? clip.loopLength : (clip.originalDuration && clip.originalDuration > 0 ? clip.originalDuration : clip.duration);
}

export function splitClipAt(clip: Clip, splitBeat: number, newId: () => string): SplitResult | null {
  const relative = splitBeat - clip.start;
  if (relative <= MIN_DURATION || relative >= clip.duration - MIN_DURATION) return null;
  const left: Clip = { ...clip, duration: relative, fadeOut: Math.min(clip.fadeOut ?? 0, relative) };
  const right: Clip = {
    ...clip,
    id: newId(),
    start: splitBeat,
    duration: clip.duration - relative,
    fadeIn: Math.min(clip.fadeIn ?? 0, clip.duration - relative),
    offset: clip.type === 'audio' ? (clip.offset ?? 0) + relative : clip.offset,
  };
  if (clip.type === 'midi') {
    const leftNotes: Note[] = [];
    const rightNotes: Note[] = [];
    for (const note of clip.notes ?? []) {
      const noteEnd = note.start + note.duration;
      if (note.start < relative) {
        leftNotes.push({
          ...note,
          duration: Math.max(MIN_DURATION, Math.min(note.duration, relative - note.start)),
        });
      }
      if (noteEnd > relative) {
        const startInRight = Math.max(0, note.start - relative);
        const durationInRight = Math.min(noteEnd, clip.duration) - Math.max(note.start, relative);
        if (durationInRight > 0) {
          rightNotes.push({
            ...note,
            id: newId(),
            start: startInRight,
            duration: Math.max(MIN_DURATION, durationInRight),
          });
        }
      }
    }
    left.notes = leftNotes;
    right.notes = rightNotes;
  }
  return { left, right };
}

export function cropClipToRange(clip: Clip, rangeStart: number, rangeEnd: number): Clip | null {
  const start = Math.max(clip.start, rangeStart);
  const end = Math.min(clip.start + clip.duration, rangeEnd);
  if (end - start <= MIN_DURATION) return null;
  const deltaStart = start - clip.start;
  const duration = end - start;
  const cropped: Clip = {
    ...clip,
    start,
    duration,
    fadeIn: Math.min(clip.fadeIn ?? 0, duration),
    fadeOut: Math.min(clip.fadeOut ?? 0, duration),
    offset: clip.type === 'audio' ? Math.max(0, (clip.offset ?? 0) + deltaStart) : clip.offset,
  };
  if (clip.type === 'midi') {
    const notes: Note[] = [];
    for (const note of clip.notes ?? []) {
      const noteStart = note.start;
      const noteEnd = note.start + note.duration;
      if (noteEnd <= deltaStart || noteStart >= deltaStart + duration) continue;
      const clippedStart = Math.max(0, noteStart - deltaStart);
      const clippedEnd = Math.min(duration, noteEnd - deltaStart);
      if (clippedEnd - clippedStart <= 0) continue;
      notes.push({ ...note, start: clippedStart, duration: Math.max(MIN_DURATION, clippedEnd - clippedStart) });
    }
    cropped.notes = notes;
  }
  return cropped;
}

export function glueClipList(clips: Clip[], newId: () => string): Clip | null {
  if (clips.length < 2) return null;
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  const first = sorted[0];
  if (sorted.some(clip => clip.trackId !== first.trackId || clip.type !== first.type || clip.arrangementId !== first.arrangementId)) return null;
  const start = first.start;
  const end = Math.max(...sorted.map(clip => clip.start + clip.duration));
  const duration = end - start;
  const result: Clip = {
    ...first,
    id: newId(),
    start,
    duration,
    fadeIn: first.fadeIn,
    fadeOut: sorted[sorted.length - 1].fadeOut,
  };
  if (first.type === 'midi') {
    const notes: Note[] = [];
    for (const clip of sorted) {
      const offset = clip.start - start;
      for (const note of clip.notes ?? []) {
        const startInClip = offset + note.start;
        if (startInClip >= duration) continue;
        notes.push({
          ...note,
          id: newId(),
          start: startInClip,
          duration: Math.max(MIN_DURATION, Math.min(note.duration, duration - startInClip)),
        });
      }
    }
    result.notes = notes.sort((a, b) => a.start - b.start);
    result.originalDuration = duration;
    result.loop = false;
    result.loopLength = undefined;
  } else {
    let expectedOffset = first.offset ?? 0;
    for (const clip of sorted) {
      if (clip.bufferUrl !== first.bufferUrl) return null;
      const clipOffset = clip.offset ?? 0;
      if (Math.abs(clipOffset - expectedOffset) > 0.01) return null;
      expectedOffset = clipOffset + clip.duration;
    }
    result.offset = first.offset ?? 0;
    result.originalDuration = duration;
    result.loop = false;
    result.loopLength = undefined;
  }
  return result;
}

export interface PlayableNote {
  note: string;
  start: number;
  duration: number;
  velocity: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// Expands clip-level loop/reverse and applies clip fade envelopes to note
// velocities so MIDI clips respond to the same editing fields as audio clips.
export function expandClipNotes(clip: Clip): PlayableNote[] {
  const notes = clip.notes ?? [];
  if (notes.length === 0) return [];
  const loopLength = clipLoopLength(clip);
  const source = clip.loop && loopLength > 0
    ? (() => {
        const repeated: Note[] = [];
        for (let offset = 0; offset < clip.duration - 1e-6; offset += loopLength) {
          for (const note of notes) {
            const start = offset + note.start;
            if (start >= clip.duration) continue;
            repeated.push({ ...note, start, duration: Math.min(note.duration, clip.duration - start) });
          }
        }
        return repeated;
      })()
    : notes;
  const oriented = clip.reverse
    ? source.map(note => ({
        ...note,
        start: Math.max(0, clip.duration - (note.start + note.duration)),
        duration: Math.min(note.duration, clip.duration),
      }))
    : source;
  const fadeIn = Math.max(0, clip.fadeIn ?? 0);
  const fadeOut = Math.max(0, clip.fadeOut ?? 0);
  const velocityScale = Math.pow(10, (clip.gain ?? 0) / 20);
  return oriented
    .filter(note => note.start < clip.duration && note.duration > 0)
    .map(note => {
      let velocity = note.velocity * velocityScale;
      if (fadeIn > 0 && note.start < fadeIn) velocity *= clamp(note.start / fadeIn, 0, 1);
      const noteEnd = note.start + note.duration;
      if (fadeOut > 0 && noteEnd > clip.duration - fadeOut) {
        velocity *= clamp((clip.duration - noteEnd) / fadeOut, 0, 1);
      }
      return {
        note: note.note,
        start: note.start,
        duration: Math.min(note.duration, clip.duration - note.start),
        velocity: clamp(velocity, 0, 1),
      };
    });
}

export function quantizeClipStart(start: number, grid: number): number {
  if (grid <= 0) return start;
  return Math.max(0, Math.round(start / grid) * grid);
}
