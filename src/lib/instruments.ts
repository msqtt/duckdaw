import * as Tone from 'tone';
import type { EnvConfig, Track } from '../store/dawStore';

// Shared instrument factory for the live engine and the offline export renderer.
// Everything is built from Tone primitives inside the caller's context, so the
// same code runs under Tone.Offline without touching the live graph.
export interface Instrument {
  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity?: number): void;
  connect(destination: Tone.InputNode): this;
  toDestination(): this;
  readonly volume: Tone.Param<'decibels'>;
  dispose(): void;
  setEnvelope?(env: EnvConfig): void;
}

type InstrumentTrack = Pick<Track, 'instrument' | 'env' | 'instrumentParams'>;

class PolyInstrument implements Instrument {
  private nodes: Tone.ToneAudioNode[];
  private out: Tone.Volume;

  constructor(
    private poly: Tone.PolySynth,
    output: Tone.ToneAudioNode = poly,
    disposables: Tone.ToneAudioNode[] = [],
    level = 1,
  ) {
    this.out = new Tone.Volume(level === 1 ? 0 : 20 * Math.log10(level));
    output.connect(this.out);
    this.nodes = [...new Set([poly, output, ...disposables, this.out])];
  }

  get volume() {
    return this.out.volume;
  }

  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity?: number) {
    this.poly.triggerAttackRelease(note, duration, time, velocity);
  }

  connect(destination: Tone.InputNode) {
    this.out.connect(destination);
    return this;
  }

  toDestination() {
    this.out.toDestination();
    return this;
  }

  setEnvelope(env: EnvConfig) {
    this.poly.set({ envelope: env });
  }

  dispose() {
    for (const node of this.nodes) node.dispose();
  }
}

interface DrumVoice {
  trigger(duration: number | string, time: number | undefined, velocity: number): void;
  nodes: Tone.ToneAudioNode[];
}

// NoiseSynth/MembraneSynth are monophonic Sources: restarting one at the exact
// same scheduled time throws and aborts the whole transport tick (silencing
// every other instrument). Micro-offset duplicate hits within a cluster, but
// reset the baseline on loop wrap / seek-back so repeated bars stay in time.
function makeTrigger(fn: (duration: number | string, time: number | undefined, velocity: number) => void) {
  let last = -Infinity;
  return (duration: number | string, time: number | undefined, velocity: number) => {
    let t = time;
    if (t !== undefined) {
      if (t <= last && t > last - 0.05) t = last + 0.0005;
      last = t;
    }
    fn(duration, t, velocity);
  };
}

// GM-ish drum map: the note selects the voice; each voice sounds at its own
// canonical pitch (or no pitch for noise-based voices).
class DrumKit implements Instrument {
  private voices = new Map<string, DrumVoice>();
  private fallback: DrumVoice;
  private output = new Tone.Volume(20 * Math.log10(0.9));

  constructor() {
    const membrane = (note: string, opts: ConstructorParameters<typeof Tone.MembraneSynth>[0], level: number): DrumVoice => {
      const synth = new Tone.MembraneSynth(opts);
      const gain = new Tone.Volume(20 * Math.log10(level));
      synth.chain(gain, this.output);
      return {
        nodes: [synth, gain],
        trigger: makeTrigger((duration, time, velocity) => synth.triggerAttackRelease(note, duration, time, velocity)),
      };
    };
    const noise = (opts: ConstructorParameters<typeof Tone.NoiseSynth>[0], filterType: BiquadFilterType, frequency: number, Q: number, level: number): DrumVoice => {
      const synth = new Tone.NoiseSynth(opts);
      const filter = new Tone.Filter(frequency, filterType, -12);
      filter.Q.value = Q;
      const gain = new Tone.Volume(20 * Math.log10(level));
      synth.chain(filter, gain, this.output);
      return {
        nodes: [synth, filter, gain],
        trigger: makeTrigger((duration, time, velocity) => synth.triggerAttackRelease(duration, time, velocity)),
      };
    };

    const kick = membrane('C1', {
      pitchDecay: 0.03,
      octaves: 5,
      envelope: { attack: 0.001, decay: 0.32, sustain: 0, release: 0.08 },
    }, 1.1);
    const snareNoise = noise({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.14, sustain: 0, release: 0.05 } }, 'bandpass', 1800, 0.9, 0.7);
    const snareBody = membrane('G2', { pitchDecay: 0.01, octaves: 1.2, envelope: { attack: 0.001, decay: 0.09, sustain: 0, release: 0.03 } }, 0.5);
    const snare: DrumVoice = {
      nodes: [...snareNoise.nodes, ...snareBody.nodes],
      trigger: (duration, time, velocity) => {
        snareNoise.trigger(duration, time, velocity);
        snareBody.trigger(duration, time, velocity);
      },
    };
    const clap = noise({ noise: { type: 'pink' }, envelope: { attack: 0.002, decay: 0.22, sustain: 0, release: 0.08 } }, 'bandpass', 1300, 1.6, 0.8);
    const hatClosed = noise({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.02 } }, 'highpass', 7500, 0.7, 0.45);
    const hatOpen = noise({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.32, sustain: 0, release: 0.1 } }, 'highpass', 6800, 0.7, 0.4);
    const rim = membrane('C3', { pitchDecay: 0.004, octaves: 0.6, envelope: { attack: 0.001, decay: 0.035, sustain: 0, release: 0.02 } }, 0.6);
    const tomLow = membrane('F2', { pitchDecay: 0.02, octaves: 1.6, envelope: { attack: 0.001, decay: 0.22, sustain: 0, release: 0.06 } }, 0.8);
    const tomMid = membrane('A2', { pitchDecay: 0.02, octaves: 1.6, envelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.06 } }, 0.8);
    const tomHigh = membrane('C3', { pitchDecay: 0.02, octaves: 1.6, envelope: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.06 } }, 0.8);
    const crash = noise({ noise: { type: 'white' }, envelope: { attack: 0.002, decay: 1.1, sustain: 0, release: 0.4 } }, 'highpass', 5200, 0.6, 0.35);
    const ride = noise({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.45, sustain: 0, release: 0.15 } }, 'bandpass', 6200, 1.2, 0.35);

    this.voices.set('B1', kick);
    this.voices.set('C2', kick);
    this.voices.set('C#2', rim);
    this.voices.set('D2', snare);
    this.voices.set('D#2', clap);
    this.voices.set('E2', snare);
    this.voices.set('F2', tomLow);
    this.voices.set('F#2', hatClosed);
    this.voices.set('G2', tomLow);
    this.voices.set('G#2', hatClosed);
    this.voices.set('A2', tomMid);
    this.voices.set('A#2', hatOpen);
    this.voices.set('B2', tomMid);
    this.voices.set('C3', tomHigh);
    this.voices.set('C#3', crash);
    this.voices.set('D3', tomHigh);
    this.voices.set('D#3', ride);
    this.fallback = hatClosed;
  }

  triggerAttackRelease(note: string, duration: number | string, time?: number, velocity = 0.8) {
    (this.voices.get(note) ?? this.fallback).trigger(duration, time, velocity);
  }

  get volume() {
    return this.output.volume;
  }

  connect(destination: Tone.InputNode) {
    this.output.connect(destination);
    return this;
  }

  toDestination() {
    this.output.toDestination();
    return this;
  }

  dispose() {
    for (const voice of this.voices.values()) voice.nodes.forEach(node => node.dispose());
    this.voices.clear();
    this.output.dispose();
  }
}

export function createInstrument(track: InstrumentTrack): Instrument {
  const params = track.instrumentParams ?? {};
  switch (track.instrument) {
    case 'piano':
      return new PolyInstrument(new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle' },
        envelope: track.env || { attack: 0.02, decay: 1, sustain: 0.4, release: 1 },
      }));
    case 'bass':
      return new PolyInstrument(new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'sawtooth' },
        envelope: track.env || { attack: 0.05, decay: 0.3, sustain: 0.2, release: 1 },
      }));
    case 'drum':
      return new DrumKit();
    case 'supersaw': {
      const poly = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: 'fatsawtooth', count: 7, spread: 28 },
        filter: { type: 'lowpass', rolloff: -24, Q: 1 },
        filterEnvelope: { attack: 0.02, decay: 0.35, sustain: 0.35, release: 0.4, baseFrequency: 250, octaves: 4.5 },
        envelope: track.env || { attack: 0.01, decay: 0.25, sustain: 0.7, release: 0.35 },
      });
      return new PolyInstrument(poly, poly, [], 0.5);
    }
    case 'growl': {
      const poly = new Tone.PolySynth(Tone.FMSynth, {
        harmonicity: 0.5,
        modulationIndex: 10,
        oscillator: { type: 'sawtooth' },
        envelope: track.env || { attack: 0.01, decay: 0.2, sustain: 0.8, release: 0.15 },
        modulation: { type: 'square' },
        modulationEnvelope: { attack: 0.01, decay: 0.15, sustain: 0.6, release: 0.1 },
      });
      const drive = new Tone.Distortion(typeof params.drive === 'number' ? params.drive : 0.35);
      const filter = new Tone.Filter(typeof params.cutoff === 'number' ? params.cutoff : 700, 'lowpass', -24);
      filter.Q.value = 6;
      const lfo = new Tone.LFO({
        frequency: typeof params.lfoRate === 'string' ? params.lfoRate : '8n',
        min: 120,
        max: typeof params.cutoff === 'number' ? params.cutoff : 1400,
      }).start();
      lfo.connect(filter.frequency);
      poly.chain(drive, filter);
      return new PolyInstrument(poly, filter, [drive, lfo], 0.6);
    }
    case 'pluck': {
      const poly = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: 'sawtooth' },
        filter: { type: 'lowpass', rolloff: -24, Q: 2 },
        filterEnvelope: { attack: 0.001, decay: 0.18, sustain: 0, release: 0.1, baseFrequency: 400, octaves: 4 },
        envelope: track.env || { attack: 0.002, decay: 0.25, sustain: 0.1, release: 0.2 },
      });
      return new PolyInstrument(poly, poly, [], 0.7);
    }
    case 'pad': {
      const poly = new Tone.PolySynth(Tone.MonoSynth, {
        oscillator: { type: 'fatsawtooth', count: 3, spread: 12 },
        filter: { type: 'lowpass', rolloff: -12, Q: 0.5 },
        filterEnvelope: { attack: 0.6, decay: 0.5, sustain: 0.6, release: 1.5, baseFrequency: 300, octaves: 2.5 },
        envelope: track.env || { attack: 0.5, decay: 0.5, sustain: 0.7, release: 1.8 },
      });
      return new PolyInstrument(poly, poly, [], 0.5);
    }
    case 'synth':
    default:
      return new PolyInstrument(new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'square' },
        envelope: track.env || { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.5 },
      }));
  }
}