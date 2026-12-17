import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Mic, Square, Trash2, Upload, FileAudio } from 'lucide-react';
import { useDAWStore, type Track } from '../../store/dawStore';

const PEAK_COUNT = 72;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read audio file'));
    reader.readAsDataURL(blob);
  });
}

async function decodeDuration(dataUrl: string): Promise<number | null> {
  try {
    const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;
    const context = new AudioCtor();
    const response = await fetch(dataUrl);
    const bytes = await response.arrayBuffer();
    const buffer = await context.decodeAudioData(bytes.slice(0));
    const duration = buffer.duration;
    await context.close().catch(() => undefined);
    return duration;
  } catch {
    return null;
  }
}

function useWaveformPeaks(dataUrl?: string): number[] {
  const [peaks, setPeaks] = useState<number[]>([]);
  useEffect(() => {
    let cancelled = false;
    if (!dataUrl) {
      setPeaks([]);
      return;
    }
    (async () => {
      try {
        const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtor) return;
        const context = new AudioCtor();
        const response = await fetch(dataUrl);
        const bytes = await response.arrayBuffer();
        const buffer = await context.decodeAudioData(bytes.slice(0));
        const channel = buffer.getChannelData(0);
        const block = Math.max(1, Math.floor(channel.length / PEAK_COUNT));
        const next: number[] = [];
        for (let i = 0; i < PEAK_COUNT; i += 1) {
          let max = 0;
          const start = i * block;
          const end = Math.min(channel.length, start + block);
          for (let j = start; j < end; j += 1) {
            const value = Math.abs(channel[j]);
            if (value > max) max = value;
          }
          next.push(max);
        }
        await context.close().catch(() => undefined);
        if (!cancelled) setPeaks(next);
      } catch {
        if (!cancelled) setPeaks([]);
      }
    })();
    return () => { cancelled = true; };
  }, [dataUrl]);
  return peaks;
}

export function SamplerControls({ track }: { track: Track }) {
  const updateTrack = useDAWStore(state => state.updateTrack);
  const inputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);

  const params = track.instrumentParams ?? {};
  const sampleData = typeof params.sampleData === 'string' ? params.sampleData : '';
  const sampleName = typeof params.sampleName === 'string' ? params.sampleName : '';
  const sampleDuration = typeof params.sampleDuration === 'number' ? params.sampleDuration : 0;
  const peaks = useWaveformPeaks(sampleData || undefined);

  const stopStream = () => {
    streamRef.current?.getTracks().forEach(trackStream => trackStream.stop());
    streamRef.current = null;
  };

  useEffect(() => () => {
    try { recorderRef.current?.stop(); } catch { /* not recording */ }
    stopStream();
  }, []);

  const applySample = async (blob: Blob, name: string) => {
    setBusy(true);
    try {
      const dataUrl = await blobToDataUrl(blob);
      const duration = await decodeDuration(dataUrl);
      updateTrack(track.id, {
        instrumentParams: {
          ...params,
          sampleData: dataUrl,
          sampleName: name,
          sampleMime: blob.type || 'audio/wav',
          sampleDuration: duration ?? 0,
        },
      });
      toast.success(`Loaded sample “${name}”`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to load sample');
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('audio/') && !/\.(wav|mp3|ogg|flac|m4a|aac|webm)$/i.test(file.name)) {
      toast.error('Please choose an audio file');
      return;
    }
    await applySample(file, file.name);
    if (inputRef.current) inputRef.current.value = '';
  };

  const startRecording = async () => {
    if (recording) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error('Microphone recording is not supported in this browser');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = event => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        stopStream();
        setRecording(false);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        chunksRef.current = [];
        if (blob.size > 0) await applySample(blob, `Mic recording ${new Date().toLocaleTimeString()}`);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (error) {
      stopStream();
      toast.error(error instanceof Error ? `Microphone unavailable: ${error.message}` : 'Microphone unavailable');
    }
  };

  const stopRecording = () => {
    try { recorderRef.current?.stop(); } catch { /* not recording */ }
  };

  const clearSample = () => {
    const next = { ...params };
    delete next.sampleData;
    delete next.sampleName;
    delete next.sampleMime;
    delete next.sampleDuration;
    updateTrack(track.id, { instrumentParams: next });
    toast('Sample removed');
  };

  return (
    <section className="flex flex-col gap-2" data-sampler-controls>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">Sample</h3>
        <div className="flex items-center gap-1.5">
          <input
            ref={inputRef}
            type="file"
            accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aac,.webm"
            className="hidden"
            aria-label="Load sample file"
            onChange={event => void handleFile(event.target.files?.[0])}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 px-2 h-7 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:border-emerald-500 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Upload size={12} /> Load file
          </button>
          <button
            type="button"
            aria-label={recording ? 'Stop recording' : 'Record from microphone'}
            onClick={recording ? stopRecording : () => void startRecording()}
            className={`inline-flex items-center gap-1 rounded-md border px-2 h-7 text-xs font-medium transition-colors cursor-pointer ${recording ? 'border-red-500 bg-red-500/10 text-red-500' : 'border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:border-emerald-500'}`}
          >
            {recording ? <Square size={12} /> : <Mic size={12} />}
            {recording ? 'Stop' : 'Record'}
          </button>
          {sampleData && (
            <button
              type="button"
              aria-label="Clear sample"
              onClick={clearSample}
              className="inline-flex items-center gap-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 px-2 h-7 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:border-red-500 hover:text-red-500 transition-colors cursor-pointer"
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </div>

      {sampleData ? (
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 p-2.5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 min-w-0 text-neutral-700 dark:text-neutral-200">
              <FileAudio size={13} className="text-emerald-500 shrink-0" />
              <span className="truncate font-medium">{sampleName || 'Loaded sample'}</span>
            </span>
            {sampleDuration > 0 && <span className="font-mono text-neutral-500 dark:text-neutral-400 shrink-0">{sampleDuration.toFixed(2)} s</span>}
          </div>
          <div className="h-14 flex items-center gap-[1px] rounded-md bg-white dark:bg-black/40 border border-neutral-200/70 dark:border-neutral-800/70 px-1 overflow-hidden">
            {peaks.length > 0
              ? peaks.map((peak, index) => (
                <span
                  key={index}
                  className="flex-1 rounded-full bg-emerald-500/75"
                  style={{ height: `${Math.max(4, Math.min(100, peak * 100))}%` }}
                />
              ))
              : <span className="w-full text-center text-[10px] text-neutral-400">Waveform preview</span>}
          </div>
          <audio src={sampleData} controls className="w-full h-8" preload="metadata" />
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 px-3 py-4 text-center text-xs text-neutral-400">
          Load an audio file or record from your microphone to play it across the keyboard.
        </div>
      )}
    </section>
  );
}
