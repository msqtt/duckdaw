import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minus, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useDAWStore, Track, Bus, MASTER_BUS_ID, beginGesture, commitGesture, cancelGesture, type AutomationTarget } from '../../store/dawStore';
import { engine } from '../../lib/audioEngine';
import { subscribeFrame, getFrameNumber } from '../../lib/ticker';
import { Dropdown } from '../ui/Dropdown';
import { EffectRack } from './EffectRack';
import { useAutomationMenu } from './AutomationMenu';
import {
  busAutomationTarget,
  masterAutomationTarget,
  sendAutomationTarget,
  trackAutomationTarget,
} from '../../lib/automation';
import {
  faderPositionToVolume,
  formatDb,
  formatPan,
  snapPan,
  volumeToDb,
  volumeToFaderPosition,
} from '../../lib/mixerUtils';
import {
  buildMixerGraphEdges,
  clearGraphLayout,
  curveControls,
  curveMidpoint,
  curvePath,
  defaultGraphPositions,
  edgeAnchors,
  effectiveSends,
  graphBusNodeId,
  graphMasterNodeId,
  graphOutputEdgeId,
  graphSendEdgeId,
  graphTrackNodeId,
  GRAPH_NODE_WIDTH,
  loadGraphLayout,
  normalizeSignalDb,
  outputAnchor,
  parseGraphNodeId,
  planGraphConnection,
  PORT_IN_Y,
  PORT_OUT_Y,
  PORT_SEND_Y,
  saveGraphLayout,
  sendSignalDb,
  type EffectiveSend,
  type GraphNodePositions,
  type GraphPoint,
  type MixerGraphEdge,
} from '../../lib/mixerGraph';

const sliderThumb = '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-2 [&::-webkit-slider-thumb]:w-2 [&::-webkit-slider-thumb]:rounded-full [&::-moz-range-thumb]:h-2 [&::-moz-range-thumb]:w-2 [&::-moz-range-thumb]:border-none [&::-moz-range-thumb]:rounded-full';

const sliderGesture = (label: string) => ({
  onPointerDown: () => beginGesture(label),
  onPointerUp: () => commitGesture(),
  onPointerCancel: () => cancelGesture(),
  onBlur: () => commitGesture(),
});

const clampZoom = (zoom: number) => Math.max(0.35, Math.min(1.8, zoom));

let cachedMeterFrame = -1;
const meterFrameCache = new Map<string, number>();

function meterDb(kind: 'track' | 'bus' | 'master', id?: string): number {
  const frame = getFrameNumber();
  if (frame !== cachedMeterFrame) {
    cachedMeterFrame = frame;
    meterFrameCache.clear();
  }
  const cacheKey = `${kind}:${id ?? ''}`;
  const cached = meterFrameCache.get(cacheKey);
  if (cached !== undefined) return cached;
  let raw: number | number[] = -100;
  if (kind === 'track') raw = (engine.getMeter(id ?? '')?.getValue() ?? -100) as number | number[];
  else if (kind === 'bus') raw = (engine.mixer.getBusMeter(id ?? '')?.getValue() ?? -100) as number | number[];
  else raw = (engine.masterMeter?.getValue() ?? -100) as number | number[];
  const values = Array.isArray(raw) ? raw : [raw];
  const finite = values.filter((value): value is number => Number.isFinite(value));
  const result = finite.length > 0 ? Math.max(...finite) : -100;
  meterFrameCache.set(cacheKey, result);
  return result;
}

type FlowColor = [number, number, number];

interface SignalFlowEdge {
  id: string;
  color: string;
  kind: MixerGraphEdge['kind'];
  level: number;
  sourceKind: MixerGraphEdge['sourceKind'];
  sourceId: string;
  start: GraphPoint;
  c1: GraphPoint;
  c2: GraphPoint;
  end: GraphPoint;
  length: number;
}

function parseFlowColor(color: string): FlowColor | null {
  const value = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const digits = hex[1].length === 3
      ? hex[1].split('').map(part => part + part).join('')
      : hex[1];
    return [
      parseInt(digits.slice(0, 2), 16),
      parseInt(digits.slice(2, 4), 16),
      parseInt(digits.slice(4, 6), 16),
    ];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(value);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

function flowRgba(rgb: FlowColor, alpha: number, lighten = 0) {
  if (alpha <= 0.001) return 'rgba(0, 0, 0, 0)';
  const mix = (channel: number) => Math.round(channel + (255 - channel) * lighten);
  return `rgba(${mix(rgb[0])}, ${mix(rgb[1])}, ${mix(rgb[2])}, ${alpha.toFixed(3)})`;
}

function flowPoint(edge: SignalFlowEdge, t: number): GraphPoint {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const a = uu * u;
  const b = 3 * uu * t;
  const c = 3 * u * tt;
  const d = tt * t;
  return {
    x: a * edge.start.x + b * edge.c1.x + c * edge.c2.x + d * edge.end.x,
    y: a * edge.start.y + b * edge.c1.y + c * edge.c2.y + d * edge.end.y,
  };
}

const smoothstep = (value: number) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

function flowSeed(id: string) {
  let hash = 7;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return (hash % 997) / 997;
}

function flowCurveLength(edge: Omit<SignalFlowEdge, 'length'>): number {
  let total = 0;
  let previous = flowPoint(edge as SignalFlowEdge, 0);
  for (let index = 1; index <= 16; index += 1) {
    const point = flowPoint(edge as SignalFlowEdge, index / 16);
    total += Math.hypot(point.x - previous.x, point.y - previous.y);
    previous = point;
  }
  return total;
}

const flowCycles = (length: number) => Math.max(2, Math.min(6, Math.round(length / 220)));

function drawFlowStream(
  ctx: CanvasRenderingContext2D,
  edge: SignalFlowEdge,
  phase: number,
  level: number,
  selected: boolean,
) {
  const rgb = parseFlowColor(edge.color);
  const { start, c1, c2, end } = edge;
  if (Math.hypot(end.x - start.x, end.y - start.y) < 1) return;
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (!rgb) {
    ctx.strokeStyle = edge.color;
    ctx.globalAlpha = Math.min(1, level) * (selected ? 0.75 : 0.5);
    ctx.lineWidth = selected ? 3 : 2.2;
    ctx.stroke();
    return;
  }
  const cycles = flowCycles(edge.length);
  const stops = Math.max(18, Math.ceil(cycles * 9));
  const gradient = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
  for (let index = 0; index <= stops; index += 1) {
    const u = index / stops;
    const travel = (((u * cycles - phase) % 1) + 1) % 1;
    // Asymmetric tail: bright leading edge with a soft continuous wake behind.
    const tail = Math.pow(travel, 1.7);
    const edgeFade = smoothstep(u / 0.035) * smoothstep((1 - u) / 0.035);
    const alpha = edgeFade * (0.12 + 0.88 * tail);
    gradient.addColorStop(u, flowRgba(rgb, alpha, 0.08 + tail * 0.24));
  }
  ctx.strokeStyle = gradient;
  ctx.lineWidth = selected ? 9.5 : 7;
  ctx.globalAlpha = Math.min(1, level) * (selected ? 0.42 : 0.28);
  ctx.stroke();
  ctx.lineWidth = selected ? 3.1 : 2.2;
  ctx.globalAlpha = Math.min(1, level) * (selected ? 1 : 0.82);
  ctx.stroke();
}

function useSignalFlow(
  hostRef: React.RefObject<HTMLDivElement | null>,
  flowCanvasRef: React.RefObject<HTMLCanvasElement | null>,
  edgesRef: React.MutableRefObject<SignalFlowEdge[]>,
  viewRef: React.MutableRefObject<{ x: number; y: number; zoom: number }>,
  selectedEdgeRef: React.MutableRefObject<string | null>,
) {
  useEffect(() => {
    const host = hostRef.current;
    const canvas = flowCanvasRef.current;
    if (!host || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const states = new Map<string, { level: number; phase: number }>();
    const dpr = Math.min(1, typeof window.devicePixelRatio === 'number' ? window.devicePixelRatio : 1);
    let hostWidth = 0;
    let hostHeight = 0;
    const measure = () => {
      const rect = host.getBoundingClientRect();
      hostWidth = rect.width;
      hostHeight = rect.height;
    };
    measure();
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(entries => {
        const box = entries[0]?.contentRect;
        if (!box) return;
        hostWidth = box.width;
        hostHeight = box.height;
      })
      : null;
    resizeObserver?.observe(host);
    let lastTime = 0;
    let cleared = true;

    const update = () => {
      const now = performance.now();
      const dt = lastTime === 0 ? 0 : Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      if (hostWidth < 2 || hostHeight < 2) return;
      const pixelWidth = Math.max(1, Math.round(hostWidth * dpr));
      const pixelHeight = Math.max(1, Math.round(hostHeight * dpr));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
        cleared = false;
      }
      const liveEdges = edgesRef.current;
      const activeIds = new Set<string>();
      let anyVisible = false;
      for (const edge of liveEdges) {
        activeIds.add(edge.id);
        const sourceDb = meterDb(edge.sourceKind, edge.sourceId);
        const edgeDb = edge.kind === 'send' ? sendSignalDb(sourceDb, edge.level) : sourceDb;
        const strength = normalizeSignalDb(edgeDb);
        const target = edgeDb > -55 ? Math.max(0.16, strength) : 0;
        let state = states.get(edge.id);
        if (!state) state = { level: 0, phase: flowSeed(edge.id) };
        const response = target > state.level ? 9 : 4;
        state.level += (target - state.level) * (reducedMotion ? 1 : 1 - Math.exp(-dt * response));
        if (target === 0 && state.level < 0.004) state.level = 0;
        if (state.level > 0 && !reducedMotion) {
          const cycles = flowCycles(edge.length);
          const pixelSpeed = 80 + Math.max(strength, state.level * 0.5) * 140;
          const speed = (pixelSpeed * cycles) / Math.max(edge.length, 1);
          state.phase = (state.phase + dt * speed) % 1;
        }
        states.set(edge.id, state);
        if (state.level > 0.003) anyVisible = true;
      }
      if (states.size > activeIds.size) {
        for (const id of states.keys()) if (!activeIds.has(id)) states.delete(id);
      }
      if (!anyVisible) {
        if (!cleared) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, pixelWidth, pixelHeight);
          cleared = true;
        }
        return;
      }
      cleared = false;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, pixelWidth, pixelHeight);
      const view = viewRef.current;
      ctx.setTransform(dpr * view.zoom, 0, 0, dpr * view.zoom, dpr * view.x, dpr * view.y);
      ctx.globalCompositeOperation = 'source-over';
      const selectedId = selectedEdgeRef.current;
      for (const edge of liveEdges) {
        const state = states.get(edge.id);
        if (!state || state.level <= 0.003) continue;
        ctx.globalAlpha = 1;
        drawFlowStream(ctx, edge, state.phase, state.level, selectedId === edge.id);
      }
      ctx.globalAlpha = 1;
    };

    update();
    const unsubscribe = subscribeFrame(update);
    return () => {
      unsubscribe();
      resizeObserver?.disconnect();
      states.clear();
    };
  }, [hostRef, flowCanvasRef, edgesRef, viewRef, selectedEdgeRef]);
}

function NodeMeter({ kind, id, color }: { kind: 'track' | 'bus' | 'master'; id?: string; color: string }) {
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    let lastPercent = -1;
    let lastActive = false;
    const update = () => {
      const db = meterDb(kind, id);
      const percent = Math.round(normalizeSignalDb(db) * 1000) / 10;
      const active = db > -55;
      if (percent !== lastPercent) {
        lastPercent = percent;
        bar.style.transform = `scaleX(${percent / 100})`;
      }
      if (active !== lastActive) {
        lastActive = active;
        bar.style.opacity = active ? '1' : '0.35';
      }
    };
    update();
    return subscribeFrame(update);
  }, [kind, id]);
  return (
    <div className="h-1 w-full bg-neutral-300 dark:bg-neutral-800 rounded-full overflow-hidden" aria-hidden="true">
      <div
        ref={barRef}
        className="h-full w-full origin-left rounded-full will-change-transform"
        style={{ transform: 'scaleX(0)', opacity: 0.35, background: `linear-gradient(to right, ${color}, #ef4444)` }}
      />
    </div>
  );
}

const SignalEdge = React.memo(function SignalEdge({
  edge,
  anchors,
  selected,
  onSelect,
}: {
  edge: MixerGraphEdge;
  anchors: { start: GraphPoint & { nodeId: string }; end: GraphPoint & { nodeId: string } };
  selected: boolean;
  onSelect: (edgeId: string) => void;
  key?: React.Key;
}) {
  const { start, end } = anchors;
  const path = useMemo(() => curvePath(start, end), [start.x, start.y, end.x, end.y]);
  const midpoint = useMemo(() => curveMidpoint(start, end), [start.x, start.y, end.x, end.y]);

  return (
    <g data-graph-edge={edge.id} data-edge-kind={edge.kind}>
      <path
        d={path}
        fill="none"
        stroke={edge.color}
        strokeWidth={selected ? 3 : 2}
        strokeLinecap="round"
        opacity={selected ? 0.95 : 0.55}
        strokeDasharray={edge.kind === 'send' && edge.preFader ? '7 4' : undefined}
      />
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={16}
        style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
        onPointerDown={(event) => {
          event.stopPropagation();
          onSelect(edge.id);
        }}
      >
        <title>{`${edge.sourceId} → ${edge.targetId} (${edge.kind === 'send' ? `send ${Math.round(edge.level * 100)}%` : 'output'})`}</title>
      </path>
      {edge.kind === 'send' && (
        <g transform={`translate(${midpoint.x}, ${midpoint.y})`} className="pointer-events-none">
          <rect
            x={-18}
            y={-9}
            width={36}
            height={18}
            rx={9}
            className={edge.preFader ? 'fill-amber-500/20 stroke-amber-500/60' : 'fill-white/90 dark:fill-neutral-900/90 stroke-neutral-300 dark:stroke-neutral-700'}
            strokeWidth={1}
          />
          <text x={0} y={3.5} textAnchor="middle" className="fill-neutral-700 dark:fill-neutral-200 font-mono" style={{ fontSize: 9 }}>
            {`${Math.round(edge.level * 100)}%`}
          </text>
        </g>
      )}
    </g>
  );
}, (prev, next) => (
  prev.edge === next.edge
  && prev.selected === next.selected
  && prev.onSelect === next.onSelect
  && prev.anchors.start.x === next.anchors.start.x
  && prev.anchors.start.y === next.anchors.start.y
  && prev.anchors.end.x === next.anchors.end.x
  && prev.anchors.end.y === next.anchors.end.y
));

function InputPort({ nodeId }: { nodeId: string }) {
  return (
    <div
      data-graph-input
      data-graph-node-id={nodeId}
      title="Input — drop a connection here"
      className="absolute -left-2 z-20 flex h-4 w-4 items-center justify-center rounded-full border-2 border-emerald-400 bg-white dark:bg-neutral-900 shadow cursor-crosshair touch-none"
      style={{ top: PORT_IN_Y - 8 }}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
    </div>
  );
}

function OutputPort({
  nodeId,
  port,
  top,
  color,
  label,
  onStartConnect,
}: {
  nodeId: string;
  port: 'out' | 'send';
  top: number;
  color: string;
  label: string;
  onStartConnect: (event: React.PointerEvent, nodeId: string, port: 'out' | 'send', color: string) => void;
}) {
  return (
    <div
      data-graph-port={port}
      data-graph-node-id={nodeId}
      title={label}
      onPointerDown={(event) => {
        event.stopPropagation();
        event.preventDefault();
        onStartConnect(event, nodeId, port, color);
      }}
      className="absolute -right-2 z-20 h-4 w-4 rounded-full border-2 bg-white dark:bg-neutral-900 cursor-crosshair touch-none hover:scale-125 transition-transform"
      style={{ top: top - 8, borderColor: color }}
    />
  );
}

function PortLabel({ text, top }: { text: string; top: number }) {
  return (
    <span
      className="pointer-events-none absolute text-[8px] font-bold uppercase tracking-wider text-neutral-400 whitespace-nowrap bg-white/80 dark:bg-neutral-950/80 rounded px-0.5"
      style={{ right: -38, top: top - 5 }}
    >
      {text}
    </span>
  );
}

function GraphEditableName({ name, onCommit, className }: { name: string; onCommit: (name: string) => void; className?: string }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  useEffect(() => {
    if (!editing) setValue(name);
  }, [name, editing]);
  if (!editing) {
    return (
      <span className={`${className ?? ''} cursor-text truncate`} onDoubleClick={(event) => { event.stopPropagation(); setEditing(true); }} title="Double-click to rename">
        {name}
      </span>
    );
  }
  return (
    <input
      autoFocus
      value={value}
      aria-label="Channel name"
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        setEditing(false);
        const next = value.trim();
        if (next && next !== name) onCommit(next);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          setValue(name);
          setEditing(false);
        }
      }}
      className={`${className ?? ''} bg-white dark:bg-neutral-950 border border-emerald-500 rounded px-1 outline-none min-w-0`}
    />
  );
}

function NodeOutputSelect({ value, buses, exclude, onChange }: { value: string; buses: Bus[]; exclude?: string; onChange: (value: string) => void }) {
  return (
    <Dropdown
      options={[{ value: MASTER_BUS_ID, label: 'Master' }, ...buses.filter(bus => bus.id !== exclude).map(bus => ({ value: bus.id, label: bus.name }))]}
      value={value}
      onChange={onChange}
      align="right"
      triggerClassName="w-full flex items-center justify-between bg-neutral-200/70 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 rounded px-1.5 h-5 text-[9px] text-neutral-600 dark:text-neutral-300 hover:border-emerald-500 transition-colors cursor-pointer"
    />
  );
}

function NodeVolumeControl({ volume, color, label, onChange, automationTarget }: { volume: number; color: string; label: string; onChange: (volume: number) => void; automationTarget?: AutomationTarget }) {
  const { openMenu, menuElement } = useAutomationMenu();
  return (
    <label className="flex flex-col gap-0.5 min-w-0">
      <span className="flex items-center justify-between text-[8px] uppercase tracking-wider text-neutral-500">
        <span>Vol</span>
        <span data-fader-value className="font-mono tabular-nums">{formatDb(volumeToDb(volume))}</span>
      </span>
      <input
        type="range"
        min="0"
        max="1"
        step="0.001"
        value={volumeToFaderPosition(volume)}
        aria-label={`${label} volume`}
        aria-valuetext={formatDb(volumeToDb(volume))}
        title="Volume — double-click to reset to 0 dB; right-click for automation"
        onChange={(event) => onChange(faderPositionToVolume(parseFloat(event.target.value)))}
        onDoubleClick={() => onChange(1)}
        onContextMenu={automationTarget ? event => openMenu(event, automationTarget, volume) : undefined}
        {...sliderGesture(`Adjust ${label.toLowerCase()} volume`)}
        className={`w-full h-1 rounded appearance-none cursor-ew-resize bg-neutral-300 dark:bg-neutral-700 ${sliderThumb}`}
        style={{ accentColor: color }}
      />
      {menuElement}
    </label>
  );
}

function NodePanControl({ pan, label, onChange, automationTarget }: { pan: number; label: string; onChange: (pan: number) => void; automationTarget?: AutomationTarget }) {
  const { openMenu, menuElement } = useAutomationMenu();
  return (
    <label className="flex flex-col gap-0.5 min-w-0">
      <span className="flex items-center justify-between text-[8px] uppercase tracking-wider text-neutral-500">
        <span>Pan</span>
        <span data-pan-value className="font-mono tabular-nums">{formatPan(pan)}</span>
      </span>
      <input
        type="range"
        min="-1"
        max="1"
        step="0.01"
        value={pan}
        aria-label={`${label} pan`}
        aria-valuetext={formatPan(pan)}
        title="Pan — double-click to center; right-click for automation"
        onChange={(event) => onChange(snapPan(parseFloat(event.target.value)))}
        onDoubleClick={() => onChange(0)}
        onContextMenu={automationTarget ? event => openMenu(event, automationTarget, pan) : undefined}
        {...sliderGesture(`Adjust ${label.toLowerCase()} pan`)}
        className={`w-full h-1 rounded appearance-none cursor-ew-resize bg-neutral-300 dark:bg-neutral-700 accent-blue-500 ${sliderThumb} [&::-webkit-slider-thumb]:bg-blue-500 [&::-moz-range-thumb]:bg-blue-500`}
      />
      {menuElement}
    </label>
  );
}

function NodeFrame({
  nodeId,
  color,
  position,
  selected,
  onHeaderPointerDown,
  onSelect,
  header,
  controls,
  ports,
  children,
}: {
  nodeId: string;
  color: string;
  position: GraphPoint;
  selected?: boolean;
  onHeaderPointerDown: (event: React.PointerEvent, nodeId: string) => void;
  onSelect?: () => void;
  header: React.ReactNode;
  controls: React.ReactNode;
  ports?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      data-graph-node
      data-graph-node-id={nodeId}
      onClick={onSelect}
      onPointerDown={(event) => event.stopPropagation()}
      className={`absolute z-10 rounded-xl border-2 bg-white dark:bg-neutral-900 shadow-xl ${selected ? 'ring-2 ring-emerald-400' : ''}`}
      style={{ left: position.x, top: position.y, width: GRAPH_NODE_WIDTH, borderColor: color }}
    >
      <div
        onPointerDown={(event) => onHeaderPointerDown(event, nodeId)}
        className="cursor-grab active:cursor-grabbing select-none rounded-t-[10px]"
        style={{ background: `linear-gradient(to bottom, ${color}22, transparent)` }}
      >
        <div className="flex items-center gap-2 px-3 pt-2 h-8">
          <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: color }} />
          <div className="flex-1 min-w-0 flex items-center gap-1.5">{header}</div>
        </div>
        <div className="flex items-center gap-1.5 px-3 h-9">{controls}</div>
      </div>
      {children}
      {ports}
    </div>
  );
}

const GraphTrackNode = React.memo(function GraphTrackNode({
  track,
  buses,
  position,
  selected,
  onHeaderPointerDown,
  onStartConnect,
}: {
  track: Track;
  buses: Bus[];
  position: GraphPoint;
  selected: boolean;
  onHeaderPointerDown: (event: React.PointerEvent, nodeId: string) => void;
  onStartConnect: (event: React.PointerEvent, nodeId: string, port: 'out' | 'send', color: string) => void;
}) {
  const { updateTrack, setTrackOutput, addSend, updateSend, removeSend, selectTrack } = useDAWStore(useShallow(state => ({
    updateTrack: state.updateTrack,
    setTrackOutput: state.setTrackOutput,
    addSend: state.addSend,
    updateSend: state.updateSend,
    removeSend: state.removeSend,
    selectTrack: state.selectTrack,
  })));
  const { openMenu, menuElement } = useAutomationMenu();
  const nodeId = graphTrackNodeId(track.id);
  const sends = effectiveSends(track, buses);
  const availableBuses = buses.filter(bus => !sends.some(send => send.busId === bus.id));

  const setSendLevel = (send: EffectiveSend, level: number) => {
    if (send.legacyField) {
      updateTrack(track.id, { [send.legacyField]: level });
    } else {
      updateSend(track.id, send.id, { level });
    }
  };
  const disconnectSend = (send: EffectiveSend) => {
    if (send.legacyField) {
      updateTrack(track.id, { [send.legacyField]: 0 });
    } else {
      removeSend(track.id, send.id);
    }
  };

  return (
    <NodeFrame
      nodeId={nodeId}
      color={track.color}
      position={position}
      selected={selected}
      onHeaderPointerDown={onHeaderPointerDown}
      onSelect={() => selectTrack(track.id)}
      header={
        <>
          <GraphEditableName name={track.name || 'Track'} onCommit={(name) => updateTrack(track.id, { name })} className="text-xs font-bold text-neutral-700 dark:text-neutral-200" />
          <span className="text-[8px] font-bold uppercase px-1 rounded bg-neutral-200 dark:bg-neutral-800 text-neutral-500 shrink-0">{track.type}</span>
        </>
      }
      controls={
        <>
          <button
            type="button"
            aria-label={`Mute ${track.name}`}
            aria-pressed={track.isMuted}
            className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold shrink-0 ${track.isMuted ? 'bg-orange-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
            onClick={(event) => { event.stopPropagation(); updateTrack(track.id, { isMuted: !track.isMuted }); }}
          >M</button>
          <button
            type="button"
            aria-label={`Solo ${track.name}`}
            aria-pressed={track.isSolo}
            className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold shrink-0 ${track.isSolo ? 'bg-emerald-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
            onClick={(event) => { event.stopPropagation(); updateTrack(track.id, { isSolo: !track.isSolo }); }}
          >S</button>
          <div className="flex-1 min-w-4">
            <NodeMeter kind="track" id={track.id} color={track.color} />
          </div>
        </>
      }
      ports={
        <>
          <OutputPort nodeId={nodeId} port="out" top={PORT_OUT_Y} color={track.color} label="Output route — drag to Master or a Bus" onStartConnect={onStartConnect} />
          <OutputPort nodeId={nodeId} port="send" top={PORT_SEND_Y} color={track.color} label="Send — drag to a Bus to add a send" onStartConnect={onStartConnect} />
          <PortLabel text="OUT" top={PORT_OUT_Y} />
          <PortLabel text="SEND" top={PORT_SEND_Y} />
        </>
      }
    >
      <div className="px-3 pb-3 flex flex-col gap-2">
        <NodeOutputSelect value={track.outputBus ?? MASTER_BUS_ID} buses={buses} onChange={value => setTrackOutput(track.id, value)} />
        <div className="grid grid-cols-2 gap-2">
          <NodeVolumeControl
            volume={track.volume}
            color={track.color}
            label={track.name || 'Track'}
            onChange={value => updateTrack(track.id, { volume: value })}
            automationTarget={trackAutomationTarget(track.id, 'volume')}
          />
          <NodePanControl
            pan={track.pan}
            label={track.name || 'Track'}
            onChange={value => updateTrack(track.id, { pan: value })}
            automationTarget={trackAutomationTarget(track.id, 'pan')}
          />
        </div>
        <EffectRack target={{ kind: 'track', id: track.id }} effects={track.insertEffects ?? []} trackType={track.type} />
        <div className="flex flex-col gap-1 w-full">
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-bold uppercase tracking-wider text-neutral-400">Sends</span>
            <Dropdown
              options={availableBuses.map(bus => ({ value: bus.id, label: bus.name }))}
              value=""
              disabled={availableBuses.length === 0}
              onChange={value => addSend(track.id, value as string)}
              align="right"
              triggerClassName={`flex items-center justify-center w-4 h-4 rounded text-neutral-400 hover:text-emerald-500 hover:bg-neutral-300 dark:hover:bg-neutral-700 transition-colors cursor-pointer ${availableBuses.length === 0 ? 'opacity-30 pointer-events-none' : ''}`}
              trigger={<Plus size={11} />}
            />
          </div>
          {sends.length === 0 && <span className="text-[9px] text-neutral-400 italic">No sends</span>}
          {sends.map(send => {
            const bus = buses.find(candidate => candidate.id === send.busId);
            const automationTarget = send.legacyField
              ? trackAutomationTarget(track.id, send.legacyField)
              : sendAutomationTarget(track.id, send.id);
            return (
              <div key={send.id} data-graph-send={send.id} className="flex flex-col gap-0.5 bg-neutral-200/60 dark:bg-neutral-800/60 rounded px-1.5 py-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[9px] truncate text-neutral-600 dark:text-neutral-300 flex items-center gap-1 min-w-0">
                    <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ background: bus?.color ?? '#888' }} />
                    <span className="truncate">{bus?.name ?? 'Bus'}</span>
                    {send.legacyField && <span className="text-[7px] font-bold uppercase text-amber-600 dark:text-amber-400 shrink-0">legacy</span>}
                  </span>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <span data-send-value className="text-[9px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400 w-7 text-right">
                      {Math.round(send.level * 100)}%
                    </span>
                    {!send.legacyField && (
                      <button
                        type="button"
                        aria-label={`Toggle pre-fader for ${bus?.name ?? 'bus'} send`}
                        onClick={(event) => { event.stopPropagation(); updateSend(track.id, send.id, { preFader: !send.preFader }); }}
                        className={`text-[8px] font-bold px-1 rounded ${send.preFader ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400' : 'bg-neutral-400/20 text-neutral-500'}`}
                        title={send.preFader ? 'Pre-fader' : 'Post-fader'}
                      >
                        {send.preFader ? 'PRE' : 'POST'}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Disconnect send to ${bus?.name ?? 'bus'}`}
                      onClick={(event) => { event.stopPropagation(); disconnectSend(send); }}
                      className="text-neutral-400 hover:text-red-500"
                    >
                      <X size={9} />
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={send.level}
                  aria-label={`Send level to ${bus?.name ?? 'bus'}`}
                  aria-valuetext={`${Math.round(send.level * 100)}%`}
                  title="Send amount — double-click to clear; right-click for automation"
                  onChange={(event) => setSendLevel(send, parseFloat(event.target.value))}
                  onDoubleClick={() => setSendLevel(send, 0)}
                  onContextMenu={event => openMenu(event, automationTarget, send.level)}
                  {...sliderGesture('Adjust send level')}
                  className={`w-full h-1 accent-emerald-500 bg-neutral-300 dark:bg-neutral-700 rounded appearance-none cursor-ew-resize ${sliderThumb} [&::-webkit-slider-thumb]:bg-emerald-500 [&::-moz-range-thumb]:bg-emerald-500`}
                />
              </div>
            );
          })}
        </div>
      </div>
      {menuElement}
    </NodeFrame>
  );
});

const GraphBusNode = React.memo(function GraphBusNode({
  bus,
  buses,
  position,
  onHeaderPointerDown,
  onStartConnect,
}: {
  bus: Bus;
  buses: Bus[];
  position: GraphPoint;
  onHeaderPointerDown: (event: React.PointerEvent, nodeId: string) => void;
  onStartConnect: (event: React.PointerEvent, nodeId: string, port: 'out' | 'send', color: string) => void;
  key?: React.Key;
}) {
  const { updateBus, deleteBus, setBusOutput } = useDAWStore(useShallow(state => ({
    updateBus: state.updateBus,
    deleteBus: state.deleteBus,
    setBusOutput: state.setBusOutput,
  })));
  const nodeId = graphBusNodeId(bus.id);
  return (
    <NodeFrame
      nodeId={nodeId}
      color={bus.color}
      position={position}
      onHeaderPointerDown={onHeaderPointerDown}
      header={
        <>
          <GraphEditableName name={bus.name} onCommit={(name) => updateBus(bus.id, { name })} className="text-xs font-bold text-neutral-700 dark:text-neutral-200" />
          <span className="text-[8px] font-bold uppercase px-1 rounded bg-neutral-200 dark:bg-neutral-800 text-neutral-500 shrink-0">Bus</span>
        </>
      }
      controls={
        <>
          <button
            type="button"
            aria-label={`Mute ${bus.name}`}
            aria-pressed={bus.isMuted}
            className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold shrink-0 ${bus.isMuted ? 'bg-orange-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
            onClick={(event) => { event.stopPropagation(); updateBus(bus.id, { isMuted: !bus.isMuted }); }}
          >M</button>
          <button
            type="button"
            aria-label={`Solo ${bus.name}`}
            aria-pressed={bus.isSolo}
            className={`w-6 h-6 rounded flex items-center justify-center text-xs font-bold shrink-0 ${bus.isSolo ? 'bg-emerald-500 text-white' : 'bg-neutral-300 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}
            onClick={(event) => { event.stopPropagation(); updateBus(bus.id, { isSolo: !bus.isSolo }); }}
          >S</button>
          <div className="flex-1 min-w-4">
            <NodeMeter kind="bus" id={bus.id} color={bus.color} />
          </div>
          <button
            type="button"
            aria-label={`Delete bus ${bus.name}`}
            onClick={(event) => { event.stopPropagation(); deleteBus(bus.id); }}
            className="text-neutral-400 hover:text-red-500 shrink-0"
          >
            <Trash2 size={11} />
          </button>
        </>
      }
      ports={
        <>
          <InputPort nodeId={nodeId} />
          <OutputPort nodeId={nodeId} port="out" top={PORT_OUT_Y} color={bus.color} label="Output route — drag to Master or another Bus" onStartConnect={onStartConnect} />
          <PortLabel text="OUT" top={PORT_OUT_Y} />
        </>
      }
    >
      <div className="px-3 pb-3 flex flex-col gap-2">
        <NodeOutputSelect value={bus.outputBus} buses={buses} exclude={bus.id} onChange={value => setBusOutput(bus.id, value)} />
        <div className="grid grid-cols-2 gap-2">
          <NodeVolumeControl
            volume={bus.volume}
            color={bus.color}
            label={bus.name}
            onChange={value => updateBus(bus.id, { volume: value })}
            automationTarget={busAutomationTarget(bus.id, 'volume')}
          />
          <NodePanControl
            pan={bus.pan}
            label={bus.name}
            onChange={value => updateBus(bus.id, { pan: value })}
            automationTarget={busAutomationTarget(bus.id, 'pan')}
          />
        </div>
        <EffectRack target={{ kind: 'bus', id: bus.id }} effects={bus.insertEffects} />
      </div>
    </NodeFrame>
  );
});

const GraphMasterNode = React.memo(function GraphMasterNode({
  position,
  masterVolume,
  masterInserts,
  onHeaderPointerDown,
}: {
  position: GraphPoint;
  masterVolume: number;
  masterInserts: Track['insertEffects'];
  onHeaderPointerDown: (event: React.PointerEvent, nodeId: string) => void;
}) {
  const setMasterVolume = useDAWStore(state => state.setMasterVolume);
  const nodeId = graphMasterNodeId();
  return (
    <NodeFrame
      nodeId={nodeId}
      color="#ef4444"
      position={position}
      onHeaderPointerDown={onHeaderPointerDown}
      header={
        <>
          <span className="text-xs font-bold text-red-600 dark:text-red-400">MASTER</span>
          <span className="text-[8px] font-bold uppercase px-1 rounded bg-red-500/15 text-red-500 shrink-0">Output</span>
        </>
      }
      controls={
        <div className="flex-1 min-w-4">
          <NodeMeter kind="master" color="#ef4444" />
        </div>
      }
      ports={<InputPort nodeId={nodeId} />}
    >
      <div className="px-3 pb-3 flex flex-col gap-2">
        <NodeVolumeControl
          volume={masterVolume}
          color="#ef4444"
          label="Master"
          onChange={setMasterVolume}
          automationTarget={masterAutomationTarget('volume')}
        />
        <EffectRack target={{ kind: 'master' }} effects={masterInserts ?? []} />
        <div className="text-[8px] uppercase tracking-wider text-neutral-400 flex items-center justify-between">
          <span>Output</span>
          <span className="font-mono normal-case text-neutral-500">→ Speakers</span>
        </div>
      </div>
    </NodeFrame>
  );
});

export function MixerGraph() {
  const { tracks, buses, masterVolume, masterInserts, selectedTrackId, updateTrack, setTrackOutput, setBusOutput, addSend, updateSend, removeSend } = useDAWStore(useShallow(state => ({
    tracks: state.tracks,
    buses: state.buses,
    masterVolume: state.masterVolume,
    masterInserts: state.masterInserts,
    selectedTrackId: state.selectedTrackId,
    updateTrack: state.updateTrack,
    setTrackOutput: state.setTrackOutput,
    setBusOutput: state.setBusOutput,
    addSend: state.addSend,
    updateSend: state.updateSend,
    removeSend: state.removeSend,
  })));
  const { openMenu: openAutomationMenu, menuElement: automationMenuElement } = useAutomationMenu();

  const defaults = useMemo(() => defaultGraphPositions(tracks, buses), [tracks, buses]);
  const [positions, setPositions] = useState<GraphNodePositions>(() => loadGraphLayout());
  const positionsRef = useRef(positions);
  positionsRef.current = positions;

  const resolvedPositions = useMemo(() => {
    const result: GraphNodePositions = {};
    for (const track of tracks) {
      const id = graphTrackNodeId(track.id);
      result[id] = positions[id] ?? defaults[id] ?? { x: 40, y: 60 };
    }
    for (const bus of buses) {
      const id = graphBusNodeId(bus.id);
      result[id] = positions[id] ?? defaults[id] ?? { x: 500, y: 60 };
    }
    const masterId = graphMasterNodeId();
    result[masterId] = positions[masterId] ?? defaults[masterId] ?? { x: 960, y: 60 };
    return result;
  }, [tracks, buses, positions, defaults]);
  const resolvedPositionsRef = useRef(resolvedPositions);
  resolvedPositionsRef.current = resolvedPositions;

  const edges = useMemo(() => buildMixerGraphEdges(tracks, buses), [tracks, buses]);
  const flowEdges = useMemo<SignalFlowEdge[]>(() => edges.map(edge => {
    const anchors = edgeAnchors(edge, resolvedPositions);
    const [c1, c2] = curveControls(anchors.start, anchors.end);
    const geometry = {
      id: edge.id,
      color: edge.color,
      kind: edge.kind,
      level: edge.level,
      sourceKind: edge.sourceKind,
      sourceId: edge.sourceId,
      start: { x: anchors.start.x, y: anchors.start.y },
      c1,
      c2,
      end: { x: anchors.end.x, y: anchors.end.y },
    };
    return { ...geometry, length: flowCurveLength(geometry) };
  }), [edges, resolvedPositions]);
  const flowEdgesRef = useRef(flowEdges);
  flowEdgesRef.current = flowEdges;

  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const selectedEdgeRef = useRef<string | null>(selectedEdgeId);
  selectedEdgeRef.current = selectedEdgeId;
  const [view, setView] = useState({ x: 24, y: 24, zoom: 0.85 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const canvasRef = useRef<HTMLDivElement>(null);
  const flowCanvasRef = useRef<HTMLCanvasElement>(null);
  useSignalFlow(canvasRef, flowCanvasRef, flowEdgesRef, viewRef, selectedEdgeRef);

  const [pending, setPending] = useState<{
    sourceNodeId: string;
    sourcePort: 'out' | 'send';
    from: GraphPoint;
    to: GraphPoint;
    color: string;
  } | null>(null);

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const rect = element.getBoundingClientRect();
        const mx = event.clientX - rect.left;
        const my = event.clientY - rect.top;
        setView(prev => {
          const zoom = clampZoom(prev.zoom * Math.exp(-event.deltaY * 0.0015));
          const worldX = (mx - prev.x) / prev.zoom;
          const worldY = (my - prev.y) / prev.zoom;
          return { zoom, x: mx - worldX * zoom, y: my - worldY * zoom };
        });
      } else {
        setView(prev => ({ ...prev, x: prev.x - event.deltaX, y: prev.y - event.deltaY }));
      }
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const startPan = (event: React.PointerEvent) => {
    if (event.button !== 0 && event.button !== 1) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-graph-node],[data-graph-edge],[data-graph-hud]')) return;
    setSelectedEdgeId(null);
    const startX = event.clientX;
    const startY = event.clientY;
    const startView = { ...viewRef.current };
    let raf = 0;
    let latestEvent: PointerEvent | null = null;
    const applyPan = () => {
      raf = 0;
      if (!latestEvent) return;
      setView({ ...startView, x: startView.x + latestEvent.clientX - startX, y: startView.y + latestEvent.clientY - startY });
    };
    const onMove = (moveEvent: PointerEvent) => {
      latestEvent = moveEvent;
      if (!raf) raf = requestAnimationFrame(applyPan);
    };
    const cleanup = () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const startNodeDrag = useCallback((event: React.PointerEvent, nodeId: string) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button,input,select,textarea,[role="switch"]')) return;
    event.preventDefault();
    event.stopPropagation();
    const startClient = { x: event.clientX, y: event.clientY };
    const startPos = resolvedPositionsRef.current[nodeId] ?? { x: 0, y: 0 };
    const zoom = viewRef.current.zoom;
    let raf = 0;
    let nextPos = startPos;
    const applyDrag = () => {
      raf = 0;
      const updated = { ...positionsRef.current, [nodeId]: nextPos };
      positionsRef.current = updated;
      setPositions(updated);
    };
    const onMove = (moveEvent: PointerEvent) => {
      nextPos = {
        x: startPos.x + (moveEvent.clientX - startClient.x) / zoom,
        y: startPos.y + (moveEvent.clientY - startClient.y) / zoom,
      };
      if (!raf) raf = requestAnimationFrame(applyDrag);
    };
    const cleanup = () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    const onUp = () => {
      if (raf) { cancelAnimationFrame(raf); applyDrag(); }
      saveGraphLayout(positionsRef.current);
      cleanup();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, []);

  const startConnect = useCallback((event: React.PointerEvent, nodeId: string, port: 'out' | 'send', color: string) => {
    if (event.button !== 0) return;
    const position = resolvedPositionsRef.current[nodeId] ?? { x: 0, y: 0 };
    const from = outputAnchor(nodeId, position, port === 'send' ? 'send' : 'out');
    const startClient = { x: event.clientX, y: event.clientY };
    const zoom = viewRef.current.zoom;
    setSelectedEdgeId(null);
    setPending({ sourceNodeId: nodeId, sourcePort: port, from, to: from, color });

    let raf = 0;
    let latestTo: GraphPoint = from;
    const applyPending = () => {
      raf = 0;
      const nextTo = latestTo;
      setPending(prev => (prev ? { ...prev, to: nextTo } : prev));
    };
    const onMove = (moveEvent: PointerEvent) => {
      latestTo = {
        x: from.x + (moveEvent.clientX - startClient.x) / zoom,
        y: from.y + (moveEvent.clientY - startClient.y) / zoom,
      };
      if (!raf) raf = requestAnimationFrame(applyPending);
    };
    const cleanup = () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      setPending(null);
    };
    const onCancel = () => cleanup();
    const onUp = (upEvent: PointerEvent) => {
      const element = document.elementFromPoint(upEvent.clientX, upEvent.clientY) as HTMLElement | null;
      const targetElement = element?.closest('[data-graph-input],[data-graph-node]') as HTMLElement | null;
      const targetNodeId = targetElement?.dataset.graphNodeId ?? null;
      if (targetNodeId) {
        const state = useDAWStore.getState();
        const plan = planGraphConnection({
          sourceNodeId: nodeId,
          sourcePort: port,
          targetNodeId,
          tracks: state.tracks,
          buses: state.buses,
        });
        if (plan) {
          if (plan.kind === 'set-track-output') {
            setTrackOutput(plan.trackId, plan.targetId);
            setSelectedEdgeId(graphOutputEdgeId('track', plan.trackId));
          } else if (plan.kind === 'set-bus-output') {
            setBusOutput(plan.busId, plan.targetId);
            setSelectedEdgeId(graphOutputEdgeId('bus', plan.busId));
          } else {
            const existing = new Set((useDAWStore.getState().tracks.find(track => track.id === plan.trackId)?.sends ?? []).map(send => send.id));
            addSend(plan.trackId, plan.busId);
            const created = (useDAWStore.getState().tracks.find(track => track.id === plan.trackId)?.sends ?? []).find(send => !existing.has(send.id));
            if (created) setSelectedEdgeId(graphSendEdgeId(plan.trackId, created.id));
          }
        }
      }
      cleanup();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }, [addSend, setBusOutput, setTrackOutput]);

  const zoomBy = (factor: number) => {
    const element = canvasRef.current;
    const rect = element?.getBoundingClientRect();
    const cx = rect ? rect.width / 2 : 0;
    const cy = rect ? rect.height / 2 : 0;
    setView(prev => {
      const zoom = clampZoom(prev.zoom * factor);
      const worldX = (cx - prev.x) / prev.zoom;
      const worldY = (cy - prev.y) / prev.zoom;
      return { zoom, x: cx - worldX * zoom, y: cy - worldY * zoom };
    });
  };

  const fitView = () => {
    const element = canvasRef.current;
    if (!element) return;
    const nodeIds = [
      ...tracks.map(track => graphTrackNodeId(track.id)),
      ...buses.map(bus => graphBusNodeId(bus.id)),
      graphMasterNodeId(),
    ];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const id of nodeIds) {
      const point = resolvedPositions[id];
      if (!point) continue;
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x + GRAPH_NODE_WIDTH);
      maxY = Math.max(maxY, point.y + 360);
    }
    if (!Number.isFinite(minX)) {
      setView({ x: 24, y: 24, zoom: 0.85 });
      return;
    }
    const rect = element.getBoundingClientRect();
    const pad = 48;
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    const zoom = clampZoom(Math.min((rect.width - pad * 2) / width, (rect.height - pad * 2) / height, 1.2));
    setView({
      zoom,
      x: (rect.width - width * zoom) / 2 - minX * zoom,
      y: (rect.height - height * zoom) / 2 - minY * zoom,
    });
  };

  const resetLayout = () => {
    clearGraphLayout();
    setPositions({});
    positionsRef.current = {};
    setSelectedEdgeId(null);
    setView({ x: 24, y: 24, zoom: 0.85 });
  };

  const selectedEdge = edges.find(edge => edge.id === selectedEdgeId) ?? null;
  const sourceName = (edge: MixerGraphEdge) => {
    if (edge.sourceKind === 'track') return tracks.find(track => track.id === edge.sourceId)?.name ?? 'Track';
    return buses.find(bus => bus.id === edge.sourceId)?.name ?? 'Bus';
  };
  const targetName = (edge: MixerGraphEdge) => (edge.targetId === MASTER_BUS_ID ? 'Master' : buses.find(bus => bus.id === edge.targetId)?.name ?? 'Bus');

  const setEdgeSendLevel = (edge: MixerGraphEdge, level: number) => {
    if (edge.legacyField) {
      updateTrack(edge.sourceId, edge.legacyField === 'reverb' ? { reverb: level } : { delay: level });
    } else if (edge.sendId) {
      updateSend(edge.sourceId, edge.sendId, { level });
    }
  };
  const edgeAutomationTarget = (edge: MixerGraphEdge): AutomationTarget | undefined => {
    if (edge.kind !== 'send') return undefined;
    if (edge.legacyField) return trackAutomationTarget(edge.sourceId, edge.legacyField);
    if (edge.sendId) return sendAutomationTarget(edge.sourceId, edge.sendId);
    return undefined;
  };
  const disconnectEdge = (edge: MixerGraphEdge) => {
    if (edge.kind === 'send') {
      if (edge.legacyField) {
        updateTrack(edge.sourceId, edge.legacyField === 'reverb' ? { reverb: 0 } : { delay: 0 });
      } else if (edge.sendId) {
        removeSend(edge.sourceId, edge.sendId);
      }
    } else if (edge.targetId !== MASTER_BUS_ID) {
      if (edge.sourceKind === 'track') setTrackOutput(edge.sourceId, MASTER_BUS_ID);
      else setBusOutput(edge.sourceId, MASTER_BUS_ID);
    }
    setSelectedEdgeId(null);
  };

  return (
    <div
      ref={canvasRef}
      data-mixer-graph
      onPointerDown={startPan}
      className="relative flex-1 min-h-0 overflow-hidden bg-neutral-50 dark:bg-neutral-950 cursor-grab active:cursor-grabbing touch-none"
      style={{
        backgroundImage: 'radial-gradient(circle, rgba(120,120,120,0.28) 1px, transparent 1px)',
        backgroundSize: `${24 * view.zoom}px ${24 * view.zoom}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
    >
      <canvas
        ref={flowCanvasRef}
        aria-hidden="true"
        className="mixer-edge-flow pointer-events-none absolute inset-0 z-[1] h-full w-full"
      />
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`, zIndex: 0 }}
      >
        <svg className="absolute left-0 top-0 overflow-visible" width="1" height="1" aria-hidden="true" style={{ pointerEvents: 'none' }}>
          {edges.map(edge => (
            <SignalEdge
              key={edge.id}
              edge={edge}
              anchors={edgeAnchors(edge, resolvedPositions)}
              selected={selectedEdgeId === edge.id}
              onSelect={setSelectedEdgeId}
            />
          ))}
          {pending && (
            <>
              <path d={curvePath(pending.from, pending.to)} fill="none" stroke={pending.color} strokeWidth={2.5} strokeDasharray="5 5" strokeLinecap="round" opacity={0.9} />
              <circle cx={pending.to.x} cy={pending.to.y} r={4} fill={pending.color} />
            </>
          )}
        </svg>
      </div>

      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`, zIndex: 2 }}
      >
        {tracks.map(track => (
          <GraphTrackNode
            key={track.id}
            track={track}
            buses={buses}
            position={resolvedPositions[graphTrackNodeId(track.id)]}
            selected={selectedTrackId === track.id}
            onHeaderPointerDown={startNodeDrag}
            onStartConnect={startConnect}
          />
        ))}
        {buses.map(bus => (
          <GraphBusNode
            key={bus.id}
            bus={bus}
            buses={buses}
            position={resolvedPositions[graphBusNodeId(bus.id)]}
            onHeaderPointerDown={startNodeDrag}
            onStartConnect={startConnect}
          />
        ))}
        <GraphMasterNode
          position={resolvedPositions[graphMasterNodeId()]}
          masterVolume={masterVolume}
          masterInserts={masterInserts}
          onHeaderPointerDown={startNodeDrag}
        />
      </div>

      {selectedEdge && (
        <div
          data-graph-hud
          data-graph-edge-inspector={selectedEdge.id}
          onPointerDown={(event) => event.stopPropagation()}
          className="absolute top-2 left-2 z-30 flex items-center gap-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white/95 dark:bg-neutral-900/95 shadow-lg px-2.5 py-1.5 text-[10px]"
        >
          <span className="font-bold text-neutral-700 dark:text-neutral-200 max-w-32 truncate">{sourceName(selectedEdge)}</span>
          <span className="text-neutral-400">→</span>
          <span className="font-bold text-neutral-700 dark:text-neutral-200 max-w-32 truncate">{targetName(selectedEdge)}</span>
          {selectedEdge.kind === 'send' ? (
            <>
              <span className="text-[8px] font-bold uppercase px-1 rounded bg-neutral-200 dark:bg-neutral-800 text-neutral-500">
                {selectedEdge.preFader ? 'Pre' : 'Post'}
              </span>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={selectedEdge.level}
                aria-label="Selected connection send level"
                aria-valuetext={`${Math.round(selectedEdge.level * 100)}%`}
                title="Send amount — right-click for automation"
                onChange={(event) => setEdgeSendLevel(selectedEdge, parseFloat(event.target.value))}
                onDoubleClick={() => setEdgeSendLevel(selectedEdge, 0)}
                onContextMenu={event => {
                  const target = edgeAutomationTarget(selectedEdge);
                  if (target) openAutomationMenu(event, target, selectedEdge.level);
                }}
                {...sliderGesture('Adjust send level')}
                className={`w-24 h-1 accent-emerald-500 bg-neutral-300 dark:bg-neutral-700 rounded appearance-none cursor-ew-resize ${sliderThumb} [&::-webkit-slider-thumb]:bg-emerald-500 [&::-moz-range-thumb]:bg-emerald-500`}
              />
              <span data-send-value className="font-mono tabular-nums text-neutral-500 w-7 text-right">{Math.round(selectedEdge.level * 100)}%</span>
              {!selectedEdge.legacyField && selectedEdge.sendId && (
                <button
                  type="button"
                  onClick={() => updateSend(selectedEdge.sourceId, selectedEdge.sendId!, { preFader: !selectedEdge.preFader })}
                  className={`text-[8px] font-bold px-1 rounded ${selectedEdge.preFader ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400' : 'bg-neutral-400/20 text-neutral-500'}`}
                >
                  {selectedEdge.preFader ? 'PRE' : 'POST'}
                </button>
              )}
              <button
                type="button"
                onClick={() => disconnectEdge(selectedEdge)}
                className="text-red-500 hover:text-red-600 font-bold px-1.5 py-0.5 rounded hover:bg-red-500/10"
              >
                Disconnect
              </button>
            </>
          ) : (
            selectedEdge.targetId !== MASTER_BUS_ID && (
              <button
                type="button"
                onClick={() => disconnectEdge(selectedEdge)}
                className="text-neutral-600 dark:text-neutral-300 hover:text-emerald-500 font-bold px-1.5 py-0.5 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800"
              >
                Route to Master
              </button>
            )
          )}
          <button type="button" aria-label="Close connection inspector" onClick={() => setSelectedEdgeId(null)} className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200">
            <X size={12} />
          </button>
        </div>
      )}

      {automationMenuElement}

      <div
        data-graph-hud
        onPointerDown={(event) => event.stopPropagation()}
        className="absolute top-2 right-2 z-30 flex items-center gap-1 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white/95 dark:bg-neutral-900/95 shadow-lg px-1.5 py-1 text-neutral-600 dark:text-neutral-300"
      >
        <button type="button" aria-label="Zoom out graph" title="Zoom out" onClick={() => zoomBy(0.86)} className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800">
          <Minus size={12} />
        </button>
        <span className="text-[9px] font-mono tabular-nums w-9 text-center">{Math.round(view.zoom * 100)}%</span>
        <button type="button" aria-label="Zoom in graph" title="Zoom in" onClick={() => zoomBy(1.16)} className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800">
          <Plus size={12} />
        </button>
        <span className="w-px h-4 bg-neutral-300 dark:bg-neutral-700 mx-0.5" />
        <button type="button" aria-label="Fit graph to view" title="Fit all nodes" onClick={fitView} className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800">
          <Maximize2 size={12} />
        </button>
        <button type="button" aria-label="Reset graph layout" title="Reset node positions" onClick={resetLayout} className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800">
          <RotateCcw size={12} />
        </button>
      </div>

      <div className="pointer-events-none absolute bottom-2 left-2 z-20 text-[9px] text-neutral-500 dark:text-neutral-400 bg-white/75 dark:bg-neutral-900/75 rounded px-1.5 py-0.5">
        Drag ports to connect · Scroll to pan · Ctrl+scroll to zoom
      </div>
    </div>
  );
}
