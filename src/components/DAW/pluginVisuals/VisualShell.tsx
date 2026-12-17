import type { ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import type { EnvConfig } from '../../../store/dawStore';
import { envelopePoints, pointsToPath } from '../../../lib/pluginVisualMath';

export interface VisualMetric {
  label: string;
  value: string;
}

export interface VisualShellProps {
  pluginId: string;
  title: string;
  subtitle: string;
  accent: string;
  metrics?: VisualMetric[];
  bypassed?: boolean;
  children: ReactNode;
}

export function VisualShell({ pluginId, title, subtitle, accent, metrics, bypassed = false, children }: VisualShellProps) {
  return (
    <div
      data-plugin-visual={pluginId}
      className="relative shrink-0 overflow-hidden rounded-xl border border-neutral-200 dark:border-neutral-800 bg-gradient-to-br from-neutral-50 via-neutral-100 to-neutral-200/70 dark:from-neutral-950 dark:via-neutral-900 dark:to-neutral-900/40 shadow-inner"
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2">
        <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-neutral-500 dark:text-neutral-400">
          <Sparkles size={11} style={{ color: accent }} />
          {title}
        </span>
        <span className="truncate text-[10px] text-neutral-400 dark:text-neutral-500">{subtitle}</span>
      </div>
      <div className="relative m-2 mt-1.5 h-36 overflow-hidden rounded-lg border border-neutral-200/80 dark:border-neutral-800/80 bg-neutral-50/80 dark:bg-black/40">
        {children}
        {bypassed && (
          <div className="absolute inset-0 flex items-center justify-center bg-neutral-950/55 backdrop-blur-[1px]">
            <span className="rounded-md border border-neutral-500/50 bg-neutral-900/80 px-2.5 py-1 text-[10px] font-bold uppercase tracking-widest text-neutral-200">
              Bypassed
            </span>
          </div>
        )}
      </div>
      {metrics && metrics.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3 pb-2.5">
          {metrics.map(metric => (
            <span
              key={metric.label}
              className="inline-flex items-center gap-1 rounded-md border border-neutral-200/80 dark:border-neutral-800 bg-white/60 dark:bg-neutral-900/70 px-1.5 py-0.5 text-[10px] text-neutral-500 dark:text-neutral-400"
            >
              <span className="uppercase tracking-wide text-neutral-400 dark:text-neutral-500">{metric.label}</span>
              <span className="font-mono font-semibold tabular-nums text-neutral-700 dark:text-neutral-100">{metric.value}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function SvgGrid({ vertical = 8, horizontal = 4, width = 480, height = 150 }: { vertical?: number; horizontal?: number; width?: number; height?: number }) {
  const lines = [];
  for (let i = 1; i < vertical; i += 1) {
    const x = (i / vertical) * width;
    lines.push(<line key={`v${i}`} x1={x} y1={0} x2={x} y2={height} stroke="currentColor" strokeOpacity={0.1} strokeWidth={1} />);
  }
  for (let i = 1; i < horizontal; i += 1) {
    const y = (i / horizontal) * height;
    lines.push(<line key={`h${i}`} x1={0} y1={y} x2={width} y2={y} stroke="currentColor" strokeOpacity={0.1} strokeWidth={1} />);
  }
  return <g className="text-neutral-500 dark:text-neutral-300">{lines}</g>;
}

export function MiniEnvelope({
  env,
  accent,
  x = 332,
  y = 92,
  width = 134,
  height = 48,
}: {
  env: Pick<EnvConfig, 'attack' | 'decay' | 'sustain' | 'release'>;
  accent: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}) {
  const points = envelopePoints(env, width, height, 7, 0.28);
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect
        width={width}
        height={height}
        rx={8}
        className="fill-white/85 dark:fill-neutral-950/90"
        stroke="currentColor"
        strokeOpacity={0.12}
      />
      <text x={8} y={11} fontSize={7} fontWeight={700} letterSpacing="0.08em" className="fill-neutral-400 dark:fill-neutral-500">
        AMP ENV
      </text>
      <path
        d={pointsToPath(points)}
        fill="none"
        stroke={accent}
        strokeWidth={1.7}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={points[1][0]} cy={points[1][1]} r={2.1} fill={accent} />
    </g>
  );
}

