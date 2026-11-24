import React, { useState, useEffect, useRef } from 'react';
import { useDAWStore } from '../../store/dawStore';
import { Download, X, Film, CheckCircle2, Loader2, Music } from 'lucide-react';
import * as Tone from 'tone';
import { Dropdown } from '../ui/Dropdown';
import toast from 'react-hot-toast';
import { createExportPlan } from '../../lib/exportPlan';
import { createTrackMixSettings } from '../../lib/mixSettings';

import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
// Bundled worker URL: ffmpeg's default new URL("./worker.js", import.meta.url)
// breaks under Vite pre-bundling and Rollup asset emission.
import ffmpegClassWorkerURL from '@ffmpeg/ffmpeg/worker?worker&url';

let ffmpeg: FFmpeg | null = null;

// Simple WAV encoder for the MVP
function audioBufferToWav(buffer: AudioBuffer) {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const format = 1; // PCM
  const bitDepth = 16;
  
  const result = new Float32Array(buffer.length * numChannels);
  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < buffer.length; i++) {
        result[i * numChannels + channel] = channelData[i];
    }
  }

  const dataLength = result.length * (bitDepth / 8);
  const bufferLength = 44 + dataLength;
  const arrayBuffer = new ArrayBuffer(bufferLength);
  const view = new DataView(arrayBuffer);

  const writeString = (view: DataView, offset: number, string: string) => {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  };

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * (bitDepth / 8), true);
  view.setUint16(32, numChannels * (bitDepth / 8), true);
  view.setUint16(34, bitDepth, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataLength, true);

  // Write PCM samples
  let offset = 44;
  for (let i = 0; i < result.length; i++) {
    let sample = Math.max(-1, Math.min(1, result[i]));
    sample = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
    view.setInt16(offset, sample, true);
    offset += 2;
  }

  return new Blob([view], { type: 'audio/wav' });
}

export function ExportModal() {
  const titleId = React.useId();
  const { exportModalOpen, setExportModalOpen, clips, tracks, bpm, masterVolume, loopStart, loopEnd, activeArrangementId, projectName } = useDAWStore();
  const activeClips = clips.filter(clip => clip.arrangementId === activeArrangementId);
  
  const [format, setFormat] = useState('wav');
  const [sampleRate, setSampleRate] = useState('44100');
  const [region, setRegion] = useState('full');
  
  const [status, setStatus] = useState<'idle' | 'rendering' | 'encoding' | 'done'>('idle');
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!exportModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (status === 'idle' || status === 'done')) {
        setExportModalOpen(false);
        setStatus('idle');
        setProgress(0);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [exportModalOpen, status, setExportModalOpen]);

  if (!exportModalOpen) return null;

  // Calculate project details
  const lastClipEnd = activeClips.reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0);
  const totalDurationSeconds = lastClipEnd / (bpm / 60);
  
  const handleExport = async () => {
    setStatus('rendering');
    setProgress(0);

    try {
        const plan = createExportPlan({
          clips: activeClips,
          bpm,
          region: region as 'full' | 'selection',
          loopStart,
          loopEnd,
          sampleRate: Number(sampleRate),
        });
        const renderClips = activeClips.filter(clip =>
          clip.start < plan.endBeat && clip.start + clip.duration > plan.startBeat
        );

        // Tone.Destination / Tone.Transport are singletons bound to the live
        // context; inside Offline we must use the offline context's own nodes.
        const renderedToneBuffer = await Tone.Offline(async ({ transport, destination }) => {
             transport.bpm.value = bpm;
             destination.volume.value = masterVolume === 0 ? -Infinity : 20 * Math.log10(masterVolume);
             Tone.getContext().lookAhead = 0;

             const synths = new Map();
             const channels = new Map();
             const players = new Map();
             
             for (const track of tracks) {
                 const mix = createTrackMixSettings(track);
                 const channel = new Tone.Channel();
                 channel.volume.value = mix.volumeDb;
                 channel.pan.value = mix.pan;
                 channel.mute = mix.muted;
                 channel.solo = mix.solo;
                 
                 const reverb = new Tone.Reverb(2);
                 const delay = new Tone.FeedbackDelay("8n", 0.3);
                 await reverb.ready;
                 reverb.wet.value = mix.reverbWet;
                 delay.wet.value = mix.delayWet;
                 channel.chain(delay, reverb, destination);
                 
                 channels.set(track.id, channel);

                 if (track.type === 'midi') {
                     let synth;
                     switch(track.instrument) {
                        case 'piano':
                            synth = new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'triangle' }, envelope: track.env || { attack: 0.02, decay: 1, sustain: 0.4, release: 1 } });
                            break;
                        case 'bass':
                            synth = new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'sawtooth' }, envelope: track.env || { attack: 0.05, decay: 0.3, sustain: 0.2, release: 1 } });
                            break;
                        case 'drum':
                            synth = new Tone.PolySynth(Tone.MembraneSynth);
                            break;
                        case 'synth':
                        default:
                            synth = new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'square' }, envelope: track.env || { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.5 } });
                            break;
                     }
                     synth.connect(channel);
                     synths.set(track.id, synth);
                 }
             }

             const beatTime = 60 / bpm;
             
             // Pre-load audio buffers for audio tracks
             const audioClips = renderClips.filter(c => c.type === 'audio' && c.bufferUrl);
             for (const clip of audioClips) {
                 const channel = channels.get(clip.trackId);
                 if (channel) {
                     const player = new Tone.Player({ url: clip.bufferUrl! });
                     await player.load(clip.bufferUrl!);
                     player.connect(channel);
                     players.set(clip.id, player);
                 }
             }

             for (const clip of renderClips) {
                 const relativeClipStartBeat = Math.max(0, clip.start - plan.startBeat);
                 const startTimeSeconds = relativeClipStartBeat * beatTime;
                 
                 if (clip.type === 'midi' && clip.notes) {
                     const synth = synths.get(clip.trackId);
                     if (!synth) continue;
                     
                     clip.notes.forEach(note => {
                         if (note.start >= clip.duration) return;
                         const absoluteNoteStartBeat = clip.start + note.start;
                         if (absoluteNoteStartBeat < plan.startBeat || absoluteNoteStartBeat >= plan.endBeat) return;
                         const noteStartTimeSeconds = (absoluteNoteStartBeat - plan.startBeat) * beatTime;
                         const clampedNoteDur = Math.min(note.duration, clip.duration - note.start);
                         const durationSeconds = Math.min(clampedNoteDur, plan.endBeat - absoluteNoteStartBeat) * beatTime;
                         synth.triggerAttackRelease(note.note, durationSeconds, noteStartTimeSeconds, note.velocity);
                     });
                 } else if (clip.type === 'audio' && clip.bufferUrl) {
                     const player = players.get(clip.id);
                     if (player) {
                         const offsetBeats = Math.max(0, plan.startBeat - clip.start);
                         const availableBeats = Math.min(
                           clip.duration - offsetBeats,
                           plan.endBeat - Math.max(plan.startBeat, clip.start),
                         );
                         player.start(startTimeSeconds, offsetBeats * beatTime, availableBeats * beatTime);
                     }
                 }
             }
             
             transport.start(0);
        }, plan.durationSeconds, 2, plan.sampleRate);

        setStatus('encoding');

        const audioBuffer = renderedToneBuffer.get();
        let finalBlob = audioBufferToWav(audioBuffer);

        if (format !== 'wav') {
            if (!ffmpeg) {
                const instance = new FFmpeg();
                instance.on('progress', ({ progress: p }) => {
                    setProgress(Math.min(100, Math.round(p * 100)));
                });
                try {
                    // The core is fetched from a CDN; surface network failures
                    // instead of hanging on "encoding 0%" forever.
                    await Promise.race([
                        instance.load({
                            classWorkerURL: ffmpegClassWorkerURL,
                            // ESM build: the class worker is a module worker, so the
                            // UMD core (no default export) fails to import.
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
            
            const wavData = new Uint8Array(await finalBlob.arrayBuffer());
            await ffmpeg.writeFile(inputName, wavData);
            
            await ffmpeg.exec(['-i', inputName, outputName]);
            
            const outputData = await ffmpeg.readFile(outputName);
            finalBlob = new Blob([outputData], { type: `audio/${format}` });
        } else {
            setProgress(100);
        }
        
        const url = URL.createObjectURL(finalBlob);
        const a = document.createElement('a');
        a.href = url;
        const safeName = (projectName || 'project').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'project';
        a.download = `${safeName}.${format}`;
        a.click();
        URL.revokeObjectURL(url);
        
        setStatus('done');
    } catch (error) {
        setStatus('idle');
        toast.error(`Export failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4 selection:bg-emerald-500/30"
      onClick={(e) => {
        if (e.target === e.currentTarget && (status === 'idle' || status === 'done')) {
          setExportModalOpen(false);
          setStatus('idle');
          setProgress(0);
        }
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="bg-neutral-50 dark:bg-neutral-900 w-full max-w-xl rounded-xl shadow-2xl border border-neutral-200 dark:border-neutral-800 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="h-14 flex items-center justify-between px-6 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950">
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

        {/* Content */}
        <div className="p-6 flex flex-col gap-8">
            
            <div className="grid grid-cols-2 gap-6">
                <div className="flex flex-col gap-4">
                    <div className="space-y-1.5">
                        <label className="text-xs font-bold text-neutral-500 uppercase">Format</label>
                        <Dropdown 
                            options={[
                              { value: 'wav', label: 'WAV (Lossless)' },
                              { value: 'mp3', label: 'MP3 (Compressed)' },
                              { value: 'ogg', label: 'OGG Vorbis' }
                            ]}
                            value={format}
                            onChange={v => setFormat(v as string)}
                            disabled={status !== 'idle'}
                            className="w-full"
                            align="left"
                            triggerClassName="w-full bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-md h-10 px-3 flex items-center justify-between text-sm text-neutral-800 dark:text-neutral-200 outline-none hover:border-emerald-500 transition-colors cursor-pointer"
                        />
                    </div>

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
                </div>

                <div className="flex flex-col gap-4">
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
                    
                    <div className="h-full bg-neutral-100 dark:bg-neutral-800/50 rounded-md border border-neutral-200 dark:border-neutral-700 p-4 flex flex-col justify-center">
                         <div className="text-xs font-bold text-neutral-500 uppercase mb-2">Project Stats</div>
                         <div className="flex justify-between items-center text-sm mb-1">
                             <span className="text-neutral-600 dark:text-neutral-400">Total Length</span>
                             <span className="font-mono text-neutral-900 dark:text-neutral-100">{totalDurationSeconds.toFixed(2)}s</span>
                         </div>
                         <div className="flex justify-between items-center text-sm mb-1">
                             <span className="text-neutral-600 dark:text-neutral-400">Active Tracks</span>
                             <span className="font-mono text-neutral-900 dark:text-neutral-100">{tracks.length}</span>
                         </div>
                         <div className="flex justify-between items-center text-sm">
                             <span className="text-neutral-600 dark:text-neutral-400">Total Clips</span>
                             <span className="font-mono text-neutral-900 dark:text-neutral-100">{clips.length}</span>
                         </div>
                    </div>
                </div>
            </div>

            {/* Progress / Actions */}
            <div className="pt-6 border-t border-neutral-200 dark:border-neutral-800">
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
                                {status === 'rendering' && <Loader2 size={16} className="animate-spin" />}
                                {status === 'encoding' && <Loader2 size={16} className="animate-spin" />}
                                {status === 'done' && <CheckCircle2 size={16} />}
                                {status}
                            </span>
                            <span className="font-mono text-neutral-500">{status === 'rendering' ? '' : `${progress}%`}</span>
                        </div>
                        <div className="h-2 bg-neutral-200 dark:bg-neutral-800 rounded-full overflow-hidden">
                            <div
                                className={`h-full bg-emerald-500 ${status === 'rendering' ? 'w-full animate-pulse' : 'transition-all duration-300 ease-out'}`}
                                style={status === 'rendering' ? undefined : { width: `${progress}%` }}
                            />
                        </div>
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
      </div>
    </div>
  );
}
