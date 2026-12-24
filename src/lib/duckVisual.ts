import { normalizeSpectrumDb } from './audioAnalysis';

export type DuckOutfit = 'normal' | 'christmas' | 'astronaut';
export type DuckAction = 'idle' | 'bounce' | 'stomp' | 'sway' | 'flap';
export type DuckBand = 'low' | 'mid' | 'high' | 'none';

export interface DuckOutfitDefinition {
  id: DuckOutfit;
  label: string;
  accent: string;
}

export const DUCK_OUTFITS: readonly DuckOutfitDefinition[] = [
  { id: 'normal', label: 'Normal', accent: '#fbbf24' },
  { id: 'christmas', label: 'Christmas', accent: '#ef4444' },
  { id: 'astronaut', label: 'Astronaut', accent: '#60a5fa' },
];

export const DUCK_ACTION_LABELS: Record<DuckAction, string> = {
  idle: 'Chilling',
  bounce: 'Bouncing',
  stomp: 'Stomping',
  sway: 'Swaying',
  flap: 'Flapping',
};

export function normalizeDuckOutfit(value: unknown): DuckOutfit {
  return DUCK_OUTFITS.some(outfit => outfit.id === value) ? value as DuckOutfit : 'normal';
}

export interface DuckAudioFeatures {
  level: number;
  low: number;
  mid: number;
  high: number;
  dominant: DuckBand;
  intensity: number;
}

export interface DuckPose {
  bounce: number;
  sway: number;
  tilt: number;
  scaleX: number;
  scaleY: number;
  wingAngle: number;
  footLiftLeft: number;
  footLiftRight: number;
  headTilt: number;
  pulse: number;
  blink: boolean;
  walkPhase: number;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const finiteOr = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback);

function averageBand(dB: ArrayLike<number>, sampleRate: number, minFrequency: number, maxFrequency: number) {
  if (!dB || dB.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) return 0;
  const binWidth = sampleRate / (dB.length * 2);
  const firstBin = Math.max(1, Math.ceil(minFrequency / binWidth));
  const lastBin = Math.min(dB.length - 1, Math.floor(maxFrequency / binWidth));
  if (lastBin < firstBin) return 0;
  let sum = 0;
  let count = 0;
  for (let bin = firstBin; bin <= lastBin; bin += 1) {
    sum += normalizeSpectrumDb(dB[bin]);
    count += 1;
  }
  return count > 0 ? sum / count : 0;
}

export function analyzeDuckAudio(
  fftDb: ArrayLike<number> | null | undefined,
  waveform: ArrayLike<number> | null | undefined,
  sampleRate: number,
): DuckAudioFeatures {
  const low = averageBand(fftDb ?? new Float32Array(0), sampleRate, 30, 250);
  const mid = averageBand(fftDb ?? new Float32Array(0), sampleRate, 250, 2000);
  const high = averageBand(fftDb ?? new Float32Array(0), sampleRate, 2000, 16000);
  const peak = Math.max(low, mid, high);

  let power = 0;
  if (waveform && waveform.length > 0) {
    for (let i = 0; i < waveform.length; i += 1) {
      const sample = Number.isFinite(waveform[i]) ? waveform[i] : 0;
      power += sample * sample;
    }
  }
  const level = clamp01(Math.sqrt(power / Math.max(1, waveform?.length ?? 0)) * 4);
  const intensity = clamp01(Math.max(peak, level));
  let dominant: DuckBand = 'none';
  if (peak >= 0.06) {
    if (low >= mid && low >= high) dominant = 'low';
    else if (mid >= high) dominant = 'mid';
    else dominant = 'high';
  }

  return { level, low, mid, high, dominant, intensity };
}

export function chooseDuckAction(features: DuckAudioFeatures, playing: boolean): DuckAction {
  if (!playing) return 'idle';
  if (features.dominant === 'none' || features.intensity < 0.08) return 'bounce';
  if (features.dominant === 'low') return 'stomp';
  if (features.dominant === 'mid') return 'sway';
  return 'flap';
}

export function computeDuckPose(
  beat: number,
  action: DuckAction,
  intensity: number,
  elapsedSeconds: number,
  playing: boolean,
): DuckPose {
  const safeBeat = finiteOr(beat, 0);
  const safeElapsed = finiteOr(elapsedSeconds, 0);
  const amp = 0.4 + 0.6 * clamp01(finiteOr(intensity, 0));
  const beatIndex = Math.floor(safeBeat);
  const phase = playing ? safeBeat - beatIndex : 0;
  const pulse = playing ? Math.pow(1 - phase, 2.5) : 0;
  const blinkCycle = ((safeElapsed % 4.2) + 4.2) % 4.2;
  const walkPhase = playing ? safeBeat * Math.PI : safeElapsed * 2.1;

  let bounce = Math.sin(safeElapsed * 2.1) * 2.5;
  let sway = Math.sin(safeElapsed * 1.3) * 1.4;
  let tilt = Math.sin(safeElapsed * 0.9) * 0.03;
  let scaleX = 1;
  let scaleY = 1 + Math.sin(safeElapsed * 2.1) * 0.025;
  let wingAngle = -0.15 + Math.sin(safeElapsed * 2.1) * 0.08;
  let footLiftLeft = 0;
  let footLiftRight = 0;
  let headTilt = 0;

  if (playing) {
    if (action === 'bounce') {
      const wave = Math.sin(Math.PI * phase);
      bounce = -Math.abs(wave) * 12 * amp;
      sway = 0;
      tilt = (beatIndex % 2 === 0 ? 1 : -1) * wave * 0.1 * amp;
      scaleX = 1 - Math.sin(Math.PI * 2 * phase) * 0.035 * amp;
      scaleY = 1 + Math.sin(Math.PI * 2 * phase) * 0.06 * amp;
      wingAngle = -0.35 - wave * 0.45 * amp;
      headTilt = wave * 0.04 * amp;
    } else if (action === 'stomp') {
      const lift = Math.sin(Math.PI * phase);
      const leftBeat = ((beatIndex % 2) + 2) % 2 === 0;
      footLiftLeft = leftBeat ? lift : 0;
      footLiftRight = leftBeat ? 0 : lift;
      bounce = -lift * 3 * amp;
      sway = (leftBeat ? -1 : 1) * lift * 4 * amp;
      tilt = (leftBeat ? -1 : 1) * lift * 0.07 * amp;
      scaleX = 1 + pulse * 0.08 * amp - lift * 0.02;
      scaleY = 1 - pulse * 0.1 * amp + lift * 0.03;
      wingAngle = -0.55 - pulse * 0.25;
      headTilt = (leftBeat ? -1 : 1) * lift * 0.04 * amp;
    } else if (action === 'sway') {
      const swayWave = Math.sin(Math.PI * safeBeat);
      const wave = Math.sin(Math.PI * phase);
      sway = swayWave * 10 * amp;
      tilt = swayWave * 0.16 * amp;
      bounce = Math.abs(wave) * 4 * amp;
      scaleX = 1 + Math.sin(Math.PI * 2 * phase) * 0.025 * amp;
      scaleY = 1 - Math.sin(Math.PI * 2 * phase) * 0.025 * amp;
      wingAngle = -0.5 - swayWave * 0.45 * amp;
      headTilt = -swayWave * 0.06 * amp;
    } else if (action === 'flap') {
      const hop = Math.sin(Math.PI * phase);
      const flapWave = 0.5 + 0.5 * Math.sin(Math.PI * 4 * phase);
      bounce = -hop * 14 * amp;
      sway = 0;
      tilt = Math.sin(Math.PI * safeBeat) * 0.05 * amp;
      scaleX = 1 - hop * 0.04 * amp;
      scaleY = 1 + hop * 0.07 * amp;
      wingAngle = -0.75 - flapWave * 0.75 * amp;
      footLiftLeft = hop;
      footLiftRight = hop;
      headTilt = -hop * 0.08 * amp;
    }
  }

  return {
    bounce,
    sway,
    tilt,
    scaleX,
    scaleY,
    wingAngle,
    footLiftLeft,
    footLiftRight,
    headTilt,
    pulse,
    blink: blinkCycle > 4.06,
    walkPhase,
  };
}
