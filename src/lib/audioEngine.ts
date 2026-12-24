import * as Tone from 'tone';
import { clipLoopLength, expandClipNotes } from './clipEdits';
import { AutomationLane, Bus, Clip, EffectInstanceData, EffectTarget, Track } from '../store/dawStore';
import { beatsToTransportPosition, type TimeSignature } from './time';
import {
  applySwingToNotes, beatsToSecondsBetweenMapped, bpmAtBeat, DEFAULT_SWING, normalizeSwing,
  normalizeTempoEvents, normalizeTimeSignatureEvents,
  type SwingSettings, type TempoEvent, type TimeSignatureEvent,
} from './timing';
import { MicRecorder } from './recorder';
import { createInstrument, type Instrument } from './instruments';
import type { ParamValue } from './plugins/types';
import { MixerGraph } from './mixGraph';
import { automationValuesAtBeat, beatAtTransportTime, type AutomationContext } from './automation';

class AudioEngine {
  synths: Map<string, Instrument>;
  audioPlayers: Map<string, Tone.Player>;
  partMap: Map<string, Tone.Part>;
  clipSignatures: Map<string, string>;
  clipRefs: Map<string, Clip>;
  clipTransportKey: string;
  instrumentMap: Map<string, string>;
  instrumentParamsMap: Map<string, Record<string, ParamValue>>;
  instrumentEnvMap: Map<string, string>;
  mixer: MixerGraph;
  metronome: Tone.MembraneSynth | null = null;
  cuteSynth: Tone.Synth | null = null;
  metronomeLoop: Tone.Loop | null = null;
  micRecorder: MicRecorder;
  timeSignature: TimeSignature;
  automationLanes: AutomationLane[] = [];
  automationContext: AutomationContext | null = null;
  automationEventId: number | null = null;
  lastAutomationBeat: number | null = null;
  tempoEvents: TempoEvent[] = [{ beat: 0, bpm: 120 }];
  timeSignatureEvents: TimeSignatureEvent[] = [{ beat: 0, numerator: 4, denominator: 4 }];
  swing: SwingSettings = { ...DEFAULT_SWING };
  timingEventId: number | null = null;

  constructor() {
    this.synths = new Map();
    this.audioPlayers = new Map();
    this.partMap = new Map();
    this.clipSignatures = new Map();
    this.clipRefs = new Map();
    this.clipTransportKey = '';
    this.instrumentMap = new Map();
    this.instrumentParamsMap = new Map();
    this.instrumentEnvMap = new Map();
    this.micRecorder = new MicRecorder();
    this.timeSignature = [4, 4];

    this.mixer = new MixerGraph(Tone.Destination, {
      sampleRate: Tone.getContext().sampleRate,
      bpm: Tone.Transport.bpm.value,
      isOffline: false,
    });
  }

  getMeter(trackId: string): Tone.Meter | undefined {
      return this.mixer.getMeter(trackId);
  }

  getTrackAnalyser(trackId: string, kind: 'fft' | 'waveform'): Tone.Analyser | undefined {
      return this.mixer.getTrackAnalyser(trackId, kind);
  }

  getAnalyser(target: EffectTarget, kind: 'fft' | 'waveform'): Tone.Analyser | undefined {
      if (target.kind === 'track') return this.mixer.getTrackAnalyser(target.id, kind);
      if (target.kind === 'bus') return this.mixer.getBusAnalyser(target.id, kind);
      return this.mixer.getMasterAnalyser(kind);
  }

  get masterMeter(): Tone.Meter | null {
      return this.mixer.masterMeter;
  }

  async initialize() {
    await Tone.start();
    
    if (!this.metronome) {
        this.metronome = new Tone.MembraneSynth({ pitchDecay: 0.008, envelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.2 } });
        this.connectMetronomeNode(this.metronome);
        this.metronomeLoop = new Tone.Loop((time) => {
            const pos = Tone.Transport.position.toString().split(':');
            if (pos[1] === '0') {
               this.metronome?.triggerAttackRelease("C4", "8n", time, 1);
            } else {
               this.metronome?.triggerAttackRelease("C3", "8n", time, 0.5);
            }
        }, "4n");
    }
  }

  private connectMetronomeNode(node: Tone.MembraneSynth | Tone.Synth) {
    const input = this.mixer.getMetronomeInput();
    if (input) node.connect(input);
    else node.toDestination();
  }

  setBpm(bpm: number) {
    this.tempoEvents = [{ beat: 0, bpm }, ...this.tempoEvents.slice(1)];
    Tone.Transport.bpm.value = bpm;
  }

  setTimeSignature(timeSignature: TimeSignature) {
    this.timeSignature = timeSignature;
    this.timeSignatureEvents = [{ beat: 0, numerator: timeSignature[0], denominator: timeSignature[1] }, ...this.timeSignatureEvents.slice(1)];
    Tone.Transport.timeSignature = timeSignature;
  }

  private applyTimingAtBeat(beat: number) {
    const bpm = bpmAtBeat(this.tempoEvents, beat);
    if (Math.abs(Tone.Transport.bpm.value - bpm) > 0.001) {
      Tone.Transport.bpm.value = bpm;
    }
  }

  setTiming(tempoEvents: TempoEvent[], timeSignatureEvents: TimeSignatureEvent[], swing: SwingSettings) {
    this.tempoEvents = normalizeTempoEvents(tempoEvents);
    this.timeSignatureEvents = normalizeTimeSignatureEvents(timeSignatureEvents);
    this.swing = normalizeSwing(swing);
    this.timeSignature = [this.timeSignatureEvents[0].numerator, this.timeSignatureEvents[0].denominator];
    Tone.Transport.timeSignature = this.timeSignature;
    if (this.timingEventId === null && typeof Tone.Transport.scheduleRepeat === 'function') {
      this.timingEventId = Tone.Transport.scheduleRepeat(() => {
        if (this.tempoEvents.length <= 1) return;
        const beat = Tone.Transport.ticks / (Tone.Transport.PPQ || 192);
        this.applyTimingAtBeat(beat);
      }, '32n');
    }
    const currentBeat = Tone.Transport.ticks / (Tone.Transport.PPQ || 192);
    this.applyTimingAtBeat(currentBeat);
  }

  setMetronome(enabled: boolean, sound: string = 'click', volume: number = 0.8, subdivisions: number = 1) {
    if (!this.metronome) {
        this.metronome = new Tone.MembraneSynth({ pitchDecay: 0.008, envelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.2 } });
        this.connectMetronomeNode(this.metronome);
    }
    if (!this.cuteSynth) {
        this.cuteSynth = new Tone.Synth({
            oscillator: { type: "sine" },
            envelope: { attack: 0.005, decay: 0.1, sustain: 0, release: 0.1 }
        }).toDestination();
    }

    this.metronome.volume.value = volume === 0 ? -Infinity : 20 * Math.log10(volume);
    if (this.cuteSynth) this.cuteSynth.volume.value = volume === 0 ? -Infinity : 20 * Math.log10(volume) + 5; // boost slightly

     let subString = "4n";
     if (subdivisions === 2) subString = "8n";
     if (subdivisions === 4) subString = "16n";

     if (this.metronomeLoop) {
         this.metronomeLoop.dispose();
     }

     this.metronomeLoop = new Tone.Loop((time) => {
         const pos = Tone.Transport.position.toString().split(':');
         const beats = parseInt(pos[1]);
         const sixteenths = parseFloat(pos[2]);

         let highClick = false;
         if (beats === 0 && sixteenths < 0.1) highClick = true;

         let pitchHigh = "C4";
         let pitchLow = "C3";
         
         let isCute = false;
         
         if (sound === 'woodblock') {
             pitchHigh = "G5";
             pitchLow = "C5";
         } else if (sound === 'electronic') {
             pitchHigh = "C6";
             pitchLow = "C5";
         } else if (sound === 'cute') {
             pitchHigh = "E6"; // higher cute pop
             pitchLow = "A5";  // lower cute pop
             isCute = true;
         }

         if (highClick) {
            if (isCute) {
                this.cuteSynth?.triggerAttackRelease(pitchHigh, "32n", time, 1);
            } else {
                this.metronome?.triggerAttackRelease(pitchHigh, "32n", time, 1);
            }
         } else {
            if (isCute) {
                this.cuteSynth?.triggerAttackRelease(pitchLow, "32n", time, 0.5);
            } else {
                this.metronome?.triggerAttackRelease(pitchLow, "32n", time, 0.5);
            }
         }
     }, subString);

     if (enabled) {
         this.metronomeLoop.start(0);
     } else {
         this.metronomeLoop.stop();
     }
  }

  setLoop(enabled: boolean, startBeat: number, endBeat: number) {
     Tone.Transport.loop = enabled;
     Tone.Transport.loopStart = beatsToTransportPosition(startBeat, this.timeSignature);
     Tone.Transport.loopEnd = beatsToTransportPosition(endBeat, this.timeSignature);
  }

  play() {
    if (Tone.context.state !== 'running') {
      Tone.context.resume();
    }
    const currentBeat = Tone.Transport.ticks / (Tone.Transport.PPQ || 192);
    this.applyTimingAtBeat(currentBeat);
    Tone.Transport.start();
  }

  stop() {
    if (Tone.Transport.state !== 'stopped') {
      Tone.Transport.stop();
    }
    if (Tone.Transport.ticks !== 0) {
      Tone.Transport.position = 0;
    }
    this.lastAutomationBeat = null;
    this.mixer.clearAutomationCache();
  }

  pause() {
    Tone.Transport.pause();
    this.lastAutomationBeat = null;
  }

  syncAutomation(lanes: AutomationLane[], context: AutomationContext) {
    this.automationLanes = lanes;
    this.automationContext = context;
    if (this.automationEventId !== null) return;
    this.automationEventId = Tone.Transport.scheduleRepeat((time) => this.tickAutomation(time), '16n');
  }

  private tickAutomation(time: number) {
    const lanes = this.automationLanes;
    const ctx = this.automationContext;
    if (!ctx || !lanes.some(lane => lane.armed && lane.points.length > 0)) return;
    const stepBeats = 0.25;
    const secondsPerBeat = 60 / (Tone.Transport.bpm.value || 120);
    const stepSeconds = stepBeats * secondsPerBeat;
    const beat = beatAtTransportTime(Tone.Transport as unknown as { getTicksAtTime?: (t: number) => number; PPQ?: number; ticks?: number }, time);
    const previousBeat = this.lastAutomationBeat;
    const discontinuous = previousBeat === null || Math.abs(beat - previousBeat - stepBeats) > 0.01;
    const apply = (tickBeat: number, atTime: number, ramp: number) => {
      for (const value of automationValuesAtBeat(lanes, ctx, tickBeat)) {
        const target = value.descriptor.target;
        if (target.scope === 'instrument' && target.trackId) {
          this.synths.get(target.trackId)?.setParam?.(target.param, value.actual);
        } else {
          this.mixer.applyAutomationTarget(target, value.actual, atTime, ramp);
        }
      }
    };
    if (discontinuous) {
      apply(beat, time, 0.005);
      apply(beat + stepBeats, time + 0.005, stepSeconds);
    } else {
      apply(beat + stepBeats, time, stepSeconds);
    }
    this.lastAutomationBeat = beat;
  }

  setMasterVolume(volume: number) {
      this.mixer.setMasterVolume(volume);
  }

  syncMixer(tracks: Track[], buses: Bus[], masterInserts: EffectInstanceData[]) {
    this.mixer.sync({ tracks, buses, masterInserts });

    const activeTrackIds = new Set(tracks.map(track => track.id));
    for (const trackId of [...this.synths.keys()]) {
      if (activeTrackIds.has(trackId)) continue;
      this.synths.get(trackId)?.dispose();
      this.synths.delete(trackId);
      this.instrumentMap.delete(trackId);
      this.instrumentParamsMap.delete(trackId);
      this.instrumentEnvMap.delete(trackId);
    }

    tracks.forEach(track => {
      if (track.type !== 'midi') return;
      try {
        const instrumentId = track.instrument ?? 'synth';
        const nextParams = track.instrumentParams ?? {};
        const nextEnvSig = JSON.stringify(track.env ?? null);
        const existing = this.synths.get(track.id);

        if (existing && this.instrumentMap.get(track.id) === instrumentId) {
          // Apply continuous parameter edits in place; only structural changes
          // (oscillator type, FX topology, unsupported params) rebuild the voice.
          const previousParams = this.instrumentParamsMap.get(track.id) ?? {};
          const changedKeys = [...new Set([...Object.keys(previousParams), ...Object.keys(nextParams)])]
            .filter(key => previousParams[key] !== nextParams[key]);
          const canLiveUpdate = changedKeys.length === 0 || changedKeys.every(key => existing.supportsLiveParam?.(key));
          if (canLiveUpdate) {
            let applied = true;
            for (const key of changedKeys) {
              try {
                existing.setParam?.(key, nextParams[key]);
              } catch (error) {
                console.warn(`Live parameter "${key}" failed for ${instrumentId}; rebuilding voice`, error);
                applied = false;
                break;
              }
            }
            if (applied && track.env && this.instrumentEnvMap.get(track.id) !== nextEnvSig) {
              try {
                existing.setEnvelope?.(track.env);
                this.instrumentEnvMap.set(track.id, nextEnvSig);
              } catch (error) {
                console.warn(`Envelope update failed for ${instrumentId}; rebuilding voice`, error);
                applied = false;
              }
            }
            if (applied) {
              this.instrumentParamsMap.set(track.id, { ...nextParams });
              return;
            }
          }
          this.synths.delete(track.id);
          this.instrumentParamsMap.delete(track.id);
          this.instrumentEnvMap.delete(track.id);
          existing.dispose();
        } else if (existing) {
          this.synths.delete(track.id);
          this.instrumentParamsMap.delete(track.id);
          this.instrumentEnvMap.delete(track.id);
          existing.dispose();
        }

        if (!this.synths.has(track.id)) {
          const input = this.mixer.getTrackInput(track.id);
          if (!input) return;
          const synth = createInstrument(track);
          synth.connect(input);
          this.synths.set(track.id, synth);
          this.instrumentMap.set(track.id, instrumentId);
          this.instrumentParamsMap.set(track.id, { ...nextParams });
          if (track.env) {
            synth.setEnvelope?.(track.env);
            this.instrumentEnvMap.set(track.id, nextEnvSig);
          }
        }
      } catch (error) {
        console.warn(`Failed to sync instrument for track ${track.id}`, error);
      }
    });
  }

  createSynth(track: Track): Instrument {
    return createInstrument(track);
  }

  // Audition voice routed through the track's mixer channel so preview honors
  // track inserts, sends, fader, pan and master processing.
  createPreviewSynth(track: Track): Instrument {
    const synth = createInstrument(track);
    const input = this.mixer.getTrackInput(track.id);
    if (input) synth.connect(input);
    else synth.toDestination();
    return synth;
  }

  syncClips(clips: Clip[]) {
    const activeIds = new Set(clips.map(clip => clip.id));
    for (const [id, part] of this.partMap) {
      if (!activeIds.has(id)) {
        part.dispose();
        this.partMap.delete(id);
        this.clipSignatures.delete(id);
        this.clipRefs.delete(id);
      }
    }
    for (const [id, player] of this.audioPlayers) {
      if (!activeIds.has(id)) {
        player.dispose();
        this.audioPlayers.delete(id);
        this.clipSignatures.delete(id);
        this.clipRefs.delete(id);
      }
    }

    const bpm = Tone.Transport.bpm.value;
    const transportKey = `${bpm}:${this.timeSignature[0]}/${this.timeSignature[1]}:${JSON.stringify(this.tempoEvents)}:${JSON.stringify(this.swing)}`;
    const transportChanged = transportKey !== this.clipTransportKey;
    this.clipTransportKey = transportKey;

    clips.forEach(clip => {
      // Fast path: immutable store updates keep untouched clip objects by
      // reference, so skip serialization entirely unless the clip or transport changed.
      if (!transportChanged && this.clipRefs.get(clip.id) === clip && this.clipSignatures.has(clip.id)) return;

      const signature = JSON.stringify([clip.start, clip.duration, clip.trackId, clip.type, clip.bufferUrl, clip.offset, clip.notes, clip.originalDuration, clip.fadeIn, clip.fadeOut, clip.gain, clip.loop, clip.loopLength, clip.reverse, clip.stretchRatio, clip.pitchSemitones, transportKey]);
      if (this.clipSignatures.get(clip.id) === signature) {
        this.clipRefs.set(clip.id, clip);
        return;
      }

      this.partMap.get(clip.id)?.dispose();
      this.partMap.delete(clip.id);
      this.audioPlayers.get(clip.id)?.dispose();
      this.audioPlayers.delete(clip.id);

      const startTime = beatsToTransportPosition(clip.start, this.timeSignature);

      if (clip.type === 'midi' && clip.notes) {
        if (!this.synths.has(clip.trackId)) return;

        const events = applySwingToNotes(expandClipNotes(clip), this.swing).map(note => ({
          time: `0:${note.start}`,
          note: note.note,
          duration: `0:${note.duration}`,
          velocity: note.velocity,
        }));

        const trackId = clip.trackId;
        const part = new Tone.Part((time, value) => {
          // Look up lazily so instrument swaps don't leave parts firing into a disposed synth.
          // Isolate failures: one voice throwing must not abort the transport tick
          // and silence every other instrument scheduled at the same time.
          try {
            this.synths.get(trackId)?.triggerAttackRelease(value.note, value.duration, time, value.velocity);
          } catch { /* skip this event, keep the tick alive */ }
        }, events);

        part.start(startTime);
        this.partMap.set(clip.id, part);
        this.clipSignatures.set(clip.id, signature);
        this.clipRefs.set(clip.id, clip);
      } else if (clip.type === 'audio' && clip.bufferUrl) {
          const input = this.mixer.getTrackInput(clip.trackId);
          if (!input) return;

          try {
             const secondsPerBeat = 60 / bpm;
             const beatSeconds = (offsetBeats: number) => this.tempoEvents.length > 1
                 ? beatsToSecondsBetweenMapped(this.tempoEvents, clip.start, clip.start + offsetBeats)
                 : offsetBeats * secondsPerBeat;
             const loopLength = clipLoopLength(clip);
             const sourceDuration = clip.originalDuration ?? clip.duration;
             const sourceOffset = clip.offset ?? 0;
             const reverse = !!clip.reverse;
             const loop = !!clip.loop;
             const sourceDurationSeconds = beatSeconds(sourceDuration);
             const loopSeconds = beatSeconds(loopLength);
             const loopStartSeconds = reverse
                 ? Math.max(0, sourceDurationSeconds - (beatSeconds(sourceOffset) + loopSeconds))
                 : beatSeconds(sourceOffset);
             const loopEndSeconds = Math.min(sourceDurationSeconds, loopStartSeconds + loopSeconds);
             const playOffsetSeconds = loop
                 ? loopStartSeconds
                 : reverse
                     ? Math.max(0, sourceDurationSeconds - beatSeconds(sourceOffset + clip.duration))
                     : beatSeconds(sourceOffset);
             const rate = (clip.pitchSemitones ? Math.pow(2, clip.pitchSemitones / 12) : 1)
                 / (clip.stretchRatio && clip.stretchRatio > 0 ? clip.stretchRatio : 1);
             const player = new Tone.Player({
                 url: clip.bufferUrl,
                 loop,
                 loopStart: loopStartSeconds,
                 loopEnd: loop ? loopEndSeconds : undefined,
                 reverse,
                 fadeIn: Math.max(0, clip.fadeIn ?? 0) * secondsPerBeat,
                 fadeOut: Math.max(0, clip.fadeOut ?? 0) * secondsPerBeat,
                 playbackRate: rate,
                 volume: clip.gain ?? 0,
                 onload: () => {
                    if (player.disposed || this.audioPlayers.get(clip.id) !== player) return;
                    player.sync().start(startTime, playOffsetSeconds, `0:${clip.duration}:0`);
                 }
             }).connect(input);
             this.audioPlayers.set(clip.id, player);
             this.clipSignatures.set(clip.id, signature);
             this.clipRefs.set(clip.id, clip);
          } catch(e) { }
      }
    });
  }
}

export const engine = new AudioEngine();
