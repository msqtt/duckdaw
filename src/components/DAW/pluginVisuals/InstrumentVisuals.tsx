import type { ReactNode } from 'react';
import type { EnvConfig } from '../../../store/dawStore';
import type { ParamValues } from '../../../lib/plugins/types';
import {
  bitcrushSample,
  clamp,
  distortionSample,
  lfoCycles,
  formatHz,
  formatPercent,
  formatSeconds,
  numericParam,
  pointsToPath,
  stringParam,
  waveSample,
  waveformPath,
  type VisualPoint,
  type WaveKind,
} from '../../../lib/pluginVisualMath';
import { MiniEnvelope, SvgGrid, VisualShell } from './VisualShell';

export interface InstrumentVisualProps {
  pluginId: string;
  params: ParamValues;
  env?: EnvConfig;
}

const FALLBACK_ENV: EnvConfig = { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.5 };
const WIDTH = 480;
const HEIGHT = 150;

const LFO_LABELS: Record<string, string> = {
  '2n': '1/2', '4n': '1/4', '8n': '1/8', '8t': '1/8T', '16n': '1/16', '16t': '1/16T', '32n': '1/32',
};

const OSC_LABELS: Record<string, string> = {
  sine: 'Sine', triangle: 'Triangle', square: 'Square', fatsquare: 'Fat Square',
  sawtooth: 'Saw', fatsawtooth: 'Fat Saw',
};

function waveKind(value: string): WaveKind {
  if (value === 'sine' || value === 'triangle') return value;
  if (value === 'square' || value === 'fatsquare') return 'square';
  return 'sawtooth';
}

function oscLabel(value: string): string {
  return OSC_LABELS[value] ?? value;
}

function Canvas({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 480 150" className="h-full w-full select-none" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {children}
    </svg>
  );
}

function shapedWavePath(options: {
  kind: WaveKind;
  cycles: number;
  amplitude?: number;
  drive?: number;
  crush?: number;
  padding?: number;
  samples?: number;
  phase?: number;
  yOffset?: number;
  yScale?: number;
}): string {
  const {
    kind, cycles, amplitude = 0.72, drive = 0, crush = 0,
    padding = 18, samples = 200, phase = 0, yOffset = 0, yScale = 1,
  } = options;
  const innerWidth = WIDTH - padding * 2;
  const halfHeight = ((HEIGHT - padding * 2) / 2) * yScale;
  const points: VisualPoint[] = [];
  for (let index = 0; index <= samples; index += 1) {
    const progress = index / samples;
    let value = waveSample(kind, progress * cycles + phase) * amplitude;
    if (crush >= 1) value = bitcrushSample(value, crush);
    value = distortionSample(value, drive);
    points.push([
      padding + progress * innerWidth,
      HEIGHT / 2 - clamp(value, -1, 1) * halfHeight + yOffset,
    ]);
  }
  return pointsToPath(points);
}

function stackedWavePaths(options: {
  kind: WaveKind;
  voices: number;
  cycles?: number;
  amplitude?: number;
  drive?: number;
  crush?: number;
  yOffset?: number;
  spreadStep?: number;
  detuneStep?: number;
}): string[] {
  const {
    kind, voices, cycles = 2, amplitude = 0.45, drive = 0, crush = 0,
    yOffset = 0, spreadStep = 5, detuneStep = 0.04,
  } = options;
  const count = clamp(Math.round(voices), 1, 9);
  const middle = (count - 1) / 2;
  return Array.from({ length: count }, (_, index) => shapedWavePath({
    kind,
    cycles: cycles + (index - middle) * detuneStep,
    amplitude,
    drive,
    crush,
    phase: index * 0.07,
    yOffset: yOffset + (index - middle) * spreadStep * 1.4,
    samples: 160,
  }));
}

function GlowStroke({ d, accent, width = 2.4, opacity = 1 }: { d: string; accent: string; width?: number; opacity?: number }) {
  return (
    <>
      <path d={d} fill="none" stroke={accent} strokeWidth={width * 3.2} strokeOpacity={0.1 * opacity} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke={accent} strokeWidth={width} strokeOpacity={opacity} strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
}

function PianoVisual({ env }: { env: EnvConfig }) {
  const accent = '#f59e0b';
  const whiteCount = 14;
  const margin = 18;
  const totalWidth = 444;
  const keyGap = 1;
  const keyWidth = totalWidth / whiteCount;
  const keyTop = 106;
  const keyHeight = 34;
  const activeWhite = new Set([2, 5, 7, 9, 12]);
  const blackAfter = new Set([0, 1, 3, 4, 5, 7, 8, 10, 11, 12]);
  const stringBars = Array.from({ length: 8 }, (_, index) => {
    const height = 20 + 58 / (index * 0.55 + 1);
    const opacity = 0.22 + env.sustain * 0.55 / (index * 0.18 + 1);
    return (
      <rect
        key={index}
        x={46 + index * 35}
        y={96 - height}
        width={7}
        height={height}
        rx={3.5}
        fill={accent}
        fillOpacity={opacity}
      />
    );
  });
  const triangle = waveformPath('triangle', 3, 310, 80, 4, 120, 0.38);
  return (
    <VisualShell
      pluginId="piano"
      title="Piano"
      subtitle="Triangle · Poly keys"
      accent={accent}
      metrics={[
        { label: 'Osc', value: 'Triangle' },
        { label: 'Voicing', value: 'Poly' },
        { label: 'Sustain', value: formatPercent(env.sustain) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={3} />
        <text x={16} y={18} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">HARMONICS</text>
        <g transform="translate(78 20)">
          <path d={triangle} fill="none" stroke={accent} strokeOpacity={0.25} strokeWidth={1.4} strokeDasharray="3 4" />
        </g>
        {stringBars}
        <line x1={34} y1={98} x2={404} y2={98} stroke="currentColor" strokeOpacity={0.16} />
        {Array.from({ length: whiteCount }, (_, index) => {
          const x = margin + index * keyWidth;
          const active = activeWhite.has(index);
          return (
            <rect
              key={`w${index}`}
              x={x}
              y={keyTop}
              width={keyWidth - keyGap}
              height={keyHeight}
              rx={2}
              fill={active ? accent : '#f8fafc'}
              stroke="#94a3b8"
              strokeOpacity={0.45}
              strokeWidth={0.6}
            />
          );
        })}
        {[...blackAfter].map(index => {
          const x = margin + (index + 0.66) * keyWidth;
          return (
            <rect
              key={`b${index}`}
              x={x}
              y={keyTop}
              width={keyWidth * 0.64}
              height={keyHeight * 0.6}
              rx={2}
              fill="#0f172a"
              stroke="#475569"
              strokeWidth={0.6}
            />
          );
        })}
        <MiniEnvelope env={env} accent={accent} x={332} y={18} />
      </Canvas>
    </VisualShell>
  );
}

function SynthVisual({ env }: { env: EnvConfig }) {
  const accent = '#10b981';
  const square = waveformPath('square', 2.5, WIDTH, HEIGHT, 16, 260, 0.72);
  const ghost = waveformPath('square', 2.5, WIDTH, HEIGHT, 16, 260, 0.72);
  return (
    <VisualShell
      pluginId="synth"
      title="Synth"
      subtitle="Square · Poly"
      accent={accent}
      metrics={[
        { label: 'Osc', value: 'Square' },
        { label: 'Voicing', value: 'Poly' },
        { label: 'Release', value: formatSeconds(env.release) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <g transform="translate(0 7)" opacity={0.16}>
          <path d={ghost} fill="none" stroke={accent} strokeWidth={2} />
        </g>
        <GlowStroke d={square} accent={accent} width={2.4} opacity={0.95} />
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function BassVisual({ env }: { env: EnvConfig }) {
  const accent = '#f97316';
  const saw = waveformPath('sawtooth', 2, WIDTH, HEIGHT, 18, 180, 0.68);
  const sub = waveformPath('sine', 1, WIDTH, HEIGHT, 88, 100, 0.3);
  return (
    <VisualShell
      pluginId="bass"
      title="Bass"
      subtitle="Mono saw · Low-end"
      accent={accent}
      metrics={[
        { label: 'Osc', value: 'Sawtooth' },
        { label: 'Voicing', value: 'Mono' },
        { label: 'Release', value: formatSeconds(env.release) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <g transform="translate(0 28)" opacity={0.35}>
          <path d={sub} fill="none" stroke={accent} strokeWidth={1.8} strokeDasharray="4 4" />
        </g>
        <GlowStroke d={saw} accent={accent} width={2.6} opacity={0.95} />
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">FUNDAMENTAL</text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function DrumVisual() {
  const accent = '#ef4444';
  const rows: { label: string; steps: number[] }[] = [
    { label: 'KICK', steps: [1, 0, 0, 0, 0.9, 0, 0, 0, 1, 0, 0, 0, 0.9, 0, 0.4, 0] },
    { label: 'SNARE', steps: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0.55] },
    { label: 'HAT', steps: [0.6, 0, 0.45, 0, 0.6, 0, 0.8, 0, 0.6, 0, 0.45, 0, 0.6, 0, 0.75, 0.4] },
    { label: 'CLAP', steps: [0, 0, 0, 0, 0, 0, 0.8, 0, 0, 0, 0, 0, 0, 0, 0.75, 0] },
  ];
  const xStart = 52;
  const cellWidth = 24.2;
  const cellHeight = 21;
  const yStart = 21;
  return (
    <VisualShell
      pluginId="drum"
      title="Drum Kit"
      subtitle="4 pads · 16-step"
      accent={accent}
      metrics={[
        { label: 'Kit', value: '4 voices' },
        { label: 'Pattern', value: '16-step' },
        { label: 'Grid', value: '1/16' },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={16} horizontal={4} />
        {[0, 4, 8, 12].map(step => (
          <line
            key={step}
            x1={xStart + step * cellWidth - 2}
            y1={10}
            x2={xStart + step * cellWidth - 2}
            y2={134}
            stroke={accent}
            strokeOpacity={0.2}
            strokeWidth={1}
          />
        ))}
        {rows.map((row, rowIndex) => {
          const y = yStart + rowIndex * (cellHeight + 6);
          return (
            <g key={row.label}>
              <text x={12} y={y + 14} fontSize={7.5} fontWeight={700} letterSpacing="0.08em" className="fill-neutral-500 dark:fill-neutral-400">
                {row.label}
              </text>
              {row.steps.map((velocity, step) => {
                const active = velocity > 0;
                const x = xStart + step * cellWidth;
                return (
                  <rect
                    key={step}
                    x={x}
                    y={y}
                    width={cellWidth - 4}
                    height={cellHeight}
                    rx={4}
                    fill={active ? accent : 'currentColor'}
                    fillOpacity={active ? 0.35 + velocity * 0.65 : 0.09}
                    stroke={active ? accent : 'none'}
                    strokeOpacity={0.35}
                    strokeWidth={0.7}
                  />
                );
              })}
            </g>
          );
        })}
        <text x={52} y={140} fontSize={7} className="fill-neutral-400 dark:fill-neutral-500">1</text>
        <text x={268} y={140} fontSize={7} className="fill-neutral-400 dark:fill-neutral-500">2</text>
        <text x={472} y={140} fontSize={7} textAnchor="end" className="fill-neutral-400 dark:fill-neutral-500">4</text>
      </Canvas>
    </VisualShell>
  );
}

function SupersawVisual({ env }: { env: EnvConfig }) {
  const accent = '#06b6d4';
  const voices = stackedWavePaths({ kind: 'sawtooth', voices: 7, cycles: 2, amplitude: 0.46, spreadStep: 4.5, detuneStep: 0.045 });
  return (
    <VisualShell
      pluginId="supersaw"
      title="Supersaw"
      subtitle="7 voices · Detuned stack"
      accent={accent}
      metrics={[
        { label: 'Voices', value: '7' },
        { label: 'Detune', value: '28 ct' },
        { label: 'Filter', value: '-24 dB' },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        {voices.map((d, index) => (
          <path
            key={index}
            d={d}
            fill="none"
            stroke={accent}
            strokeWidth={index === 3 ? 2.2 : 1.4}
            strokeOpacity={index === 3 ? 0.9 : 0.25 + (3 - Math.abs(index - 3)) * 0.08}
            strokeLinecap="round"
          />
        ))}
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">STEREO SPREAD</text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function GrowlVisual({ params, env }: { params: ParamValues; env: EnvConfig }) {
  const accent = '#84cc16';
  const drive = numericParam(params, 'drive', 0.35);
  const cutoff = numericParam(params, 'cutoff', 700);
  const lfoRate = stringParam(params, 'lfoRate', '8n');
  const wave = shapedWavePath({ kind: 'sawtooth', cycles: 3, amplitude: 0.78, drive, padding: 20, samples: 220 });
  const cycles = lfoCycles(lfoRate);
  const lfoPoints: VisualPoint[] = [];
  for (let index = 0; index <= 180; index += 1) {
    const progress = index / 180;
    const x = 20 + progress * 440;
    const y = 70 + Math.sin(progress * cycles * Math.PI * 2) * 30;
    lfoPoints.push([x, y]);
  }
  return (
    <VisualShell
      pluginId="growl"
      title="Growl"
      subtitle={`${LFO_LABELS[lfoRate] ?? lfoRate} · LFO filter wobble`}
      accent={accent}
      metrics={[
        { label: 'Drive', value: formatPercent(drive) },
        { label: 'Cutoff', value: formatHz(cutoff) },
        { label: 'LFO', value: LFO_LABELS[lfoRate] ?? lfoRate },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">DRIVEN SAW</text>
        <GlowStroke d={wave} accent={accent} width={2.3} opacity={0.85} />
        <path d={pointsToPath(lfoPoints)} fill="none" stroke="#facc15" strokeWidth={1.5} strokeOpacity={0.75} strokeDasharray="5 4" />
        <text x={16} y={142} fontSize={7.5} className="fill-neutral-400 dark:fill-neutral-500">LFO → FILTER · {formatHz(cutoff)}</text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function PluckVisual({ env }: { env: EnvConfig }) {
  const accent = '#ec4899';
  const points: VisualPoint[] = [];
  const filterPoints: VisualPoint[] = [];
  for (let index = 0; index <= 200; index += 1) {
    const progress = index / 200;
    const x = 16 + progress * 448;
    const decay = Math.exp(-progress * 4.5);
    const value = waveSample('sawtooth', progress * 5) * 0.85 * decay;
    points.push([x, 78 - value * 48]);
    filterPoints.push([x, 26 + progress * 20 + (1 - Math.exp(-progress * 9)) * 34]);
  }
  return (
    <VisualShell
      pluginId="pluck"
      title="Pluck"
      subtitle="Saw pluck · Short envelope"
      accent={accent}
      metrics={[
        { label: 'Osc', value: 'Sawtooth' },
        { label: 'Filter', value: '-24 dB' },
        { label: 'Decay', value: formatSeconds(env.decay) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <GlowStroke d={pointsToPath(points)} accent={accent} width={2.4} opacity={0.95} />
        <path d={pointsToPath(filterPoints)} fill="none" stroke="#f9a8d4" strokeWidth={1.4} strokeDasharray="4 4" strokeOpacity={0.7} />
        <line x1={16} y1={26} x2={16} y2={132} stroke={accent} strokeOpacity={0.35} strokeWidth={1} />
        <text x={24} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">PLUCK + FILTER DECAY</text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function PadVisual({ env }: { env: EnvConfig }) {
  const accent = '#8b5cf6';
  const layers = [
    { cycles: 1.4, offset: -18, opacity: 0.32, width: 2.6 },
    { cycles: 1.8, offset: -6, opacity: 0.48, width: 2.2 },
    { cycles: 2.2, offset: 7, opacity: 0.4, width: 2 },
    { cycles: 2.7, offset: 19, opacity: 0.28, width: 1.8 },
  ];
  return (
    <VisualShell
      pluginId="pad"
      title="Pad"
      subtitle="Slow stack · Wide voices"
      accent={accent}
      metrics={[
        { label: 'Voices', value: '3' },
        { label: 'Spread', value: '12 ct' },
        { label: 'Attack', value: formatSeconds(env.attack) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        {layers.map((layer, index) => {
          const d = waveformPath('sine', layer.cycles, WIDTH, HEIGHT, 26, 150, 0.56);
          return (
            <g key={index} transform={`translate(0 ${layer.offset})`}>
              <path d={d} fill="none" stroke={accent} strokeWidth={layer.width} strokeOpacity={layer.opacity} />
            </g>
          );
        })}
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">EVOLVING RIBBONS</text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function ReeseVisual({ params, env }: { params: ParamValues; env: EnvConfig }) {
  const accent = '#f59e0b';
  const osc = stringParam(params, 'osc', 'fatsawtooth');
  const unison = numericParam(params, 'unison', 5);
  const spread = numericParam(params, 'spread', 40);
  const sub = numericParam(params, 'sub', 0.5);
  const cutoff = numericParam(params, 'cutoff', 600);
  const q = numericParam(params, 'q', 2);
  const drive = numericParam(params, 'drive', 0.3);
  const crush = numericParam(params, 'crush', 0);
  const kind = waveKind(osc);
  const paths = stackedWavePaths({
    kind,
    voices: Math.min(7, unison),
    cycles: 2,
    amplitude: 0.44,
    drive,
    crush,
    spreadStep: 4,
    detuneStep: 0.035 + spread * 0.0008,
  });
  const subPath = waveformPath('sine', 1, WIDTH, HEIGHT, 90, 90, 0.34);
  return (
    <VisualShell
      pluginId="reese"
      title="Reese Bass"
      subtitle={`${oscLabel(osc)} · ${Math.round(unison)} voices`}
      accent={accent}
      metrics={[
        { label: 'Unison', value: `${Math.round(unison)}` },
        { label: 'Cutoff', value: formatHz(cutoff) },
        { label: 'Sub', value: formatPercent(sub) },
        { label: 'Q', value: q.toFixed(1) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        {sub > 0.01 && (
          <g transform={`translate(0 ${22 - sub * 8})`} opacity={0.25 + sub * 0.45}>
            <path d={subPath} fill="none" stroke={accent} strokeWidth={2.4} strokeDasharray="5 4" />
          </g>
        )}
        {paths.map((d, index) => (
          <path
            key={index}
            d={d}
            fill="none"
            stroke={accent}
            strokeWidth={index === Math.floor(paths.length / 2) ? 2.2 : 1.5}
            strokeOpacity={index === Math.floor(paths.length / 2) ? 0.92 : 0.26 + (paths.length - Math.abs(index - Math.floor(paths.length / 2))) * 0.05}
          />
        ))}
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">DETUNED STACK + SUB</text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function WobbleVisual({ params, env }: { params: ParamValues; env: EnvConfig }) {
  const accent = '#22d3ee';
  const osc = stringParam(params, 'osc', 'fatsawtooth');
  const cutoff = numericParam(params, 'cutoff', 500);
  const drive = numericParam(params, 'drive', 0.4);
  const crush = numericParam(params, 'crush', 0);
  const lfoRate = stringParam(params, 'lfoRate', '8n');
  const lfoDepth = numericParam(params, 'lfoDepth', 0.7);
  const lfoTarget = stringParam(params, 'lfoTo', 'filter') === 'amp' ? 'amp' : 'filter';
  const cycles = lfoCycles(lfoRate);
  const wave = shapedWavePath({ kind: waveKind(osc), cycles: 2.4, amplitude: 0.55, drive, crush, padding: 24, samples: 170 });
  const lfoPoints: VisualPoint[] = [];
  const bandTop: VisualPoint[] = [];
  const bandBottom: VisualPoint[] = [];
  for (let index = 0; index <= 180; index += 1) {
    const progress = index / 180;
    const x = 18 + progress * 444;
    const modulation = Math.sin(progress * cycles * Math.PI * 2);
    const depth = 14 + lfoDepth * 30;
    const y = 66 - modulation * depth;
    lfoPoints.push([x, y]);
    bandTop.push([x, 66 - depth]);
    bandBottom.push([x, 66 + depth]);
  }
  const bandFill = `${pointsToPath(bandTop)} ${pointsToPath([...bandBottom].reverse()).replace(/^M/, 'L')} Z`;
  return (
    <VisualShell
      pluginId="wobble"
      title="Wobble Bass"
      subtitle={`${LFO_LABELS[lfoRate] ?? lfoRate} · LFO → ${lfoTarget === 'amp' ? 'amp' : 'filter'}`}
      accent={accent}
      metrics={[
        { label: 'Rate', value: LFO_LABELS[lfoRate] ?? lfoRate },
        { label: 'Depth', value: formatPercent(lfoDepth) },
        { label: 'Cutoff', value: formatHz(cutoff) },
        { label: 'Target', value: lfoTarget === 'amp' ? 'Amp' : 'Filter' },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <path d={bandFill} fill={accent} fillOpacity={0.1 + lfoDepth * 0.12} />
        <path d={wave} fill="none" stroke={accent} strokeOpacity={0.28} strokeWidth={1.5} />
        <line x1={18} y1={66} x2={462} y2={66} stroke={accent} strokeOpacity={0.3} strokeDasharray="5 5" strokeWidth={1} />
        <GlowStroke d={pointsToPath(lfoPoints)} accent={accent} width={2.3} opacity={0.95} />
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">
          {lfoTarget === 'amp' ? 'AMPLITUDE LFO' : 'FILTER LFO SWEEP'}
        </text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function SubVisual({ params, env }: { params: ParamValues; env: EnvConfig }) {
  const accent = '#14b8a6';
  const cutoff = numericParam(params, 'cutoff', 4000);
  const drive = numericParam(params, 'drive', 0.15);
  const glide = numericParam(params, 'glide', 0.05);
  const main = waveformPath('sine', 2, WIDTH, HEIGHT, 20, 180, 0.72);
  const underneath = waveformPath('sine', 1, WIDTH, HEIGHT, 116, 90, 0.3);
  return (
    <VisualShell
      pluginId="sub"
      title="Sub Bass"
      subtitle="Sine · Mono low-end"
      accent={accent}
      metrics={[
        { label: 'Cutoff', value: formatHz(cutoff) },
        { label: 'Glide', value: `${Math.round(glide * 1000)}ms` },
        { label: 'Drive', value: formatPercent(drive) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <g transform="translate(0 26)" opacity={0.35}>
          <path d={underneath} fill="none" stroke={accent} strokeWidth={2} strokeDasharray="6 4" />
        </g>
        <GlowStroke d={main} accent={accent} width={2.8} opacity={0.95} />
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">PURE SINE · SUB OCTAVE</text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function ScreechVisual({ params, env }: { params: ParamValues; env: EnvConfig }) {
  const accent = '#e879f9';
  const osc = stringParam(params, 'osc', 'fatsquare');
  const unison = numericParam(params, 'unison', 3);
  const drive = numericParam(params, 'drive', 0.7);
  const crush = numericParam(params, 'crush', 6);
  const cutoff = numericParam(params, 'cutoff', 1800);
  const q = numericParam(params, 'q', 12);
  const kind = waveKind(osc);
  const ghosts = stackedWavePaths({
    kind, voices: Math.min(5, unison), cycles: 2.5, amplitude: 0.5, drive, crush,
    spreadStep: 5, detuneStep: 0.055,
  });
  const main = shapedWavePath({ kind, cycles: 2.5, amplitude: 0.78, drive, crush, padding: 18, samples: 240 });
  return (
    <VisualShell
      pluginId="screech"
      title="Screech"
      subtitle={`${oscLabel(osc)} · Drive + crush`}
      accent={accent}
      metrics={[
        { label: 'Drive', value: formatPercent(drive) },
        { label: 'Crush', value: crush >= 1 ? `${Math.round(crush)} bit` : 'Off' },
        { label: 'Cutoff', value: formatHz(cutoff) },
        { label: 'Q', value: q.toFixed(1) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        {ghosts.map((d, index) => (
          <path key={index} d={d} fill="none" stroke={accent} strokeOpacity={0.18} strokeWidth={1.3} />
        ))}
        <GlowStroke d={main} accent={accent} width={2.3} opacity={0.95} />
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">HOT SIGNAL · RESONANT</text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function FmVisual({ params, env }: { params: ParamValues; env: EnvConfig }) {
  const accent = '#eab308';
  const harmonicity = numericParam(params, 'harmonicity', 2);
  const modIndex = numericParam(params, 'modIndex', 8);
  const cutoff = numericParam(params, 'cutoff', 2500);
  const drive = numericParam(params, 'drive', 0.25);
  const resultPoints: VisualPoint[] = [];
  for (let index = 0; index <= 260; index += 1) {
    const progress = index / 260;
    const x = 18 + progress * 444;
    const carrierPhase = progress * Math.PI * 2 * 2;
    const modulation = Math.sin(carrierPhase * harmonicity) * modIndex * 0.12;
    const value = distortionSample(Math.sin(carrierPhase + modulation) * 0.86, drive);
    resultPoints.push([x, HEIGHT / 2 - clamp(value, -1, 1) * 54]);
  }
  const carrier = waveformPath('sine', 2, WIDTH, HEIGHT, 110, 120, 0.36);
  const modulator = waveformPath('sine', clamp(2 * harmonicity, 0.5, 8), WIDTH, HEIGHT, 64, 160, 0.26);
  return (
    <VisualShell
      pluginId="fm"
      title="FM Bass"
      subtitle="Carrier × Modulator"
      accent={accent}
      metrics={[
        { label: 'Harmonicity', value: `${harmonicity.toFixed(2)}×` },
        { label: 'Mod Index', value: modIndex.toFixed(1) },
        { label: 'Cutoff', value: formatHz(cutoff) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <path d={carrier} fill="none" stroke={accent} strokeOpacity={0.3} strokeWidth={1.3} strokeDasharray="3 4" />
        <path d={modulator} fill="none" stroke={accent} strokeOpacity={0.22} strokeWidth={1.2} strokeDasharray="2 4" />
        <GlowStroke d={pointsToPath(resultPoints)} accent={accent} width={2.3} opacity={0.95} />
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">FM RESULT · H {harmonicity.toFixed(2)} / I {modIndex.toFixed(1)}</text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}


function OmniVisual({ params, env }: { params: ParamValues; env: EnvConfig }) {
  const accent = '#a855f7';
  const oscA = stringParam(params, 'oscA', 'fatsawtooth');
  const oscB = stringParam(params, 'oscB', 'square');
  const oscC = stringParam(params, 'oscC', 'triangle');
  const oscD = stringParam(params, 'oscD', 'sawtooth');
  const mixC = numericParam(params, 'mixC', 0);
  const mixD = numericParam(params, 'mixD', 0);
  const cutoff = numericParam(params, 'cutoff', 1400);
  const drive = numericParam(params, 'drive', 0.15);
  const lfoRate = numericParam(params, 'lfoRate', 2);
  const lfoDepth = numericParam(params, 'lfoDepth', 0);
  const target = stringParam(params, 'lfoTarget', 'filter');
  const kindA = waveKind(oscA);
  const kindB = waveKind(oscB);
  const waveA = shapedWavePath({ kind: kindA, cycles: 2.2, amplitude: 0.5, drive, yOffset: -16, samples: 180 });
  const waveB = shapedWavePath({ kind: kindB, cycles: 3.1, amplitude: 0.32, drive, phase: 0.4, yOffset: 18, samples: 180 });
  const waveC = mixC > 0
    ? shapedWavePath({ kind: waveKind(oscC), cycles: 2.7, amplitude: 0.16 + mixC * 0.22, drive, phase: 0.2, yOffset: -32, samples: 180 })
    : null;
  const waveD = mixD > 0
    ? shapedWavePath({ kind: waveKind(oscD), cycles: 3.6, amplitude: 0.16 + mixD * 0.22, drive, phase: 0.7, yOffset: 34, samples: 180 })
    : null;
  const lfoCycles = clamp(lfoRate * 0.4, 0.5, 8);
  const lfoWave = shapedWavePath({ kind: 'sine', cycles: lfoCycles, amplitude: Math.max(0.05, lfoDepth * 0.42), yOffset: 0, samples: 160 });
  const activeLabel = [
    oscLabel(oscA),
    oscLabel(oscB),
    mixC > 0 ? oscLabel(oscC) : null,
    mixD > 0 ? oscLabel(oscD) : null,
  ].filter(Boolean).join(' + ');
  return (
    <VisualShell
      pluginId="omni"
      title="Omni Pro"
      subtitle={`Quad osc · Filter · FX${mixC > 0 || mixD > 0 ? ` · ${mixC > 0 ? 'C' : ''}${mixD > 0 ? 'D' : ''} active` : ''}`}
      accent={accent}
      metrics={[
        { label: 'Osc A', value: oscLabel(oscA) },
        { label: 'Osc B', value: oscLabel(oscB) },
        { label: 'Osc C', value: mixC > 0 ? oscLabel(oscC) : 'Off' },
        { label: 'Osc D', value: mixD > 0 ? oscLabel(oscD) : 'Off' },
        { label: 'Cutoff', value: formatHz(cutoff) },
        { label: 'LFO', value: `${lfoRate.toFixed(1)} Hz · ${target}` },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        {waveC && <path d={waveC} fill="none" stroke="#c084fc" strokeOpacity={0.65} strokeWidth={1.5} />}
        {waveD && <path d={waveD} fill="none" stroke="#34d399" strokeOpacity={0.65} strokeWidth={1.5} />}
        <GlowStroke d={waveA} accent={accent} width={2.2} opacity={0.9} />
        <path d={waveB} fill="none" stroke="#38bdf8" strokeOpacity={0.55} strokeWidth={1.8} />
        {lfoDepth > 0 && <path d={lfoWave} fill="none" stroke="#fbbf24" strokeOpacity={0.5} strokeWidth={1.4} strokeDasharray="4 4" />}
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">
          {activeLabel.toUpperCase()}
        </text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function SamplerVisual({ params, env }: { params: ParamValues; env: EnvConfig }) {
  const accent = '#14b8a6';
  const rootMidi = Math.round(numericParam(params, 'rootMidi', 60));
  const tune = Math.round(numericParam(params, 'tune', 0));
  const start = clamp(numericParam(params, 'start', 0), 0, 0.99);
  const end = clamp(numericParam(params, 'end', 1), 0.01, 1);
  const loop = params.loop === true || params.loop === 'true';
  const loopStart = clamp(numericParam(params, 'loopStart', 0), 0, 0.99);
  const loopEnd = clamp(numericParam(params, 'loopEnd', 1), 0.01, 1);
  const reverse = params.reverse === true || params.reverse === 'true';
  const bars = Array.from({ length: 48 }, (_, index) => {
    const t = index / 47;
    const envelope = 0.35 + 0.65 * Math.abs(Math.sin(t * Math.PI * 2.1 + 0.3) * Math.cos(t * Math.PI * 3.4));
    const inside = t >= start && t <= end;
    const inLoop = loop && t >= Math.min(loopStart, loopEnd) && t <= Math.max(loopStart, loopEnd);
    return { height: envelope, inside, inLoop };
  });
  return (
    <VisualShell
      pluginId="sampler"
      title="Sampler"
      subtitle={reverse ? 'Reverse playback' : 'Pitch-tracked sample player'}
      accent={accent}
      metrics={[
        { label: 'Root', value: `MIDI ${rootMidi}` },
        { label: 'Tune', value: `${tune >= 0 ? '+' : ''}${tune} st` },
        { label: 'Region', value: `${Math.round(start * 100)}–${Math.round(end * 100)}%` },
        { label: 'Loop', value: loop ? 'On' : 'Off' },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        {bars.map((bar, index) => (
          <rect
            key={index}
            x={24 + index * 9}
            y={HEIGHT / 2 - bar.height * 38}
            width={6}
            height={bar.height * 76}
            rx={2}
            fill={bar.inLoop ? '#fbbf24' : bar.inside ? accent : '#94a3b8'}
            fillOpacity={bar.inside ? (bar.inLoop ? 0.85 : 0.6) : 0.16}
          />
        ))}
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">
          {reverse ? 'REVERSED SAMPLE' : 'SAMPLE WAVEFORM'}
        </text>
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

function GenericVisual({ pluginId, env }: { pluginId: string; env: EnvConfig }) {
  const accent = '#10b981';
  const wave = waveformPath('sine', 2, WIDTH, HEIGHT, 18, 180, 0.6);
  return (
    <VisualShell
      pluginId={pluginId}
      title={pluginId}
      subtitle="Generic instrument preview"
      accent={accent}
      metrics={[{ label: 'Plugin', value: 'Custom' }]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <GlowStroke d={wave} accent={accent} width={2.2} opacity={0.9} />
        <MiniEnvelope env={env} accent={accent} />
      </Canvas>
    </VisualShell>
  );
}

export function InstrumentVisual({ pluginId, params, env }: InstrumentVisualProps) {
  const baseId = pluginId.split('@')[0];
  const environment = env ?? FALLBACK_ENV;
  switch (baseId) {
    case 'piano':
      return <PianoVisual env={environment} />;
    case 'synth':
      return <SynthVisual env={environment} />;
    case 'bass':
      return <BassVisual env={environment} />;
    case 'drum':
      return <DrumVisual />;
    case 'supersaw':
      return <SupersawVisual env={environment} />;
    case 'growl':
      return <GrowlVisual params={params} env={environment} />;
    case 'pluck':
      return <PluckVisual env={environment} />;
    case 'pad':
      return <PadVisual env={environment} />;
    case 'reese':
      return <ReeseVisual params={params} env={environment} />;
    case 'wobble':
      return <WobbleVisual params={params} env={environment} />;
    case 'sub':
      return <SubVisual params={params} env={environment} />;
    case 'screech':
      return <ScreechVisual params={params} env={environment} />;
    case 'fm':
      return <FmVisual params={params} env={environment} />;
    case 'omni':
      return <OmniVisual params={params} env={environment} />;
    case 'sampler':
      return <SamplerVisual params={params} env={environment} />;
    default:
      return <GenericVisual pluginId={baseId} env={environment} />;
  }
}
