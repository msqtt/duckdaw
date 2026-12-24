import { useEffect, useRef } from 'react';
import * as Tone from 'tone';
import { useDAWStore, type EffectInstanceData, type EffectTarget } from '../../store/dawStore';
import { engine } from '../../lib/audioEngine';
import { subscribeFrame } from '../../lib/ticker';
import { mergeAnalyserChannels } from '../../lib/audioAnalysis';
import {
  analyzeDuckAudio,
  chooseDuckAction,
  computeDuckPose,
  DUCK_ACTION_LABELS,
  DUCK_OUTFITS,
  normalizeDuckOutfit,
  type DuckAction,
  type DuckOutfit,
} from '../../lib/duckVisual';
import { createDuckScene, type DuckSceneHandle } from '../../lib/duckScene';

interface DuckViewProps {
  target: EffectTarget;
  targetName: string;
  accent: string;
  compact: boolean;
  effect: EffectInstanceData;
}

function sampleRateOf() {
  try {
    return Tone.getContext().sampleRate || 48000;
  } catch {
    return 48000;
  }
}

export function DuckView({ target, targetName, accent, compact, effect }: DuckViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<DuckSceneHandle | null>(null);
  const actionRef = useRef<HTMLSpanElement>(null);
  const bpmRef = useRef<HTMLSpanElement>(null);
  const updateEffect = useDAWStore(state => state.updateEffect);
  const beatsPerBar = useDAWStore(state => Math.max(1, Math.min(12, Math.round(state.timeSignature[0] || 4))));
  const outfit = normalizeDuckOutfit(effect.params?.outfit);
  const outfitRef = useRef<DuckOutfit>(outfit);
  outfitRef.current = outfit;
  const outfitLabel = DUCK_OUTFITS.find(option => option.id === outfit)?.label ?? 'Normal';

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const scene = createDuckScene({ canvas, width: rect.width || 300, height: rect.height || 170 });
    sceneRef.current = scene;

    const resizeObserver = new ResizeObserver(entries => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) scene.resize(width, height);
      }
    });
    resizeObserver.observe(container);

    const sampleRate = sampleRateOf();
    let lastBeatIndex = -1;
    let wasPlaying = false;
    let currentAction: DuckAction = 'idle';

    const draw = () => {
      const now = performance.now();
      const fftRaw = engine.getAnalyser(target, 'fft')?.getValue();
      const fft = fftRaw ? mergeAnalyserChannels(fftRaw, 'db') : null;
      const waveRaw = engine.getAnalyser(target, 'waveform')?.getValue();
      const wave = waveRaw ? mergeAnalyserChannels(waveRaw, 'linear') : null;
      const features = analyzeDuckAudio(fft, wave, sampleRate);
      const rawBpm = Number(Tone.Transport.bpm?.value);
      const bpm = Number.isFinite(rawBpm) && rawBpm > 0 ? rawBpm : 120;
      const ppq = Tone.Transport.PPQ || 192;
      const beat = Tone.Transport.ticks / ppq;
      const playing = Tone.Transport.state === 'started';
      const beatIndex = Math.floor(beat);

      if (!playing) {
        currentAction = 'idle';
        lastBeatIndex = -1;
      } else if (!wasPlaying || beatIndex !== lastBeatIndex) {
        lastBeatIndex = beatIndex;
        currentAction = chooseDuckAction(features, true);
      }
      wasPlaying = playing;

      const pose = computeDuckPose(beat, currentAction, features.intensity, now / 1000, playing);
      const actionLabel = DUCK_ACTION_LABELS[currentAction];
      if (actionRef.current && actionRef.current.textContent !== actionLabel) {
        actionRef.current.textContent = actionLabel;
      }
      const bpmLabel = String(Math.round(bpm));
      if (bpmRef.current && bpmRef.current.textContent !== bpmLabel) {
        bpmRef.current.textContent = bpmLabel;
      }

      scene.update(outfitRef.current, pose, currentAction, playing, now / 1000);
    };

    draw();
    const unsubscribe = subscribeFrame(draw);

    return () => {
      unsubscribe();
      resizeObserver.disconnect();
      scene.dispose();
      sceneRef.current = null;
    };
  }, [accent, beatsPerBar, target]);

  const setOutfit = (next: DuckOutfit) => {
    if (next === outfit) return;
    updateEffect(target, effect.id, {
      params: { ...effect.params, outfit: next },
    });
  };

  return (
    <div className="flex flex-col gap-1.5 min-w-0" data-duck-view data-duck-outfit={outfit}>
      <div
        ref={containerRef}
        className={`relative w-full overflow-hidden rounded-lg bg-neutral-950 border border-neutral-800 ${compact ? 'h-20' : 'aspect-video'}`}
      >
        <canvas
          ref={canvasRef}
          className="w-full h-full block cursor-grab active:cursor-grabbing"
          role="img"
          title="Drag to orbit, scroll or pinch to zoom, double-click to reset. Your view is saved as the default."
          aria-label={`Animated dancing duck for ${targetName} wearing the ${outfitLabel} outfit. Drag to orbit, scroll or pinch to zoom, double-click to reset.`}
        />
      </div>
      <div className="flex items-center justify-between gap-1 px-0.5 text-[9px] font-mono tabular-nums text-neutral-400">
        <span className="flex items-center gap-1 min-w-0">
          <span className="uppercase tracking-wide text-neutral-500">Duck</span>
          <span ref={actionRef} data-duck-action className="text-neutral-600 dark:text-neutral-200 truncate">
            Chilling
          </span>
        </span>
        <span className="flex items-center gap-1 shrink-0">
          <span className="uppercase tracking-wide text-neutral-500">BPM</span>
          <span ref={bpmRef} data-duck-bpm className="text-neutral-600 dark:text-neutral-200">
            120
          </span>
        </span>
      </div>
      <div className="flex gap-1" role="group" aria-label="Duck outfit">
        {DUCK_OUTFITS.map(option => {
          const active = option.id === outfit;
          return (
            <button
              key={option.id}
              type="button"
              data-duck-outfit-option={option.id}
              aria-pressed={active}
              title={`${option.label} outfit`}
              onClick={() => setOutfit(option.id)}
              className={`flex-1 flex items-center justify-center gap-1 rounded border px-1 py-0.5 text-[9px] font-medium transition-colors ${
                active
                  ? 'border-transparent'
                  : 'border-neutral-300 dark:border-neutral-700 text-neutral-500 hover:border-neutral-400 dark:hover:border-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-200'
              }`}
              style={active
                ? { backgroundColor: option.accent, color: option.id === 'normal' ? '#1f2937' : '#ffffff' }
                : undefined}
            >
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: active ? 'rgba(255,255,255,0.72)' : option.accent }}
              />
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}