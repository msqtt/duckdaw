import React, { useState, useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useDAWStore } from '../../store/dawStore';
import { Download, X, CheckCircle2, Loader2 } from 'lucide-react';
import * as Tone from 'tone';
import { Dropdown } from '../ui/Dropdown';
import toast from 'react-hot-toast';
import { Dialog } from '../ui/Dialog';
import { createExportPlan, type ExportPlan } from '../../lib/exportPlan';
import { MixerGraph } from '../../lib/mixGraph';
import { automationValuesAtBeat, beatAtTransportTime, type AutomatableTransport } from '../../lib/automation';
import type { AutomationLane } from '../../store/dawStore';
import { createInstrument } from '../../lib/instruments';
import { isAbortError, renderParallelMixedAudio, type ParallelRenderArgs } from '../../lib/offlineRender';
import { buildMidiBlob } from '../../lib/midiExport';
import { encodeWav } from '../../lib/wavEncoder';
import { clipLoopLength, expandClipNotes } from '../../lib/clipEdits';
import {
  applySwingToNotes, beatsToSecondsBetweenMapped, bpmAtBeat, normalizeSwing,
  normalizeTempoEvents, normalizeTimeSignatureEvents,
  type SwingSettings, type TempoEvent, type TimeSignatureEvent,
} from '../../lib/timing';
import JSZip from 'jszip';

import { FFmpeg } from '@ffmpeg/ffmpeg';
import ffmpegClassWorkerURL from '@ffmpeg/ffmpeg/worker?worker&url';

let ffmpeg: FFmpeg | null = null;

interface RenderArgs {
  tracks: ReturnType<typeof useDAWStore.getState>['tracks'];
  clips: ReturnType<typeof useDAWStore.getState>['clips'];
  buses: ReturnType<typeof useDAWStore.getState>['buses'];
  masterInserts: ReturnType<typeof useDAWStore.getState>['masterInserts'];
  bpm: number;
  masterVolume: number;
  automationLanes?: AutomationLane[];
  plan: ExportPlan;
  tempoEvents?: TempoEvent[];
  timeSignatureEvents?: TimeSignatureEvent[];
  swing?: SwingSettings;
}

async function renderMixedAudio(
  args: RenderArgs,
  options: { signal?: AbortSignal; onProgress?: (progress: number) => void } = {},
): Promise<AudioBuffer> {
  if (!options.signal?.aborted) {
    try {
      const parallel = await renderParallelMixedAudio(args as ParallelRenderArgs, options);
      if (parallel) return parallel;
    } catch (error) {
      if (isAbortError(error) || options.signal?.aborted) throw error;
      console.warn('Parallel offline render failed, falling back to Tone.Offline', error);
    }
  }
  if (options.signal?.aborted) {
    const abort = new DOMException('Export cancelled', 'AbortError');
    throw abort;
  }
  const { tracks, clips: renderClips, buses, masterInserts, bpm, masterVolume, automationLanes = [], plan } = args;
  const tempoEvents = normalizeTempoEvents(args.tempoEvents, bpm);
  normalizeTimeSignatureEvents(args.timeSignatureEvents);
  const swing = normalizeSwing(args.swing);
  const initialBpm = bpmAtBeat(tempoEvents, plan.startBeat);
  const rendered = await Tone.Offline(async ({ transport, destination }) => {
    transport.bpm.value = initialBpm;
    for (const event of tempoEvents) {
      if (event.beat <= plan.startBeat) continue;
      const atSeconds = beatsToSecondsBetweenMapped(tempoEvents, plan.startBeat, event.beat);
      try {
        const bpmSignal = transport.bpm as unknown as { setValueAtTime?: (value: number, time: number) => void };
        bpmSignal.setValueAtTime?.(event.bpm, atSeconds);
      } catch { /* fixed tempo fallback */ }
    }
    Tone.getContext().lookAhead = 0;

    const mixer = new MixerGraph(destination, { sampleRate: plan.sampleRate, bpm: initialBpm, isOffline: true });
    mixer.sync({ tracks, buses, masterInserts });
    mixer.setMasterVolume(masterVolume);

    const synths = new Map<string, ReturnType<typeof createInstrument>>();
    const players = new Map<string, Tone.Player>();
    for (const track of tracks) {
      if (track.type !== 'midi') continue;
      const input = mixer.getTrackInput(track.id);
      if (!input) continue;
      const synth = createInstrument(track);
      synth.connect(input);
      synths.set(track.id, synth);
    }
    await Promise.all([...synths.values()].map(synth => synth.ready).filter(Boolean));

    const beatTime = 60 / initialBpm;
    const audioClips = renderClips.filter(c => c.type === 'audio' && c.bufferUrl);
    for (const clip of audioClips) {
      const input = mixer.getTrackInput(clip.trackId);
      if (input) {
        const clipSeconds = (offsetBeats: number) => tempoEvents.length > 1
          ? beatsToSecondsBetweenMapped(tempoEvents, clip.start, clip.start + offsetBeats)
          : offsetBeats * beatTime;
        const sourceDurationSeconds = clipSeconds(clip.originalDuration ?? clip.duration);
        const loopSeconds = clipSeconds(clipLoopLength(clip));
        const sourceOffsetSeconds = clipSeconds(clip.offset ?? 0);
        const loopStartSeconds = clip.reverse
          ? Math.max(0, sourceDurationSeconds - (sourceOffsetSeconds + loopSeconds))
          : sourceOffsetSeconds;
        const rate = (clip.pitchSemitones ? Math.pow(2, clip.pitchSemitones / 12) : 1)
          / (clip.stretchRatio && clip.stretchRatio > 0 ? clip.stretchRatio : 1);
        const player = new Tone.Player({
          url: clip.bufferUrl!,
          loop: !!clip.loop,
          loopStart: loopStartSeconds,
          loopEnd: clip.loop ? Math.min(sourceDurationSeconds, loopStartSeconds + loopSeconds) : undefined,
          reverse: !!clip.reverse,
          fadeIn: Math.max(0, clip.fadeIn ?? 0) * beatTime,
          fadeOut: Math.max(0, clip.fadeOut ?? 0) * beatTime,
          playbackRate: rate,
          volume: clip.gain ?? 0,
        });
        await player.load(clip.bufferUrl!);
        player.connect(input);
        players.set(clip.id, player);
      }
    }

    await mixer.ready();

    const automationCtx = { tracks, buses, masterInserts, masterVolume };
    let lastAutomationBeat: number | null = null;
    if (automationLanes.some(lane => lane.armed && lane.points.length > 0)) {
      const automatableTransport = transport as unknown as AutomatableTransport;
      const schedule = transport.scheduleRepeat.bind(transport);
      schedule((time: number) => {
        const localBeat = beatAtTransportTime(automatableTransport, time);
        const beat = plan.startBeat + localBeat;
        const stepBeats = 0.25;
        const stepSeconds = stepBeats * beatTime;
        const discontinuous = lastAutomationBeat === null || Math.abs(localBeat - lastAutomationBeat - stepBeats) > 0.01;
        const apply = (tickBeat: number, atTime: number, ramp: number) => {
          for (const value of automationValuesAtBeat(automationLanes, automationCtx, tickBeat)) {
            const target = value.descriptor.target;
            if (target.scope === 'instrument' && target.trackId) {
              synths.get(target.trackId)?.setParam?.(target.param, value.actual);
            } else {
              mixer.applyAutomationTarget(target, value.actual, atTime, ramp);
            }
          }
        };
        if (discontinuous) {
          apply(beat, time, 0.005);
          apply(beat + stepBeats, time + 0.005, stepSeconds);
        } else {
          apply(beat + stepBeats, time, stepSeconds);
        }
        lastAutomationBeat = localBeat;
      }, '16n');
    }

    const scheduledNotes: { synth: ReturnType<typeof createInstrument>; note: string; time: number; duration: number; velocity: number }[] = [];
    for (const clip of renderClips) {
      if (clip.type === 'midi' && clip.notes) {
        const synth = synths.get(clip.trackId);
        if (!synth) continue;
        applySwingToNotes(expandClipNotes(clip), swing).forEach(note => {
          if (note.start >= clip.duration) return;
          const absoluteNoteStartBeat = clip.start + note.start;
          if (absoluteNoteStartBeat < plan.startBeat || absoluteNoteStartBeat >= plan.endBeat) return;
          const absoluteNoteEndBeat = Math.min(
            absoluteNoteStartBeat + note.duration,
            clip.start + clip.duration,
            plan.endBeat,
          );
          const noteStartTimeSeconds = beatsToSecondsBetweenMapped(tempoEvents, plan.startBeat, absoluteNoteStartBeat);
          const durationSeconds = Math.max(0.001, beatsToSecondsBetweenMapped(tempoEvents, absoluteNoteStartBeat, absoluteNoteEndBeat));
          scheduledNotes.push({
            synth,
            note: note.note,
            time: noteStartTimeSeconds,
            duration: durationSeconds,
            velocity: note.velocity,
          });
        });
      }
    }
    // Monophonic sources (drum voices, synth voices) reject out-of-order
    // scheduled times, so always feed notes chronologically regardless of
    // clip order or edit order within a clip's note array.
    scheduledNotes.sort((a, b) => a.time - b.time);
    for (const event of scheduledNotes) {
      event.synth.triggerAttackRelease(event.note, event.duration, event.time, event.velocity);
    }

    for (const clip of renderClips) {
      if (clip.type === 'audio' && clip.bufferUrl) {
        const player = players.get(clip.id);
        if (player) {
          const clipSeconds = (offsetBeats: number) => tempoEvents.length > 1
            ? beatsToSecondsBetweenMapped(tempoEvents, clip.start, clip.start + offsetBeats)
            : offsetBeats * beatTime;
          const relativeClipStartBeat = Math.max(0, clip.start - plan.startBeat);
          const startTimeSeconds = beatsToSecondsBetweenMapped(tempoEvents, plan.startBeat, Math.max(plan.startBeat, clip.start));
          const offsetBeats = Math.max(0, plan.startBeat - clip.start);
          const availableBeats = Math.min(
            clip.duration - offsetBeats,
            plan.endBeat - Math.max(plan.startBeat, clip.start),
          );
          if (availableBeats > 0) {
            const loopLength = clipLoopLength(clip);
            const sourceDurationSeconds = clipSeconds(clip.originalDuration ?? clip.duration);
            const loopStartSeconds = Number(player.loopStart);
            let playOffsetSeconds: number;
            if (clip.loop) {
              const intoLoop = ((offsetBeats % loopLength) + loopLength) % loopLength;
              playOffsetSeconds = loopStartSeconds + clipSeconds(intoLoop);
            } else if (clip.reverse) {
              playOffsetSeconds = Math.max(0, sourceDurationSeconds - clipSeconds((clip.offset ?? 0) + offsetBeats + availableBeats));
            } else {
              playOffsetSeconds = clipSeconds((clip.offset ?? 0) + offsetBeats);
            }
            if (relativeClipStartBeat >= 0) {
              player.start(startTimeSeconds, playOffsetSeconds, clipSeconds(availableBeats));
            }
          }
        }
      }
    }

    transport.start(0);
  }, plan.durationSeconds, 2, plan.sampleRate);
  return rendered.get();
}

export function ExportModal() {
  const titleId = React.useId();
  const { exportModalOpen, setExportModalOpen, clips, tracks, buses, masterInserts, automationLanes, bpm, timeSignature, masterVolume, loopStart, loopEnd, activeArrangementId, projectName, tempoEvents, timeSignatureEvents, swing, keySignature } = useDAWStore(useShallow(state => ({
    exportModalOpen: state.exportModalOpen,
    setExportModalOpen: state.setExportModalOpen,
    clips: state.clips,
    tracks: state.tracks,
    buses: state.buses,
    masterInserts: state.masterInserts,
    automationLanes: state.automationLanes,
    bpm: state.bpm,
    timeSignature: state.timeSignature,
    tempoEvents: state.tempoEvents,
    timeSignatureEvents: state.timeSignatureEvents,
    swing: state.swing,
    keySignature: state.keySignature,
    masterVolume: state.masterVolume,
    loopStart: state.loopStart,
    loopEnd: state.loopEnd,
    activeArrangementId: state.activeArrangementId,
    projectName: state.projectName,
  })));
  const activeClips = clips.filter(clip => clip.arrangementId === activeArrangementId);

  const [format, setFormat] = useState('wav');
  const [sampleRate, setSampleRate] = useState('44100');
  const [region, setRegion] = useState('full');
  const [bitDepth, setBitDepth] = useState('16');
  const [dither, setDither] = useState(false);
  const [normalize, setNormalize] = useState(false);
  const [tailSeconds, setTailSeconds] = useState('2');
  const [preRollSeconds, setPreRollSeconds] = useState('0');
  const [bitrate, setBitrate] = useState('192');
  const [stems, setStems] = useState(false);

  const [status, setStatus] = useState<'idle' | 'rendering' | 'encoding' | 'done'>('idle');
  const [progress, setProgress] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const exportTokenRef = useRef(0);
  const renderAbortRef = useRef<AbortController | null>(null);
  const isBusy = status === 'rendering' || status === 'encoding';

  useEffect(() => {
    if (!isBusy) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    setElapsedSeconds(0);
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [isBusy]);

  if (!exportModalOpen) return null;

  const handleRequestClose = () => {
    if (status === 'idle' || status === 'done') {
      setExportModalOpen(false);
      setStatus('idle');
      setProgress(0);
    }
  };

  const lastClipEnd = activeClips.reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0);
  const totalDurationSeconds = lastClipEnd / (bpm / 60);
  const cancelled = (token: number) => exportTokenRef.current !== token;

  const cancelExport = () => {
    exportTokenRef.current += 1;
    renderAbortRef.current?.abort();
    renderAbortRef.current = null;
    if (ffmpeg) {
      ffmpeg.terminate();
      ffmpeg = null;
    }
    setStatus('idle');
    setProgress(0);
  };

  const downloadBlob = (blob: Blob, extension: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (projectName || 'project').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'project';
    a.download = `${safeName}.${extension}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const encodeWithFfmpeg = async (wavBlob: Blob, token: number): Promise<Blob> => {
    if (!ffmpeg) {
      const instance = new FFmpeg();
      instance.on('progress', ({ progress: p }) => {
        if (!cancelled(token)) setProgress(60 + Math.min(38, Math.round(p * 38)));
      });
      try {
        await Promise.race([
          instance.load({
            classWorkerURL: ffmpegClassWorkerURL,
            coreURL: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/ffmpeg-core.js',
            wasmURL: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/ffmpeg-core.wasm',
          }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('FFmpeg core load timed out. MP3/OGG export needs network access; use WAV instead.')), 60_000)),
        ]);
      } catch (error) {
        instance.terminate();
        throw error;
      }
      ffmpeg = instance;
    }
    const inputName = 'input.wav';
    const outputName = `output.${format}`;
    const wavData = new Uint8Array(await wavBlob.arrayBuffer());
    await ffmpeg.writeFile(inputName, wavData);
    const codecArgs = format === 'mp3'
      ? ['-b:a', `${bitrate}k`]
      : ['-c:a', 'libvorbis', '-b:a', `${bitrate}k`];
    await ffmpeg.exec(['-y', '-i', inputName, ...codecArgs, outputName]);
    const outputData = await ffmpeg.readFile(outputName);
    return new Blob([outputData as Uint8Array], { type: `audio/${format}` });
  };

  const handleExport = async () => {
    const token = ++exportTokenRef.current;
    const controller = new AbortController();
    renderAbortRef.current = controller;
    setStatus('rendering');
    setProgress(5);
    const transportWasRunning = Tone.Transport.state === 'started';
    if (transportWasRunning) Tone.Transport.pause();
    const reportRenderProgress = (fraction: number) => {
      if (cancelled(token)) return;
      setProgress(prev => Math.max(prev, Math.min(90, Math.round(fraction * 90))));
    };

    try {
      if (format === 'midi') {
        downloadBlob(buildMidiBlob({ projectName, bpm, timeSignature, tracks, clips: activeClips, activeArrangementId, tempoEvents, timeSignatureEvents, swing, keySignature }), 'mid');
        setProgress(100);
        setStatus('done');
        return;
      }

      const danglingAudio = activeClips.filter(clip => clip.type === 'audio' && !clip.bufferUrl);
      if (danglingAudio.length > 0) throw new Error(`Missing audio samples for ${danglingAudio.length} clip(s)`);

      const plan = createExportPlan({
        clips: activeClips,
        bpm,
        region: region as 'full' | 'selection',
        loopStart,
        loopEnd,
        sampleRate: Number(sampleRate),
        tailSeconds: Number(tailSeconds) || 0,
        preRollSeconds: Number(preRollSeconds) || 0,
        tempoEvents,
      });
      const renderClips = activeClips.filter(clip =>
        clip.start < plan.endBeat && clip.start + clip.duration > plan.startBeat
      );

      if (stems && format === 'wav') {
        const zip = new JSZip();
        const renderTracks = tracks.filter(t => renderClips.some(c => c.trackId === t.id));
        if (renderTracks.length === 0) throw new Error('No tracks with clips to export as stems');
        for (let i = 0; i < renderTracks.length; i++) {
          if (cancelled(token)) return;
          const track = renderTracks[i];
          const trackClips = renderClips.filter(c => c.trackId === track.id);
          const rendered = await renderMixedAudio({
            tracks: [track],
            clips: trackClips,
            buses,
            masterInserts: [],
            bpm,
            masterVolume: 1,
            automationLanes: automationLanes.filter(lane => lane.target.trackId === track.id),
            plan,
            tempoEvents,
            timeSignatureEvents,
            swing,
          }, { signal: controller.signal });
          if (cancelled(token)) return;
          const wav = encodeWav(rendered, {
            bitDepth: Number(bitDepth) as 16 | 24 | 32,
            dither,
            normalize,
          });
          const safeTrackName = (track.name || `track-${i + 1}`).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || `track-${i + 1}`;
          zip.file(`${safeTrackName}.wav`, await wav.arrayBuffer());
          setProgress(Math.round(((i + 1) / renderTracks.length) * 90));
        }
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        if (cancelled(token)) return;
        downloadBlob(zipBlob, 'stems.zip');
        setProgress(100);
        setStatus('done');
        return;
      }

      setProgress(15);
      const audioBuffer = await renderMixedAudio({
        tracks,
        clips: renderClips,
        buses,
        masterInserts,
        bpm,
        masterVolume,
        automationLanes,
        plan,
        tempoEvents,
        timeSignatureEvents,
        swing,
      }, { signal: controller.signal, onProgress: reportRenderProgress });
      if (cancelled(token)) return;
      setStatus('encoding');
      setProgress(55);

      let finalBlob: Blob;
      if (format === 'wav') {
        finalBlob = encodeWav(audioBuffer, {
          bitDepth: Number(bitDepth) as 16 | 24 | 32,
          dither,
          normalize,
        });
        setProgress(100);
      } else {
        const baseWav = encodeWav(audioBuffer, { bitDepth: 16, normalize });
        finalBlob = await encodeWithFfmpeg(baseWav, token);
        if (cancelled(token)) return;
        setProgress(100);
      }

      downloadBlob(finalBlob, format);
      setStatus('done');
    } catch (error) {
      if (cancelled(token)) return;
      if (isAbortError(error)) {
        setStatus('idle');
        setProgress(0);
        return;
      }
      setStatus('idle');
      setProgress(0);
      toast.error(`Export failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (renderAbortRef.current === controller) renderAbortRef.current = null;
      if (transportWasRunning && !cancelled(token)) Tone.Transport.start();
    }
  };

  return (
    <Dialog isOpen={exportModalOpen} onClose={handleRequestClose} labelledBy={titleId} overlayClassName="bg-black/60 backdrop-blur-sm z-[100] selection:bg-emerald-500/30" className="bg-neutral-50 dark:bg-neutral-900 w-full max-w-2xl max-h-[90vh] overflow-y-auto custom-scrollbar rounded-xl shadow-2xl border border-neutral-200 dark:border-neutral-800 flex flex-col">
        <div className="h-14 flex items-center justify-between px-6 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 sticky top-0 z-10">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <Download size={18} />
            </div>
            <h2 id={titleId} className="text-sm font-bold text-neutral-800 dark:text-neutral-100 uppercase tracking-wider">Export Audio</h2>
          </div>
          <button 
            aria-label="Close export dialog"
            onClick={() => { setExportModalOpen(false); setStatus('idle'); setProgress(0); }}
            className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500 transition-colors"
            disabled={status === 'rendering' || status === 'encoding'}
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 flex flex-col gap-6">
            <div className="grid grid-cols-2 gap-6">
                <div className="flex flex-col gap-4">
                    <div className="space-y-1.5">
                        <label className="text-xs font-bold text-neutral-500 uppercase">Format</label>
                        <Dropdown
                            options={[
                              { value: 'wav', label: 'WAV (Lossless)' },
                              { value: 'mp3', label: 'MP3 (Compressed)' },
                              { value: 'ogg', label: 'OGG Vorbis' },
                              { value: 'midi', label: 'MIDI (Standard MIDI File)' }
                            ]}
                            value={format}
                            onChange={v => setFormat(v as string)}
                            disabled={status !== 'idle'}
                            className="w-full"
                            align="left"
                            triggerClassName="w-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md h-10 px-3 flex items-center justify-between text-sm text-neutral-800 dark:text-neutral-200 outline-none hover:border-emerald-500 transition-colors cursor-pointer"
                        />
                    </div>

                    {format !== 'midi' && (
                    <div className="space-y-1.5">
                        <label className="text-xs font-bold text-neutral-500 uppercase">Sample Rate</label>
                        <Dropdown 
                            options={[
                              { value: '44100', label: '44100 Hz (CD Quality)' },
                              { value: '48000', label: '48000 Hz (Video Standard)' },
                              { value: '96000', label: '96000 Hz (High Res)' }
                            ]}
                            value={sampleRate}
                            onChange={v => setSampleRate(v as string)}
                            disabled={status !== 'idle'}
                            className="w-full"
                            align="left"
                            triggerClassName="w-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md h-10 px-3 flex items-center justify-between text-sm text-neutral-800 dark:text-neutral-200 outline-none hover:border-emerald-500 transition-colors cursor-pointer"
                        />
                    </div>
                    )}

                    {format === 'wav' && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-neutral-500 uppercase">Bit Depth</label>
                        <Dropdown
                          options={[
                            { value: '16', label: '16-bit PCM' },
                            { value: '24', label: '24-bit PCM' },
                            { value: '32', label: '32-bit Float' },
                          ]}
                          value={bitDepth}
                          onChange={v => setBitDepth(v as string)}
                          disabled={status !== 'idle'}
                          className="w-full"
                          align="left"
                          triggerClassName="w-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md h-10 px-3 flex items-center justify-between text-sm text-neutral-800 dark:text-neutral-200 outline-none hover:border-emerald-500 transition-colors cursor-pointer"
                        />
                      </div>
                    )}

                    {(format === 'mp3' || format === 'ogg') && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-neutral-500 uppercase">Bitrate</label>
                        <Dropdown
                          options={[
                            { value: '128', label: '128 kbps' },
                            { value: '192', label: '192 kbps' },
                            { value: '320', label: '320 kbps' },
                          ]}
                          value={bitrate}
                          onChange={v => setBitrate(v as string)}
                          disabled={status !== 'idle'}
                          className="w-full"
                          align="left"
                          triggerClassName="w-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md h-10 px-3 flex items-center justify-between text-sm text-neutral-800 dark:text-neutral-200 outline-none hover:border-emerald-500 transition-colors cursor-pointer"
                        />
                      </div>
                    )}
                </div>

                <div className="flex flex-col gap-4">
                    {format !== 'midi' && (
                    <div className="space-y-1.5">
                        <label className="text-xs font-bold text-neutral-500 uppercase">Export Region</label>
                        <Dropdown 
                            options={[
                              { value: 'full', label: 'Full Project' },
                              { value: 'selection', label: 'Loop Selection (Marquee)' }
                            ]}
                            value={region}
                            onChange={v => setRegion(v as string)}
                            disabled={status !== 'idle'}
                            className="w-full"
                            align="left"
                            triggerClassName="w-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md h-10 px-3 flex items-center justify-between text-sm text-neutral-800 dark:text-neutral-200 outline-none hover:border-emerald-500 transition-colors cursor-pointer"
                        />
                    </div>
                    )}

                    {format !== 'midi' && (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-neutral-500 uppercase" htmlFor="export-tail">Tail (s)</label>
                        <input
                          id="export-tail"
                          type="number"
                          min={0}
                          max={30}
                          step={0.5}
                          value={tailSeconds}
                          onChange={e => setTailSeconds(e.target.value)}
                          disabled={status !== 'idle'}
                          className="w-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md h-10 px-3 text-sm text-neutral-800 dark:text-neutral-200 outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-neutral-500 uppercase" htmlFor="export-preroll">Pre-roll (s)</label>
                        <input
                          id="export-preroll"
                          type="number"
                          min={0}
                          max={30}
                          step={0.5}
                          value={preRollSeconds}
                          onChange={e => setPreRollSeconds(e.target.value)}
                          disabled={status !== 'idle'}
                          className="w-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md h-10 px-3 text-sm text-neutral-800 dark:text-neutral-200 outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>
                    )}

                    <div className="bg-neutral-100 dark:bg-neutral-800/50 rounded-md border border-neutral-200 dark:border-neutral-700 p-4 flex flex-col justify-center">
                         <div className="text-xs font-bold text-neutral-500 uppercase mb-2">Project Stats</div>
                         <div className="flex justify-between items-center text-sm mb-1">
                             <span className="text-neutral-600 dark:text-neutral-400">Total Length</span>
                             <span className="font-mono text-neutral-900 dark:text-neutral-100">{(totalDurationSeconds + (format === 'midi' ? 0 : (Number(tailSeconds) || 0))).toFixed(2)}s</span>
                         </div>
                         <div className="flex justify-between items-center text-sm mb-1">
                             <span className="text-neutral-600 dark:text-neutral-400">Active Tracks</span>
                             <span className="font-mono text-neutral-900 dark:text-neutral-100">{tracks.length}</span>
                         </div>
                         <div className="flex justify-between items-center text-sm">
                             <span className="text-neutral-600 dark:text-neutral-400">Total Clips</span>
                             <span className="font-mono text-neutral-900 dark:text-neutral-100">{activeClips.length}</span>
                         </div>
                    </div>
                </div>
            </div>

            {format === 'midi' && (
              <div className="text-sm text-neutral-600 dark:text-neutral-400 bg-neutral-100 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 rounded-md p-4">
                MIDI export contains tempo, time signature, track and note data only. Audio effects and mixing are not rendered.
              </div>
            )}

            {format !== 'midi' && (
              <div className="flex flex-wrap items-center gap-5 text-sm text-neutral-700 dark:text-neutral-300">
                {format === 'wav' && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={dither} disabled={status !== 'idle' || bitDepth === '32'} onChange={e => setDither(e.target.checked)} className="accent-emerald-500" />
                    TPDF Dither
                  </label>
                )}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={normalize} disabled={status !== 'idle'} onChange={e => setNormalize(e.target.checked)} className="accent-emerald-500" />
                  Normalize peak
                </label>
                {format === 'wav' && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={stems} disabled={status !== 'idle'} onChange={e => setStems(e.target.checked)} className="accent-emerald-500" />
                    Export stems (ZIP of per-track WAVs)
                  </label>
                )}
              </div>
            )}

            {/* Progress / Actions */}
            <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800">
                {status === 'idle' ? (
                    <div className="flex justify-end gap-3">
                        <button 
                            onClick={() => setExportModalOpen(false)}
                            className="px-6 h-10 rounded-md text-sm font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                        >
                            Cancel
                        </button>
                        <button 
                            onClick={handleExport}
                            className="px-6 h-10 rounded-md text-sm font-semibold bg-emerald-500 hover:bg-emerald-600 text-white shadow-lg shadow-emerald-500/20 transition-all active:scale-95"
                        >
                            Start Export
                        </button>
                    </div>
                ) : (
                    <div className="flex flex-col gap-4">
                        <div className="flex items-center justify-between text-sm">
                            <span className="font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-widest flex items-center gap-2">
                                {(status === 'rendering' || status === 'encoding') && <Loader2 size={16} className="animate-spin" />}
                                {status === 'done' && <CheckCircle2 size={16} />}
                                {status === 'rendering' ? 'Rendering audio' : status === 'encoding' ? 'Encoding audio' : status === 'done' ? 'Export complete' : status}
                            </span>
                            <span className="font-mono text-neutral-500">
                              {status === 'rendering'
                                ? `${Math.floor(elapsedSeconds / 60)}:${String(elapsedSeconds % 60).padStart(2, '0')} elapsed`
                                : `${progress}%`}
                            </span>
                        </div>
                        <div className="h-2 bg-neutral-200 dark:bg-neutral-800 rounded-full overflow-hidden">
                            <div
                                className={`h-full bg-emerald-500 ${status === 'rendering' ? 'animate-pulse' : 'transition-all duration-300 ease-out'}`}
                                style={status === 'rendering' ? { width: `${Math.max(10, progress)}%` } : { width: `${progress}%` }}
                            />
                        </div>
                        {status === 'rendering' && (
                          <div className="text-xs text-neutral-500 dark:text-neutral-400">
                            Rendering offline audio. Complex projects can take a while — you can keep this dialog open or cancel.
                          </div>
                        )}
                        {(status === 'rendering' || status === 'encoding') && (
                          <div className="flex justify-end">
                            <button
                              onClick={cancelExport}
                              className="px-4 h-9 rounded-md text-sm font-semibold bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 text-neutral-900 dark:text-white transition-colors"
                            >
                              Cancel export
                            </button>
                          </div>
                        )}
                        {status === 'done' && (
                             <div className="flex justify-end mt-2">
                                <button 
                                    onClick={() => { setStatus('idle'); setExportModalOpen(false); }}
                                    className="px-6 h-10 rounded-md text-sm font-semibold bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 text-neutral-900 dark:text-white transition-colors"
                                >
                                    Close
                                </button>
                             </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    </Dialog>
  );
}
