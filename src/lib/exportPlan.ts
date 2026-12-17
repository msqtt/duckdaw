import { beatsToSecondsBetweenMapped, normalizeTempoEvents, secondsToBeatsMapped, type TempoEvent } from './timing';

export interface ExportPlanInput {
  clips: Array<{ start: number; duration: number }>;
  bpm: number;
  region: 'full' | 'selection';
  loopStart: number;
  loopEnd: number;
  sampleRate: number;
  tailSeconds?: number;
  preRollSeconds?: number;
  tempoEvents?: TempoEvent[];
}

export interface ExportPlan {
  startBeat: number;
  endBeat: number;
  durationSeconds: number;
  sampleRate: number;
}

export function createExportPlan(input: ExportPlanInput): ExportPlan {
  if (![44100, 48000, 96000].includes(input.sampleRate)) {
    throw new Error('Unsupported export sample rate');
  }

  const tailSeconds = Math.max(0, input.tailSeconds ?? 0);
  const preRollSeconds = Math.max(0, input.preRollSeconds ?? 0);
  let startBeat = 0;
  let endBeat: number;
  if (input.region === 'selection') {
    if (!(input.loopEnd > input.loopStart)) throw new Error('Invalid loop export region');
    startBeat = input.loopStart;
    endBeat = input.loopEnd;
  } else {
    if (input.clips.length === 0) throw new Error('Cannot export an empty project');
    endBeat = Math.max(...input.clips.map(clip => clip.start + clip.duration));
  }
  const tempoEvents = normalizeTempoEvents(input.tempoEvents, input.bpm);
  if (preRollSeconds > 0) {
    startBeat = Math.max(0, startBeat - secondsToBeatsMapped(tempoEvents, preRollSeconds));
  }

  return {
    startBeat,
    endBeat,
    durationSeconds: beatsToSecondsBetweenMapped(tempoEvents, startBeat, endBeat) + tailSeconds,
    sampleRate: input.sampleRate,
  };
}
