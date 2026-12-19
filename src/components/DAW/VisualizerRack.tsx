import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import * as Tone from 'tone';
import { Activity, Music, Plus, Radio, X } from 'lucide-react';
import { useDAWStore, type Track, type VisualPluginInstanceData } from '../../store/dawStore';
import { engine } from '../../lib/audioEngine';
import { subscribeFrame } from '../../lib/ticker';
import {
  detectPitch,
  dominantSpectrumBar,
  mergeAnalyserChannels,
  spectrumBars,
} from '../../lib/audioAnalysis';
import {
  activeMidiFromSpans,
  collectTrackNoteSpans,
  detectChord,
  PITCH_CLASS_NAMES,
  type ChordMatch,
} from '../../lib/chordDetection';
import { midiToNoteName } from '../../lib/noteUtils';
import {
  getVisualPlugin,
  listVisualPlugins,
  visualPluginBaseId,
  type VisualPluginDefinition,
} from '../../lib/visualPlugins';
import { Dropdown } from '../ui/Dropdown';
import { Dialog } from '../ui/Dialog';

interface VisualViewProps {
  trackId: string;
  trackName: string;
  accent: string;
  compact: boolean;
}

function prepareCanvas(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const cssWidth = canvas.clientWidth || canvas.parentElement?.clientWidth || 220;
  const cssHeight = canvas.clientHeight || canvas.parentElement?.clientHeight || 80;
  const width = Math.max(1, Math.round(cssWidth * dpr));
  const height = Math.max(1, Math.round(cssHeight * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  return { ctx, width: cssWidth, height: cssHeight };
}

function sampleRateOf() {
  try {
    return Tone.getContext().sampleRate || 48000;
  } catch {
    return 48000;
  }
}

function formatFrequency(frequency: number) {
  return frequency >= 1000 ? `${(frequency / 1000).toFixed(2)} kHz` : `${Math.round(frequency)} Hz`;
}

function VisualIcon({ plugin, size = 11 }: { plugin: VisualPluginDefinition; size?: number }) {
  if (plugin.id === 'spectrum') return <Activity size={size} />;
  if (plugin.id === 'pitch') return <Music size={size} />;
  return <Radio size={size} />;
}

function SpectrumView({ trackId, trackName, accent, compact }: VisualViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const peakDbRef = useRef<HTMLSpanElement>(null);
  const peakFreqRef = useRef<HTMLSpanElement>(null);
  const peaksRef = useRef<number[]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const sampleRate = sampleRateOf();
    const barCount = compact ? 28 : 48;

    const draw = () => {
      const raw = engine.getTrackAnalyser(trackId, 'fft')?.getValue();
      const merged = raw ? mergeAnalyserChannels(raw, 'db') : null;
      const bars = merged && merged.length > 0
        ? spectrumBars(merged, sampleRate, { barCount, minFrequency: 20, maxFrequency: 20000 })
        : [];
      const peaks = peaksRef.current;
      while (peaks.length < bars.length) peaks.push(0);
      peaks.length = bars.length;
      for (let index = 0; index < bars.length; index += 1) {
        const value = bars[index].normalized;
        peaks[index] = value >= peaks[index] ? value : Math.max(value, peaks[index] - 0.012);
      }

      const peak = dominantSpectrumBar(bars, -72);
      if (peakDbRef.current) peakDbRef.current.textContent = peak ? `${peak.db.toFixed(1)} dB` : '—';
      if (peakFreqRef.current) peakFreqRef.current.textContent = peak ? formatFrequency(peak.frequency) : '—';

      const surface = prepareCanvas(canvas);
      if (!surface) return;
      const { ctx, width, height } = surface;
      const labelBand = compact ? 0 : 12;
      const graphHeight = Math.max(1, height - labelBand);
      const ratio = 20000 / 20;
      const logRange = Math.log(ratio);

      if (!compact) {
        ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        for (const frequency of [100, 1000, 10000]) {
          const x = (Math.log(frequency / 20) / logRange) * width;
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, graphHeight);
          ctx.stroke();
          ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
          ctx.fillText(formatFrequency(frequency), Math.min(width - 14, Math.max(14, x)), height - 1);
        }
      }

      if (bars.length === 0) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, graphHeight - 1);
        ctx.lineTo(width, graphHeight - 1);
        ctx.stroke();
        return;
      }

      const barWidth = width / bars.length;
      for (let index = 0; index < bars.length; index += 1) {
        const x = index * barWidth;
        const barHeight = bars[index].normalized * graphHeight;
        const y = graphHeight - barHeight;
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = accent;
        ctx.fillRect(x + 0.4, y, Math.max(1, barWidth - 0.8), barHeight);
        const peakY = graphHeight - peaks[index] * graphHeight;
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(x + 0.4, Math.max(0, peakY - 1), Math.max(1, barWidth - 0.8), 1.5);
      }
      ctx.globalAlpha = 1;
    };

    draw();
    return subscribeFrame(draw);
  }, [accent, compact, trackId, trackName]);

  return (
    <div className="flex flex-col gap-1 min-w-0">
      <div className={`relative w-full overflow-hidden rounded bg-neutral-950 border border-neutral-800 ${compact ? 'h-20' : 'h-40'}`}>
        <canvas
          ref={canvasRef}
          className="w-full h-full block"
          role="img"
          aria-label={`Live spectrum analyzer for ${trackName}`}
        />
      </div>
      <div className="flex items-center justify-between gap-1 px-0.5 text-[9px] font-mono tabular-nums text-neutral-400">
        <span className="flex items-center gap-1 min-w-0">
          <span className="uppercase tracking-wide text-neutral-500">Peak</span>
          <span ref={peakDbRef} data-spectrum-peak className="text-neutral-600 dark:text-neutral-200 truncate">—</span>
        </span>
        <span className="flex items-center gap-1 min-w-0">
          <span className="uppercase tracking-wide text-neutral-500">Freq</span>
          <span ref={peakFreqRef} data-spectrum-frequency className="text-neutral-600 dark:text-neutral-200 truncate">—</span>
        </span>
      </div>
    </div>
  );
}

interface PitchHistoryPoint {
  time: number;
  midi: number;
}

const PITCH_HISTORY_MS = 3200;
const PITCH_HOLD_MS = 650;
const PITCH_DETECT_INTERVAL_MS = 55;

function PitchView({ trackId, trackName, accent, compact }: VisualViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const noteRef = useRef<HTMLSpanElement>(null);
  const frequencyRef = useRef<HTMLSpanElement>(null);
  const centsRef = useRef<HTMLSpanElement>(null);
  const confidenceRef = useRef<HTMLSpanElement>(null);
  const lastDetectRef = useRef(0);
  const lastNoteRef = useRef<{ result: NonNullable<ReturnType<typeof detectPitch>>; at: number } | null>(null);
  const historyRef = useRef<PitchHistoryPoint[]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const sampleRate = sampleRateOf();
    lastDetectRef.current = 0;
    lastNoteRef.current = null;
    historyRef.current = [];

    const noteToY = (midi: number, centerMidi: number, height: number) => {
      const range = 12;
      return height / 2 - ((midi - centerMidi) / range) * (height * 0.86);
    };

    const draw = () => {
      const now = performance.now();
      const raw = engine.getTrackAnalyser(trackId, 'waveform')?.getValue();
      if (raw && now - lastDetectRef.current >= PITCH_DETECT_INTERVAL_MS) {
        lastDetectRef.current = now;
        const merged = mergeAnalyserChannels(raw, 'linear');
        const result = merged.length > 0
          ? detectPitch(merged, sampleRate, { minFrequency: 45, maxFrequency: 2000, minLevel: 0.006 })
          : null;
        if (result) {
          lastNoteRef.current = { result, at: now };
          historyRef.current.push({ time: now, midi: result.midi });
        }
      }

      const history = historyRef.current;
      const cutoff = now - PITCH_HISTORY_MS;
      while (history.length > 0 && history[0].time < cutoff) history.shift();
      const held = lastNoteRef.current;
      const active = held && now - held.at < PITCH_HOLD_MS ? held.result : null;

      if (noteRef.current) noteRef.current.textContent = active ? active.note : '—';
      if (frequencyRef.current) frequencyRef.current.textContent = active ? `${active.frequency.toFixed(1)} Hz` : '—';
      if (centsRef.current) {
        centsRef.current.textContent = active
          ? `${active.cents > 0 ? '+' : ''}${active.cents.toFixed(0)}¢`
          : '—';
      }
      if (confidenceRef.current) confidenceRef.current.textContent = active ? `${Math.round(active.confidence * 100)}%` : '—';

      const surface = prepareCanvas(canvas);
      if (!surface) return;
      const { ctx, width, height } = surface;
      const centerMidi = active?.midi ?? history[history.length - 1]?.midi ?? 60;
      const radius = 6;

      for (let midi = Math.ceil(centerMidi - radius); midi <= Math.floor(centerMidi + radius); midi += 1) {
        const y = noteToY(midi, centerMidi, height);
        ctx.strokeStyle = midi === Math.round(centerMidi)
          ? 'rgba(148, 163, 184, 0.28)'
          : 'rgba(148, 163, 184, 0.12)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
        if (!compact) {
          ctx.fillStyle = 'rgba(148, 163, 184, 0.6)';
          ctx.font = '8px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(PITCH_CLASS_NAMES[((Math.round(midi) % 12) + 12) % 12], 3, y);
        }
      }

      if (history.length > 0) {
        ctx.beginPath();
        history.forEach((point, index) => {
          const x = ((point.time - (now - PITCH_HISTORY_MS)) / PITCH_HISTORY_MS) * width;
          const y = noteToY(point.midi, centerMidi, height);
          if (index === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.6;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.fillStyle = accent;
        for (const point of history) {
          const age = now - point.time;
          if (age > PITCH_HISTORY_MS * 0.45) continue;
          const x = ((point.time - (now - PITCH_HISTORY_MS)) / PITCH_HISTORY_MS) * width;
          const y = noteToY(point.midi, centerMidi, height);
          ctx.beginPath();
          ctx.arc(x, y, 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (active) {
        const y = noteToY(active.midi, centerMidi, height);
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(width - 4, y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      } else if (history.length === 0) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
        ctx.font = '9px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(compact ? 'Play audio…' : 'Play audio to detect pitch', width / 2, height / 2);
      }
    };

    draw();
    return subscribeFrame(draw);
  }, [accent, compact, trackId]);

  return (
    <div className="flex flex-col gap-1 min-w-0">
      <div className={`relative w-full overflow-hidden rounded bg-neutral-950 border border-neutral-800 ${compact ? 'h-20' : 'h-40'}`}>
        <canvas
          ref={canvasRef}
          className="w-full h-full block"
          role="img"
          aria-label={`Pitch detector for ${trackName}`}
        />
      </div>
      <div className="flex items-end justify-between gap-1 px-0.5 min-w-0">
        <span
          ref={noteRef}
          data-pitch-note
          className="text-base leading-none font-bold font-mono tracking-tight"
          style={{ color: accent }}
        >
          —
        </span>
        <div className="flex flex-col items-end text-[9px] leading-tight font-mono tabular-nums text-neutral-400 min-w-0">
          <span ref={frequencyRef} data-pitch-frequency className="truncate">—</span>
          <span className="truncate">
            <span ref={centsRef} data-pitch-cents>—</span>
            <span className="mx-0.5 text-neutral-600">·</span>
            <span ref={confidenceRef} data-pitch-confidence>—</span>
          </span>
        </div>
      </div>
    </div>
  );
}

function ChordView({ trackId, trackType, accent, compact }: VisualViewProps & { trackType: Track['type'] }) {
  const clips = useDAWStore(state => state.clips);
  const activeArrangementId = useDAWStore(state => state.activeArrangementId);
  const swing = useDAWStore(state => state.swing);
  const spans = useMemo(
    () => trackType === 'midi' ? collectTrackNoteSpans(clips, trackId, activeArrangementId, swing) : [],
    [clips, trackId, activeArrangementId, swing, trackType],
  );
  const [display, setDisplay] = useState<{ chord: ChordMatch | null; notes: number[] }>({ chord: null, notes: [] });
  const lastKeyRef = useRef('');

  useEffect(() => {
    if (trackType !== 'midi') {
      lastKeyRef.current = '';
      setDisplay({ chord: null, notes: [] });
      return;
    }
    const update = () => {
      const beat = Tone.Transport.ticks / (Tone.Transport.PPQ || 192);
      const notes = activeMidiFromSpans(spans, beat);
      const chord = detectChord(notes);
      const key = `${chord?.symbol ?? ''}|${chord?.name ?? ''}|${chord?.inversion ?? ''}|${notes.join(',')}`;
      if (key !== lastKeyRef.current) {
        lastKeyRef.current = key;
        setDisplay({ chord, notes });
      }
    };
    update();
    return subscribeFrame(update);
  }, [spans, trackType]);

  if (trackType !== 'midi') {
    return (
      <div className="h-20 flex items-center justify-center text-[10px] text-neutral-400 italic">
        MIDI tracks only
      </div>
    );
  }

  const activeNoteNames = Array.from(new Set(display.notes.map(midiToNoteName)));
  const activePitchClasses: number[] = display.chord?.pitchClasses ?? Array.from(new Set<number>(display.notes.map(midi => ((Math.round(midi) % 12) + 12) % 12))).sort((a, b) => a - b);
  const noteSummary = activeNoteNames.length === 0
    ? 'No active notes'
    : `${activeNoteNames.length === 1 ? 'Single note' : 'Notes'} · ${activeNoteNames.join(' ')}`;

  return (
    <div className="flex flex-col gap-1 min-w-0" data-chord-view>
      <div className="flex items-baseline justify-between gap-1 min-w-0">
        <span
          data-chord-symbol
          className={`font-bold font-mono leading-none tracking-tight truncate ${compact ? 'text-lg' : 'text-2xl'}`}
          style={{ color: accent }}
        >
          {display.chord?.symbol ?? '—'}
        </span>
        {display.chord && (
          <span className="text-[8px] uppercase tracking-wider text-neutral-400 truncate">
            {display.chord.quality}
          </span>
        )}
      </div>
      <div className="text-[9px] text-neutral-400 truncate min-h-[12px]" data-chord-name>
        {display.chord ? display.chord.name : noteSummary}
      </div>
      <div className="flex flex-wrap gap-1 min-h-[14px]" data-chord-notes>
        {activePitchClasses.map(pitchClass => (
          <span
            key={pitchClass}
            className="rounded px-1 py-0.5 text-[8px] font-mono leading-none bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300"
          >
            {PITCH_CLASS_NAMES[pitchClass]}
          </span>
        ))}
      </div>
    </div>
  );
}

function VisualBody({ plugin, track, compact }: { plugin: VisualPluginDefinition; track: Track; compact: boolean }) {
  const props: VisualViewProps = {
    trackId: track.id,
    trackName: track.name || 'Track',
    accent: plugin.accent,
    compact,
  };
  if (plugin.id === 'spectrum') return <SpectrumView {...props} />;
  if (plugin.id === 'pitch') return <PitchView {...props} />;
  if (plugin.id === 'chord') return <ChordView {...props} trackType={track.type} />;
  return <div className="h-20 flex items-center justify-center text-[10px] text-neutral-400 italic">Unsupported visual plugin</div>;
}

function VisualCard({
  instance,
  track,
  compact,
  onRemove,
}: {
  instance: VisualPluginInstanceData;
  track: Track;
  compact: boolean;
  onRemove: (instanceId: string) => void;
  key?: React.Key;
}) {
  const plugin = getVisualPlugin(instance.pluginId);
  return (
    <div
      data-visual-plugin={instance.id}
      data-visual-kind={plugin?.id ?? visualPluginBaseId(instance.pluginId)}
      className="rounded-lg border border-neutral-300 dark:border-neutral-800 bg-neutral-100/70 dark:bg-neutral-900/70 overflow-hidden min-w-0"
    >
      <div className="flex items-center gap-1 px-1.5 py-1 border-b border-neutral-200 dark:border-neutral-800 min-w-0">
        <span className="shrink-0" style={{ color: plugin?.accent ?? '#94a3b8' }}>
          {plugin ? <VisualIcon plugin={plugin} /> : <Activity size={11} />}
        </span>
        <span className="flex-1 min-w-0 truncate text-[10px] font-semibold text-neutral-700 dark:text-neutral-200">
          {plugin?.name ?? `Missing plugin: ${instance.pluginId}`}
        </span>
        <button
          type="button"
          aria-label={`Remove ${plugin?.name ?? instance.pluginId} from ${track.name || 'track'}`}
          title="Remove visual plugin"
          onClick={(event) => {
            event.stopPropagation();
            onRemove(instance.id);
          }}
          className="shrink-0 text-neutral-400 hover:text-red-500 transition-colors"
        >
          <X size={10} />
        </button>
      </div>
      <div className="p-1.5">
        {plugin
          ? <VisualBody plugin={plugin} track={track} compact={compact} />
          : <div className="h-16 flex items-center justify-center text-[10px] text-amber-500 italic">Visual plugin unavailable</div>}
      </div>
    </div>
  );
}

export function VisualizerRack({ track, compact = true }: { track: Track; compact?: boolean }) {
  const addVisualPlugin = useDAWStore(state => state.addVisualPlugin);
  const removeVisualPlugin = useDAWStore(state => state.removeVisualPlugin);
  const instances = track.visualPlugins ?? [];
  const available = listVisualPlugins(track.type).filter(plugin => !instances.some(
    instance => visualPluginBaseId(instance.pluginId) === plugin.id,
  ));

  return (
    <div
      className="flex flex-col gap-1.5 w-full min-w-0"
      data-visualizer-rack={track.id}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex items-center justify-between">
        <span className="text-[9px] font-bold uppercase tracking-wider text-neutral-400">Visuals</span>
        <Dropdown
          options={available.map(plugin => ({ value: plugin.id, label: plugin.name }))}
          value=""
          disabled={available.length === 0}
          onChange={value => {
            if (typeof value === 'string' && value) addVisualPlugin(track.id, value);
          }}
          align="right"
          ariaLabel={`Add visual plugin to ${track.name || 'track'}`}
          triggerClassName={`flex items-center justify-center w-4 h-4 rounded text-neutral-400 hover:text-emerald-500 hover:bg-neutral-300 dark:hover:bg-neutral-700 transition-colors cursor-pointer ${available.length === 0 ? 'opacity-30 pointer-events-none' : ''}`}
          trigger={<Plus size={11} />}
        />
      </div>
      {instances.length === 0 && (
        <span className="text-[9px] text-neutral-400 italic">No visuals</span>
      )}
      {instances.length > 0 && (
        <div className={compact ? 'flex flex-col gap-1.5' : 'grid grid-cols-1 md:grid-cols-2 gap-3'}>
          {instances.map(instance => (
            <VisualCard
              key={instance.id}
              instance={instance}
              track={track}
              compact={compact}
              onRemove={instanceId => removeVisualPlugin(track.id, instanceId)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function TrackVisualizerDialog({ track, onClose }: { track: Track; onClose: () => void }) {
  const titleId = useId();
  return (
    <Dialog
      isOpen
      onClose={onClose}
      labelledBy={titleId}
      overlayClassName="z-[100] bg-black/60 backdrop-blur-sm"
      className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-hidden flex flex-col"
    >
      <div className="flex items-center justify-between px-5 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/50">
        <h2 id={titleId} className="text-sm font-bold text-neutral-800 dark:text-neutral-100 flex items-center gap-2">
          <Activity size={16} className="text-emerald-500" />
          Visual plugins — {track.name || 'Track'}
        </h2>
        <button
          type="button"
          aria-label="Close visual plugins"
          onClick={onClose}
          className="text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200 transition-colors"
        >
          <X size={16} />
        </button>
      </div>
      <div className="p-5 overflow-y-auto custom-scrollbar flex flex-col gap-4">
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Attach live analysis plugins to this track: spectrum analysis for mixing, pitch detection for audio, and chord detection for MIDI tracks.
        </p>
        <VisualizerRack track={track} compact={false} />
      </div>
    </Dialog>
  );
}
