import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';
import type { ParamValue, ParamValues } from '../../../lib/plugins/types';
import { readEqBands, readEqResponseBands } from '../../../lib/plugins/effects/eqBands';
import { beginGesture, cancelGesture, commitGesture } from '../../../store/dawStore';
import {
  bitcrushSample,
  clamp,
  compressorOutputDb,
  compressorReductionDb,
  delayTapLevels,
  distortionSample,
  eqResponseDb,
  filterResponseDb,
  formatHz,
  formatPercent,
  formatSeconds,
  numericParam,
  pointsToPath,
  reverbEnvelopeAt,
  reverbImpulseBars,
  stringParam,
  type FilterVisualType,
  type VisualPoint,
} from '../../../lib/pluginVisualMath';
import { SvgGrid, VisualShell } from './VisualShell';

export interface EffectVisualProps {
  pluginId: string;
  params: ParamValues;
  bypassed?: boolean;
  onParamsChange?: (patch: Record<string, ParamValue>) => void;
}

const WIDTH = 480;
const HEIGHT = 150;

function Canvas({
  children,
  ref,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: {
  children: ReactNode;
  ref?: Ref<SVGSVGElement>;
  onPointerMove?: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onPointerUp?: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onPointerCancel?: (event: ReactPointerEvent<SVGSVGElement>) => void;
}) {
  return (
    <svg
      ref={ref}
      viewBox="0 0 480 150"
      className="h-full w-full select-none"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden={onPointerMove ? undefined : true}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {children}
    </svg>
  );
}

function GlowStroke({ d, accent, width = 2.3, opacity = 1 }: { d: string; accent: string; width?: number; opacity?: number }) {
  return (
    <>
      <path d={d} fill="none" stroke={accent} strokeWidth={width * 3.2} strokeOpacity={0.1 * opacity} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke={accent} strokeWidth={width} strokeOpacity={opacity} strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
}

function Eq3Visual({
  params,
  bypassed,
  onParamsChange,
}: {
  params: ParamValues;
  bypassed: boolean;
  onParamsChange?: (patch: Record<string, ParamValue>) => void;
}) {
  const accent = '#0ea5e9';
  const bands = readEqBands(params);
  const responseBands = readEqResponseBands(params);
  const left = 34;
  const right = 466;
  const top = 16;
  const bottom = 126;
  const minDb = -27;
  const maxDb = 15;
  const freqMin = 20;
  const freqMax = 20000;
  const xForFreq = (freq: number) => left + (Math.log(clamp(freq, freqMin, freqMax) / freqMin) / Math.log(freqMax / freqMin)) * (right - left);
  const yForDb = (db: number) => bottom - ((clamp(db, minDb, maxDb) - minDb) / (maxDb - minDb)) * (bottom - top);
  const curve: VisualPoint[] = [];
  for (let index = 0; index <= 200; index += 1) {
    const progress = index / 200;
    const freq = freqMin * Math.pow(freqMax / freqMin, progress);
    curve.push([left + progress * (right - left), yForDb(eqResponseDb(freq, responseBands))]);
  }
  const zeroY = yForDb(0);
  const fillPath = `${pointsToPath(curve)} L${right} ${zeroY} L${left} ${zeroY} Z`;
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const activeBand = dragId ? bands.find(band => band.spec.id === dragId) : undefined;

  const updateFromPointer = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!dragId || !onParamsChange) return;
    const band = bands.find(item => item.spec.id === dragId);
    const rect = event.currentTarget.getBoundingClientRect();
    if (!band || rect.width <= 0 || rect.height <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * WIDTH;
    const svgY = ((event.clientY - rect.top) / rect.height) * HEIGHT;
    const progress = clamp((svgX - left) / (right - left), 0, 1);
    const rawFreq = freqMin * Math.pow(freqMax / freqMin, progress);
    const freq = clamp(Math.round(rawFreq * 10) / 10, band.spec.freqMin, band.spec.freqMax);
    const rawGain = minDb + ((bottom - clamp(svgY, top, bottom)) / (bottom - top)) * (maxDb - minDb);
    const gain = clamp(Math.round(rawGain * 10) / 10, band.spec.gainMin, band.spec.gainMax);
    onParamsChange({ [band.spec.freqKey]: freq, [band.spec.gainKey]: gain });
  };

  const endDrag = (cancelled: boolean) => {
    if (!dragId) return;
    if (cancelled) cancelGesture();
    else commitGesture();
    setDragId(null);
  };

  const low = bands[0];
  const mid = bands[2];
  const high = bands[6];
  return (
    <VisualShell
      pluginId="eq3"
      title="EQ7"
      subtitle="7-point parametric · drag points"
      accent={accent}
      bypassed={bypassed}
      metrics={[
        { label: 'Low', value: `${low.gain.toFixed(1)} dB @ ${formatHz(low.frequency)}` },
        { label: 'Mid', value: `${mid.gain.toFixed(1)} dB @ ${formatHz(mid.frequency)}` },
        { label: 'High', value: `${high.gain.toFixed(1)} dB @ ${formatHz(high.frequency)}` },
        { label: 'Points', value: '7' },
      ]}
    >
      <Canvas ref={svgRef} onPointerMove={updateFromPointer} onPointerUp={() => endDrag(false)} onPointerCancel={() => endDrag(true)}>
        <SvgGrid vertical={8} horizontal={4} />
        {[-24, -12, 0, 12].map(db => (
          <g key={db}>
            <line x1={left} y1={yForDb(db)} x2={right} y2={yForDb(db)} stroke="currentColor" strokeOpacity={db === 0 ? 0.35 : 0.12} strokeDasharray={db === 0 ? '4 4' : undefined} />
            <text x={left - 6} y={yForDb(db) + 2.5} fontSize={6.5} textAnchor="end" className="fill-neutral-400 dark:fill-neutral-500">{db > 0 ? `+${db}` : db}</text>
          </g>
        ))}
        {[100, 1000, 10000].map(freq => (
          <g key={freq}>
            <line x1={xForFreq(freq)} y1={top} x2={xForFreq(freq)} y2={bottom} stroke="currentColor" strokeOpacity={0.12} />
            <text x={xForFreq(freq)} y={bottom + 11} fontSize={6.5} textAnchor="middle" className="fill-neutral-400 dark:fill-neutral-500">{freq >= 1000 ? `${freq / 1000}k` : freq}</text>
          </g>
        ))}
        <path d={fillPath} fill={accent} fillOpacity={0.13} />
        {activeBand && (
          <line
            x1={xForFreq(activeBand.frequency)}
            y1={top}
            x2={xForFreq(activeBand.frequency)}
            y2={bottom}
            stroke={accent}
            strokeOpacity={0.4}
            strokeDasharray="3 4"
          />
        )}
        <GlowStroke d={pointsToPath(curve)} accent={accent} width={2.4} />
        {bands.map(band => {
          const x = xForFreq(band.frequency);
          const y = yForDb(band.gain);
          const active = dragId === band.spec.id;
          return (
            <g key={band.spec.id}>
              {onParamsChange && (
                <circle
                  cx={x}
                  cy={y}
                  r={9}
                  fill="transparent"
                  data-eq-band={band.spec.id}
                  style={{ cursor: 'ns-resize', touchAction: 'none' }}
                  onPointerDown={event => {
                    event.preventDefault();
                    event.stopPropagation();
                    beginGesture(`Adjust EQ ${band.spec.label}`);
                    svgRef.current?.setPointerCapture?.(event.pointerId);
                    setDragId(band.spec.id);
                  }}
                >
                  <title>{`${band.spec.label}: ${band.gain.toFixed(1)} dB @ ${Math.round(band.frequency)} Hz`}</title>
                </circle>
              )}
              <circle
                cx={x}
                cy={y}
                r={active ? 4.2 : 3.1}
                fill={active ? '#ffffff' : accent}
                stroke={accent}
                strokeWidth={active ? 2 : 1}
                pointerEvents="none"
              />
            </g>
          );
        })}
        <text x={left + 4} y={13} fontSize={7.5} fontWeight={700} letterSpacing="0.1em" className="fill-neutral-400 dark:fill-neutral-500">FREQUENCY RESPONSE</text>
      </Canvas>
    </VisualShell>
  );
}

function CompressorVisual({ params, bypassed }: { params: ParamValues; bypassed: boolean }) {
  const accent = '#f97316';
  const threshold = numericParam(params, 'threshold', -18);
  const ratio = Math.max(1, numericParam(params, 'ratio', 4));
  const knee = numericParam(params, 'knee', 6);
  const attack = numericParam(params, 'attack', 0.01);
  const release = numericParam(params, 'release', 0.25);
  const left = 34;
  const right = 406;
  const top = 20;
  const bottom = 130;
  const xForInput = (input: number) => left + ((clamp(input, -60, 0) + 60) / 60) * (right - left);
  const yForDb = (db: number) => bottom - ((clamp(db, -60, 0) + 60) / 60) * (bottom - top);
  const curve: VisualPoint[] = [];
  for (let index = 0; index <= 120; index += 1) {
    const input = -60 + (index / 120) * 60;
    curve.push([xForInput(input), yForDb(compressorOutputDb(input, threshold, ratio, knee))]);
  }
  const curvePath = pointsToPath(curve);
  const areaPath = `${curvePath} L${xForInput(0)} ${yForDb(0)} L${xForInput(-60)} ${yForDb(-60)} Z`;
  const thresholdX = xForInput(threshold);
  const reductionAtZero = compressorReductionDb(0, threshold, ratio, knee);
  const meterX = 424;
  const meterWidth = 34;
  const meterTop = 28;
  const meterHeight = 86;
  const meterFill = clamp(reductionAtZero / 30, 0, 1) * meterHeight;
  return (
    <VisualShell
      pluginId="compressor"
      title="Compressor"
      subtitle="Transfer curve + gain reduction"
      accent={accent}
      bypassed={bypassed}
      metrics={[
        { label: 'Thr', value: `${threshold.toFixed(1)} dB` },
        { label: 'Ratio', value: `${ratio.toFixed(1)}:1` },
        { label: 'Knee', value: `${knee.toFixed(1)} dB` },
        { label: 'A / R', value: `${formatSeconds(attack)} / ${formatSeconds(release)}` },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <text x={left} y={13} fontSize={7.5} fontWeight={700} letterSpacing="0.1em" className="fill-neutral-400 dark:fill-neutral-500">OUTPUT dB</text>
        <text x={right} y={143} fontSize={6.5} textAnchor="end" className="fill-neutral-400 dark:fill-neutral-500">INPUT dB</text>
        <line x1={left} y1={bottom} x2={right} y2={top} stroke="currentColor" strokeOpacity={0.28} strokeDasharray="4 4" />
        <line x1={thresholdX} y1={top} x2={thresholdX} y2={bottom} stroke={accent} strokeOpacity={0.45} strokeDasharray="3 4" />
        <path d={areaPath} fill={accent} fillOpacity={0.12} />
        <GlowStroke d={curvePath} accent={accent} width={2.4} />
        <circle cx={xForInput(threshold)} cy={yForDb(compressorOutputDb(threshold, threshold, ratio, knee))} r={3} fill={accent} />
        <text x={thresholdX + 4} y={top + 10} fontSize={7} className="fill-neutral-400 dark:fill-neutral-500">THR {threshold.toFixed(0)}</text>
        <rect x={meterX} y={meterTop} width={meterWidth} height={meterHeight} rx={4} fill="currentColor" fillOpacity={0.1} />
        <rect x={meterX} y={meterTop} width={meterWidth} height={meterFill} rx={4} fill={accent} fillOpacity={0.75} />
        <text x={meterX + meterWidth / 2} y={meterTop - 6} fontSize={7} fontWeight={700} textAnchor="middle" className="fill-neutral-400 dark:fill-neutral-500">GR</text>
        <text x={meterX + meterWidth / 2} y={meterTop + meterHeight + 12} fontSize={7.5} textAnchor="middle" className="fill-neutral-500 dark:fill-neutral-400">-{reductionAtZero.toFixed(1)} dB</text>
      </Canvas>
    </VisualShell>
  );
}

function SaturatorVisual({ params, bypassed }: { params: ParamValues; bypassed: boolean }) {
  const accent = '#f59e0b';
  const drive = numericParam(params, 'drive', 0.3);
  const wet = numericParam(params, 'wet', 1);
  const left = 26;
  const right = 214;
  const top = 32;
  const bottom = 126;
  const midY = (top + bottom) / 2;
  const transfer: VisualPoint[] = [];
  for (let index = 0; index <= 90; index += 1) {
    const progress = index / 90;
    const input = -1 + progress * 2;
    transfer.push([
      left + progress * (right - left),
      midY - distortionSample(input, drive) * ((bottom - top) / 2),
    ]);
  }
  const waveLeft = 250;
  const waveRight = 460;
  const dryWave: VisualPoint[] = [];
  const outputWave: VisualPoint[] = [];
  for (let index = 0; index <= 180; index += 1) {
    const progress = index / 180;
    const x = waveLeft + progress * (waveRight - waveLeft);
    const dry = Math.sin(progress * Math.PI * 2 * 2) * 0.82;
    const shaped = distortionSample(dry, drive);
    const output = dry * (1 - wet) + shaped * wet;
    dryWave.push([x, midY - dry * ((bottom - top) / 2)]);
    outputWave.push([x, midY - output * ((bottom - top) / 2)]);
  }
  return (
    <VisualShell
      pluginId="distortion"
      title="Saturator"
      subtitle="Transfer curve + waveshaper"
      accent={accent}
      bypassed={bypassed}
      metrics={[
        { label: 'Drive', value: formatPercent(drive) },
        { label: 'Mix', value: formatPercent(wet) },
        { label: 'Curve', value: 'tanh' },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <line x1={234} y1={18} x2={234} y2={132} stroke="currentColor" strokeOpacity={0.15} />
        <text x={left} y={18} fontSize={7.5} fontWeight={700} letterSpacing="0.1em" className="fill-neutral-400 dark:fill-neutral-500">TRANSFER</text>
        <line x1={left} y1={bottom} x2={right} y2={top} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="4 4" />
        <line x1={left} y1={midY} x2={right} y2={midY} stroke="currentColor" strokeOpacity={0.12} />
        <GlowStroke d={pointsToPath(transfer)} accent={accent} width={2.3} />
        <text x={waveLeft} y={18} fontSize={7.5} fontWeight={700} letterSpacing="0.1em" className="fill-neutral-400 dark:fill-neutral-500">WAVE</text>
        <path d={pointsToPath(dryWave)} fill="none" stroke="currentColor" strokeOpacity={0.32} strokeWidth={1.4} strokeDasharray="4 4" />
        <GlowStroke d={pointsToPath(outputWave)} accent={accent} width={2.3} />
        <text x={left} y={140} fontSize={7} className="fill-neutral-400 dark:fill-neutral-500">-1 → +1</text>
        <text x={waveRight} y={140} fontSize={7} textAnchor="end" className="fill-neutral-400 dark:fill-neutral-500">DRY / WET</text>
      </Canvas>
    </VisualShell>
  );
}

function BitCrusherVisual({ params, bypassed }: { params: ParamValues; bypassed: boolean }) {
  const accent = '#d946ef';
  const bits = Math.round(numericParam(params, 'bits', 8));
  const wet = numericParam(params, 'wet', 1);
  const dry: VisualPoint[] = [];
  const crushed: VisualPoint[] = [];
  const midY = 75;
  for (let index = 0; index <= 220; index += 1) {
    const progress = index / 220;
    const x = 16 + progress * 448;
    const dryValue = Math.sin(progress * Math.PI * 2 * 2) * 0.78;
    const wetValue = dryValue * (1 - wet) + bitcrushSample(dryValue, bits) * wet;
    dry.push([x, midY - dryValue * 55]);
    crushed.push([x, midY - wetValue * 55]);
  }
  const levels = Math.pow(2, clamp(bits, 1, 16));
  return (
    <VisualShell
      pluginId="bitcrusher"
      title="BitCrusher"
      subtitle="Bit-depth quantization"
      accent={accent}
      bypassed={bypassed}
      metrics={[
        { label: 'Bits', value: `${bits} bit` },
        { label: 'Levels', value: levels.toLocaleString('en-US') },
        { label: 'Mix', value: formatPercent(wet) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <path d={pointsToPath(dry)} fill="none" stroke="currentColor" strokeOpacity={0.3} strokeWidth={1.4} strokeDasharray="4 4" />
        <GlowStroke d={pointsToPath(crushed)} accent={accent} width={2.3} />
        <text x={16} y={22} fontSize={8} fontWeight={700} letterSpacing="0.12em" className="fill-neutral-400 dark:fill-neutral-500">STAIRCASE OUTPUT</text>
        <text x={464} y={140} fontSize={7} textAnchor="end" className="fill-neutral-400 dark:fill-neutral-500">2^{bits} = {levels.toLocaleString('en-US')}</text>
      </Canvas>
    </VisualShell>
  );
}

function FilterVisual({ params, bypassed }: { params: ParamValues; bypassed: boolean }) {
  const accent = '#3b82f6';
  const cutoff = numericParam(params, 'cutoff', 1000);
  const q = numericParam(params, 'q', 1);
  const rolloff = numericParam(params, 'rolloff', -24);
  const rawType = stringParam(params, 'type', 'lowpass');
  const type: FilterVisualType = rawType === 'highpass' || rawType === 'bandpass' || rawType === 'notch' ? rawType : 'lowpass';
  const typeLabel = type.charAt(0).toUpperCase() + type.slice(1);
  const left = 36;
  const right = 466;
  const top = 16;
  const bottom = 126;
  const minDb = -48;
  const maxDb = 24;
  const freqMin = 20;
  const freqMax = 20000;
  const xForFreq = (freq: number) => left + (Math.log(clamp(freq, freqMin, freqMax) / freqMin) / Math.log(freqMax / freqMin)) * (right - left);
  const yForDb = (db: number) => bottom - ((clamp(db, minDb, maxDb) - minDb) / (maxDb - minDb)) * (bottom - top);
  const curve: VisualPoint[] = [];
  for (let index = 0; index <= 180; index += 1) {
    const progress = index / 180;
    const freq = freqMin * Math.pow(freqMax / freqMin, progress);
    curve.push([left + progress * (right - left), yForDb(filterResponseDb(type, freq, cutoff, q, rolloff))]);
  }
  const zeroY = yForDb(0);
  const fillPath = `${pointsToPath(curve)} L${right} ${bottom} L${left} ${bottom} Z`;
  const cutoffX = xForFreq(cutoff);
  const cutoffY = yForDb(filterResponseDb(type, cutoff, cutoff, q, rolloff));
  return (
    <VisualShell
      pluginId="filter"
      title="Filter"
      subtitle={`${typeLabel} · ${Math.abs(rolloff)} dB/oct`}
      accent={accent}
      bypassed={bypassed}
      metrics={[
        { label: 'Type', value: typeLabel },
        { label: 'Cutoff', value: formatHz(cutoff) },
        { label: 'Slope', value: `${Math.abs(rolloff)} dB/oct` },
        { label: 'Q', value: q.toFixed(1) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        {[100, 1000, 10000].map(freq => (
          <g key={freq}>
            <line x1={xForFreq(freq)} y1={top} x2={xForFreq(freq)} y2={bottom} stroke="currentColor" strokeOpacity={0.12} />
            <text x={xForFreq(freq)} y={bottom + 11} fontSize={6.5} textAnchor="middle" className="fill-neutral-400 dark:fill-neutral-500">{freq >= 1000 ? `${freq / 1000}k` : freq}</text>
          </g>
        ))}
        <line x1={left} y1={zeroY} x2={right} y2={zeroY} stroke="currentColor" strokeOpacity={0.3} strokeDasharray="4 4" />
        <path d={fillPath} fill={accent} fillOpacity={0.12} />
        <line x1={cutoffX} y1={top} x2={cutoffX} y2={bottom} stroke={accent} strokeOpacity={0.5} strokeDasharray="3 4" />
        <GlowStroke d={pointsToPath(curve)} accent={accent} width={2.4} />
        <circle cx={cutoffX} cy={cutoffY} r={3 + clamp(q * 0.18, 0, 3)} fill={accent} />
        <text x={clamp(cutoffX + 5, left, right - 48)} y={top + 10} fontSize={7} className="fill-neutral-500 dark:fill-neutral-400">{formatHz(cutoff)}</text>
        <text x={left} y={13} fontSize={7.5} fontWeight={700} letterSpacing="0.1em" className="fill-neutral-400 dark:fill-neutral-500">MAGNITUDE dB</text>
      </Canvas>
    </VisualShell>
  );
}

function ReverbVisual({ params, bypassed }: { params: ParamValues; bypassed: boolean }) {
  const accent = '#8b5cf6';
  const decay = numericParam(params, 'decay', 2);
  const preDelay = numericParam(params, 'preDelay', 0.01);
  const wet = numericParam(params, 'wet', 1);
  const left = 26;
  const right = 454;
  const baseline = 116;
  const top = 26;
  const count = 56;
  const bars = reverbImpulseBars(decay, preDelay, count);
  const span = Math.max(0.05, decay + preDelay);
  const preDelayX = left + clamp(preDelay / span, 0, 1) * (right - left);
  const envelopePoints: VisualPoint[] = [];
  for (let index = 0; index <= 100; index += 1) {
    const progress = index / 100;
    const time = progress * span;
    const value = reverbEnvelopeAt(time, decay, preDelay) * 0.86;
    envelopePoints.push([left + progress * (right - left), baseline - value * (baseline - top)]);
  }
  const barWidth = (right - left) / count - 1.6;
  const feed = 0.4 + wet * 0.6;
  return (
    <VisualShell
      pluginId="reverb"
      title="Reverb"
      subtitle="Impulse decay · Pre-delay"
      accent={accent}
      bypassed={bypassed}
      metrics={[
        { label: 'Decay', value: `${decay.toFixed(1)} s` },
        { label: 'Pre-delay', value: `${Math.round(preDelay * 1000)} ms` },
        { label: 'Mix', value: formatPercent(wet) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <rect x={left} y={top - 4} width={Math.max(0, preDelayX - left)} height={baseline - top + 12} fill="currentColor" fillOpacity={0.06} />
        <line x1={left} y1={baseline} x2={right} y2={baseline} stroke="currentColor" strokeOpacity={0.2} />
        <line x1={preDelayX} y1={top - 2} x2={preDelayX} y2={baseline + 10} stroke={accent} strokeOpacity={0.55} strokeDasharray="3 4" />
        {bars.map((value, index) => {
          const height = Math.max(1, value * (baseline - top) * feed);
          const x = left + index * ((right - left) / count);
          return (
            <rect
              key={index}
              x={x}
              y={baseline - height}
              width={Math.max(1.5, barWidth)}
              height={height}
              rx={2}
              fill={accent}
              fillOpacity={0.18 + clamp(value, 0, 1) * (0.25 + wet * 0.55)}
            />
          );
        })}
        <path d={pointsToPath(envelopePoints)} fill="none" stroke={accent} strokeWidth={1.5} strokeOpacity={0.75} strokeDasharray="5 4" />
        <text x={left} y={18} fontSize={7.5} fontWeight={700} letterSpacing="0.1em" className="fill-neutral-400 dark:fill-neutral-500">IMPULSE RESPONSE</text>
        <text x={clamp(preDelayX + 3, left, right - 60)} y={baseline + 20} fontSize={7} className="fill-neutral-500 dark:fill-neutral-400">PRE {Math.round(preDelay * 1000)}ms</text>
      </Canvas>
    </VisualShell>
  );
}

function DelayVisual({ params, bypassed }: { params: ParamValues; bypassed: boolean }) {
  const accent = '#38bdf8';
  const delayTime = stringParam(params, 'delayTime', '8n');
  const feedback = numericParam(params, 'feedback', 0.3);
  const wet = numericParam(params, 'wet', 1);
  const timeLabels: Record<string, string> = { '4n': '1/4', '8n': '1/8', '8t': '1/8T', '16n': '1/16', '16t': '1/16T' };
  const timeLabel = timeLabels[delayTime] ?? delayTime;
  const taps = delayTapLevels(feedback, 7);
  const left = 26;
  const right = 454;
  const baseline = 94;
  const spacing = (right - left - 26) / (taps.length + 1);
  const mix = 0.35 + wet * 0.65;
  return (
    <VisualShell
      pluginId="delay"
      title="Delay"
      subtitle={`${timeLabel} · Tempo-synced echoes`}
      accent={accent}
      bypassed={bypassed}
      metrics={[
        { label: 'Time', value: timeLabel },
        { label: 'Feedback', value: formatPercent(feedback) },
        { label: 'Mix', value: formatPercent(wet) },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <line x1={left} y1={baseline} x2={right} y2={baseline} stroke="currentColor" strokeOpacity={0.25} />
        <text x={left} y={baseline + 22} fontSize={7} className="fill-neutral-400 dark:fill-neutral-500">IN</text>
        <line x1={left} y1={baseline - 66} x2={left} y2={baseline} stroke={accent} strokeWidth={3} strokeLinecap="round" strokeOpacity={0.95} />
        <circle cx={left} cy={baseline - 66} r={3.2} fill={accent} />
        {taps.map((level, index) => {
          const x = left + (index + 1) * spacing;
          const strength = clamp(level, 0, 1);
          const height = 18 + strength * 58 * mix;
          const opacity = 0.2 + clamp(strength * mix, 0, 1) * 0.68;
          return (
            <g key={index}>
              <line x1={x} y1={baseline - height} x2={x} y2={baseline} stroke={accent} strokeWidth={index === 0 ? 2.8 : 2.2} strokeLinecap="round" strokeOpacity={opacity} />
              <circle cx={x} cy={baseline - height} r={index === 0 ? 3 : 2.3} fill={accent} fillOpacity={opacity} />
              {index % 2 === 0 && (
                <path
                  d={`M${x - 9} ${baseline - height - 6} Q${x} ${baseline - height - 13} ${x + 9} ${baseline - height - 6}`}
                  fill="none"
                  stroke={accent}
                  strokeOpacity={opacity * 0.6}
                  strokeWidth={1.2}
                />
              )}
            </g>
          );
        })}
        <text x={left + spacing} y={baseline + 22} fontSize={7} className="fill-neutral-500 dark:fill-neutral-400">{timeLabel}</text>
        <text x={right} y={baseline + 22} fontSize={7} textAnchor="end" className="fill-neutral-400 dark:fill-neutral-500">REPEATS</text>
        <text x={left} y={18} fontSize={7.5} fontWeight={700} letterSpacing="0.1em" className="fill-neutral-400 dark:fill-neutral-500">ECHO TAPS · FEEDBACK {formatPercent(feedback)}</text>
      </Canvas>
    </VisualShell>
  );
}

function LimiterVisual({ params, bypassed }: { params: ParamValues; bypassed: boolean }) {
  const accent = '#ef4444';
  const threshold = numericParam(params, 'threshold', -1);
  const ceiling = Math.pow(10, clamp(threshold, -24, 0) / 20);
  const midY = 78;
  const waveLeft = 22;
  const waveRight = 218;
  const top = 28;
  const bottom = 130;
  const inputWave: VisualPoint[] = [];
  const outputWave: VisualPoint[] = [];
  for (let index = 0; index <= 180; index += 1) {
    const progress = index / 180;
    const x = waveLeft + progress * (waveRight - waveLeft);
    const input = Math.sin(progress * Math.PI * 2 * 2) * 0.94;
    const output = clamp(input, -ceiling, ceiling);
    inputWave.push([x, midY - input * 44]);
    outputWave.push([x, midY - output * 44]);
  }
  const graphLeft = 254;
  const graphRight = 460;
  const graphTop = 26;
  const graphBottom = 130;
  const inputMin = -30;
  const inputMax = 6;
  const xForDb = (input: number) => graphLeft + ((clamp(input, inputMin, inputMax) - inputMin) / (inputMax - inputMin)) * (graphRight - graphLeft);
  const yForDb = (output: number) => graphBottom - ((clamp(output, inputMin, inputMax) - inputMin) / (inputMax - inputMin)) * (graphBottom - graphTop);
  const transfer = `M${xForDb(inputMin).toFixed(2)} ${yForDb(inputMin).toFixed(2)} L${xForDb(threshold).toFixed(2)} ${yForDb(threshold).toFixed(2)} L${xForDb(inputMax).toFixed(2)} ${yForDb(threshold).toFixed(2)}`;
  const limitedArea = `M${xForDb(threshold).toFixed(2)} ${yForDb(threshold).toFixed(2)} L${xForDb(inputMax).toFixed(2)} ${yForDb(inputMax).toFixed(2)} L${xForDb(inputMax).toFixed(2)} ${yForDb(threshold).toFixed(2)} Z`;
  const reductionAtZero = Math.max(0, -threshold);
  return (
    <VisualShell
      pluginId="limiter"
      title="Limiter"
      subtitle="Brickwall ceiling"
      accent={accent}
      bypassed={bypassed}
      metrics={[
        { label: 'Threshold', value: `${threshold.toFixed(1)} dB` },
        { label: 'Ceiling', value: `${threshold.toFixed(1)} dBFS` },
        { label: 'GR @ 0', value: `${reductionAtZero.toFixed(1)} dB` },
      ]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <line x1={236} y1={18} x2={236} y2={132} stroke="currentColor" strokeOpacity={0.15} />
        <text x={waveLeft} y={18} fontSize={7.5} fontWeight={700} letterSpacing="0.1em" className="fill-neutral-400 dark:fill-neutral-500">WAVE</text>
        <line x1={waveLeft} y1={midY - ceiling * 44} x2={waveRight} y2={midY - ceiling * 44} stroke={accent} strokeOpacity={0.35} strokeDasharray="3 4" />
        <line x1={waveLeft} y1={midY + ceiling * 44} x2={waveRight} y2={midY + ceiling * 44} stroke={accent} strokeOpacity={0.35} strokeDasharray="3 4" />
        <path d={pointsToPath(inputWave)} fill="none" stroke="currentColor" strokeOpacity={0.32} strokeWidth={1.4} strokeDasharray="4 4" />
        <GlowStroke d={pointsToPath(outputWave)} accent={accent} width={2.3} />
        <text x={waveLeft} y={142} fontSize={7} className="fill-neutral-400 dark:fill-neutral-500">0 dBFS IN</text>
        <text x={graphLeft} y={18} fontSize={7.5} fontWeight={700} letterSpacing="0.1em" className="fill-neutral-400 dark:fill-neutral-500">TRANSFER</text>
        <line x1={graphLeft} y1={graphBottom} x2={graphRight} y2={graphTop} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="4 4" />
        <line x1={graphLeft} y1={yForDb(threshold)} x2={graphRight} y2={yForDb(threshold)} stroke={accent} strokeOpacity={0.35} strokeDasharray="3 4" />
        <line x1={xForDb(threshold)} y1={graphTop} x2={xForDb(threshold)} y2={graphBottom} stroke={accent} strokeOpacity={0.3} strokeDasharray="3 4" />
        <path d={limitedArea} fill={accent} fillOpacity={0.18} />
        <GlowStroke d={transfer} accent={accent} width={2.3} />
        <circle cx={xForDb(threshold)} cy={yForDb(threshold)} r={3} fill={accent} />
        <text x={clamp(xForDb(threshold) - 4, graphLeft, graphRight - 44)} y={graphTop - 4} fontSize={6.5} textAnchor="end" className="fill-neutral-500 dark:fill-neutral-400">-{reductionAtZero.toFixed(0)} dB</text>
      </Canvas>
    </VisualShell>
  );
}

function GenericEffectVisual({ pluginId, bypassed }: { pluginId: string; bypassed: boolean }) {
  const accent = '#10b981';
  const wave = `M18 ${HEIGHT / 2} ${Array.from({ length: 60 }, (_, index) => {
    const progress = (index + 1) / 60;
    const x = 18 + progress * 444;
    const y = HEIGHT / 2 - Math.sin(progress * Math.PI * 2 * 2) * 44;
    return `L${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(' ')}`;
  return (
    <VisualShell
      pluginId={pluginId}
      title={pluginId}
      subtitle="Generic effect preview"
      accent={accent}
      bypassed={bypassed}
      metrics={[{ label: 'Plugin', value: 'Custom' }]}
    >
      <Canvas>
        <SvgGrid vertical={8} horizontal={4} />
        <GlowStroke d={wave} accent={accent} width={2.2} opacity={0.9} />
      </Canvas>
    </VisualShell>
  );
}

export function EffectVisual({ pluginId, params, bypassed = false, onParamsChange }: EffectVisualProps) {
  const baseId = pluginId.split('@')[0];
  switch (baseId) {
    case 'eq3':
      return <Eq3Visual params={params} bypassed={bypassed} onParamsChange={onParamsChange} />;
    case 'compressor':
      return <CompressorVisual params={params} bypassed={bypassed} />;
    case 'distortion':
      return <SaturatorVisual params={params} bypassed={bypassed} />;
    case 'bitcrusher':
      return <BitCrusherVisual params={params} bypassed={bypassed} />;
    case 'filter':
      return <FilterVisual params={params} bypassed={bypassed} />;
    case 'reverb':
      return <ReverbVisual params={params} bypassed={bypassed} />;
    case 'delay':
      return <DelayVisual params={params} bypassed={bypassed} />;
    case 'limiter':
      return <LimiterVisual params={params} bypassed={bypassed} />;
    default:
      return <GenericEffectVisual pluginId={baseId} bypassed={bypassed} />;
  }
}
