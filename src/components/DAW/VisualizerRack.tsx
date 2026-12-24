import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as Tone from 'tone';
import { Activity, Bird, GripHorizontal, Music, Pin, PinOff, Radio, X } from 'lucide-react';
import { useDAWStore, type EffectInstanceData, type EffectTarget, type TrackType, type VisualWindowState } from '../../store/dawStore';
import { engine } from '../../lib/audioEngine';
import { subscribeFrame } from '../../lib/ticker';
import { startPointerDrag } from '../../lib/pointerDrag';
import {
  VISUAL_WINDOW_WIDTH,
  clampVisualWindowPosition,
  visualWindowZIndex,
} from '../../lib/visualWindowLayout';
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
  type VisualPluginDefinition,
} from '../../lib/visualPlugins';
import { DuckView } from './DuckView';

interface VisualViewProps {
  target: EffectTarget;
  targetName: string;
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
  if (plugin.id === 'duck') return <Bird size={size} />;
  return <Radio size={size} />;
}

function SpectrumView({ target, targetName, accent, compact }: VisualViewProps) {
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
      const raw = engine.getAnalyser(target, 'fft')?.getValue();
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
  }, [accent, compact, target, targetName]);

  return (
    <div className="flex flex-col gap-1 min-w-0">
      <div className={`relative w-full overflow-hidden rounded bg-neutral-950 border border-neutral-800 ${compact ? 'h-20' : 'h-40'}`}>
        <canvas
          ref={canvasRef}
          className="w-full h-full block"
          role="img"
          aria-label={`Live spectrum analyzer for ${targetName}`}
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

function PitchView({ target, targetName, accent, compact }: VisualViewProps) {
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
      const raw = engine.getAnalyser(target, 'waveform')?.getValue();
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
  }, [accent, compact, target, targetName]);

  return (
    <div className="flex flex-col gap-1 min-w-0">
      <div className={`relative w-full overflow-hidden rounded bg-neutral-950 border border-neutral-800 ${compact ? 'h-20' : 'h-40'}`}>
        <canvas
          ref={canvasRef}
          className="w-full h-full block"
          role="img"
          aria-label={`Pitch detector for ${targetName}`}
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

function ChordView({ target, trackType, accent, compact }: VisualViewProps & { trackType: TrackType }) {
  const trackId = target.kind === 'track' ? target.id : null;
  const clips = useDAWStore(state => state.clips);
  const activeArrangementId = useDAWStore(state => state.activeArrangementId);
  const swing = useDAWStore(state => state.swing);
  const midiEnabled = trackId !== null && trackType === 'midi';
  const spans = useMemo(
    () => trackId !== null && trackType === 'midi'
      ? collectTrackNoteSpans(clips, trackId, activeArrangementId, swing)
      : [],
    [clips, trackId, trackType, activeArrangementId, swing],
  );
  const [display, setDisplay] = useState<{ chord: ChordMatch | null; notes: number[] }>({ chord: null, notes: [] });
  const lastKeyRef = useRef('');

  useEffect(() => {
    if (!midiEnabled) {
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
  }, [midiEnabled, spans]);

  if (!midiEnabled) {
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

function VisualBody({
  plugin,
  target,
  targetName,
  trackType,
  effect,
  compact,
}: {
  plugin: VisualPluginDefinition;
  target: EffectTarget;
  targetName: string;
  trackType?: TrackType;
  effect: EffectInstanceData;
  compact: boolean;
}) {
  const props: VisualViewProps = {
    target,
    targetName,
    accent: plugin.accent,
    compact,
  };
  if (plugin.id === 'spectrum') return <SpectrumView {...props} />;
  if (plugin.id === 'pitch') return <PitchView {...props} />;
  if (plugin.id === 'chord') return <ChordView {...props} trackType={trackType ?? 'audio'} />;
  if (plugin.id === 'duck') return <DuckView {...props} effect={effect} />;
  return <div className="h-20 flex items-center justify-center text-[10px] text-neutral-400 italic">Unsupported visual plugin</div>;
}

function VisualWindow({
  windowState,
  target,
  targetName,
  trackType,
  effect,
  plugin,
}: {
  windowState: VisualWindowState;
  target: EffectTarget;
  targetName: string;
  trackType?: TrackType;
  effect: EffectInstanceData;
  plugin: VisualPluginDefinition;
  key?: React.Key;
}) {
  const titleId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const closeVisualWindow = useDAWStore(state => state.closeVisualWindow);
  const setVisualWindowPinned = useDAWStore(state => state.setVisualWindowPinned);
  const setVisualWindowPosition = useDAWStore(state => state.setVisualWindowPosition);
  const focusVisualWindow = useDAWStore(state => state.focusVisualWindow);
  const effectId = effect.id;
  const viewport = typeof window === 'undefined'
    ? { width: 1280, height: 800 }
    : { width: window.innerWidth, height: window.innerHeight };
  const position = clampVisualWindowPosition(
    windowState.x,
    windowState.y,
    viewport.width,
    viewport.height,
  );
  const zIndex = visualWindowZIndex(windowState.pinned, windowState.order);
  const targetId = target.kind === 'master' ? 'master' : target.id;

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button,input,select,textarea,a')) return;
    event.preventDefault();
    focusVisualWindow(effectId);
    const rect = containerRef.current?.getBoundingClientRect();
    const startLeft = rect?.left ?? position.x;
    const startTop = rect?.top ?? position.y;
    const width = rect?.width ?? VISUAL_WINDOW_WIDTH;
    startPointerDrag({
      startX: event.clientX,
      startY: event.clientY,
      pointerId: event.pointerId,
      threshold: 2,
      onMove: ({ dx, dy }) => {
        const next = clampVisualWindowPosition(
          startLeft + dx,
          startTop + dy,
          window.innerWidth,
          window.innerHeight,
          width,
        );
        setVisualWindowPosition(effectId, next.x, next.y);
      },
      onCancel: () => {
        setVisualWindowPosition(effectId, startLeft, startTop);
      },
    });
  };

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-visual-window={effect.id}
      data-visual-plugin={effect.id}
      data-visual-kind={plugin.id}
      data-visual-target-kind={target.kind}
      data-visual-target-id={targetId}
      data-visual-track={target.kind === 'track' ? target.id : undefined}
      data-pinned={String(windowState.pinned)}
      onPointerDown={() => focusVisualWindow(effectId)}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      style={{ left: position.x, top: position.y, width: VISUAL_WINDOW_WIDTH, zIndex }}
      className={`fixed pointer-events-auto max-w-[calc(100vw-16px)] rounded-xl border bg-white dark:bg-neutral-900 shadow-2xl overflow-hidden flex flex-col ${
        windowState.pinned
          ? 'border-emerald-500/70 ring-1 ring-emerald-500/30'
          : 'border-neutral-300 dark:border-neutral-700'
      }`}
    >
      <div
        data-visual-window-drag-handle
        onPointerDown={startDrag}
        className="flex items-center gap-1.5 px-2.5 py-2 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-800/70 cursor-move select-none touch-none"
      >
        <GripHorizontal size={12} className="text-neutral-400 shrink-0" />
        <span className="shrink-0" style={{ color: plugin.accent }}>
          <VisualIcon plugin={plugin} size={12} />
        </span>
        <div className="flex-1 min-w-0 flex flex-col">
          <span id={titleId} className="text-[11px] font-semibold leading-tight truncate text-neutral-800 dark:text-neutral-100">
            {plugin.name}
          </span>
          <span className="text-[9px] leading-tight truncate text-neutral-500 dark:text-neutral-400">
            {targetName}{effect.bypass ? ' · Bypassed' : ''}
          </span>
        </div>
        {windowState.pinned && (
          <span className="shrink-0 rounded px-1 py-0.5 text-[8px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            Top
          </span>
        )}
        <button
          type="button"
          aria-label={windowState.pinned ? `Unpin ${plugin.name} window` : `Pin ${plugin.name} window`}
          aria-pressed={windowState.pinned}
          title={windowState.pinned ? 'Unpin window' : 'Pin window on top'}
          onClick={event => {
            event.stopPropagation();
            setVisualWindowPinned(effectId, !windowState.pinned);
          }}
          className={`shrink-0 p-1 rounded transition-colors ${
            windowState.pinned
              ? 'text-emerald-500 hover:bg-emerald-500/10'
              : 'text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700'
          }`}
        >
          {windowState.pinned ? <Pin size={12} /> : <PinOff size={12} />}
        </button>
        <button
          type="button"
          aria-label={`Close ${plugin.name} window`}
          title="Close window (insert stays in rack)"
          onClick={event => {
            event.stopPropagation();
            closeVisualWindow(effectId);
          }}
          className="shrink-0 p-1 rounded text-neutral-400 hover:text-red-500 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
        >
          <X size={13} />
        </button>
      </div>
      <div className={`p-2.5 ${effect.bypass ? 'opacity-50' : ''}`} data-visual-window-body>
        <VisualBody
          plugin={plugin}
          target={target}
          targetName={targetName}
          trackType={trackType}
          effect={effect}
          compact={false}
        />
      </div>
    </div>
  );
}

export function VisualPluginWindowHost() {
  const visualWindows = useDAWStore(state => state.visualWindows);
  const tracks = useDAWStore(state => state.tracks);
  const buses = useDAWStore(state => state.buses);
  const masterInserts = useDAWStore(state => state.masterInserts);

  // Clicking away from the floating windows (or leaving the app) minimizes every
  // unpinned window; pinned ("Top") windows stay visible.
  useEffect(() => {
    const minimize = () => useDAWStore.getState().minimizeUnpinnedVisualWindows();
    const onPointerDown = (event: PointerEvent) => {
      const el = event.target as Element | null;
      if (!el || typeof el.closest !== 'function') return;
      if (el.closest('[data-visual-window]')) return;
      if (el.closest('[data-visual-window-toggle]')) return;
      if (el.closest('[data-add-insert]')) return;
      if (el.closest('[role="dialog"]')) return;
      minimize();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', minimize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', minimize);
    };
  }, []);

  if (typeof document === 'undefined') return null;
  const openWindows = Object.values(visualWindows).filter(window => window.open);
  if (openWindows.length === 0) return null;

  return createPortal(
    <>
      {openWindows.map(windowState => {
        const target = windowState.target;
        let effects: EffectInstanceData[] | undefined;
        let targetName = '';
        let trackType: TrackType | undefined;
        if (target.kind === 'track') {
          const track = tracks.find(candidate => candidate.id === target.id);
          if (!track) return null;
          effects = track.insertEffects;
          targetName = track.name || 'Track';
          trackType = track.type;
        } else if (target.kind === 'bus') {
          const bus = buses.find(candidate => candidate.id === target.id);
          if (!bus) return null;
          effects = bus.insertEffects;
          targetName = bus.name || 'Bus';
        } else {
          effects = masterInserts;
          targetName = 'Master';
        }
        const effect = effects?.find(candidate => candidate.id === windowState.effectId);
        if (!effect) return null;
        const plugin = getVisualPlugin(effect.pluginId);
        if (!plugin) return null;
        return (
          <VisualWindow
            key={windowState.effectId}
            windowState={windowState}
            target={target}
            targetName={targetName}
            trackType={trackType}
            effect={effect}
            plugin={plugin}
          />
        );
      })}
    </>,
    document.body,
  );
}
