import React, { useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Activity, Eye, EyeOff, Power, Trash2 } from 'lucide-react';
import {
  useDAWStore,
  type AutomationLane,
  type AutomationPoint,
  beginGesture,
  cancelGesture,
  commitGesture,
} from '../../store/dawStore';
import {
  automationActualValue,
  automationTargetKey,
  describeAutomationTarget,
  evaluateAutomationLane,
  formatAutomationValue,
  listAutomationTargets,
  type AutomationContext,
  type AutomationDescriptor,
} from '../../lib/automation';
import { paramToNorm } from '../../lib/plugins/params';
import { startPointerDrag } from '../../lib/pointerDrag';
import { Dropdown } from '../ui/Dropdown';

const LANE_HEIGHT = 96;
const PAD = 8;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function filterLanesForTrack(lanes: AutomationLane[], trackId: string, firstTrackId: string | undefined): AutomationLane[] {
  return lanes.filter(lane => lane.target.trackId === trackId || (trackId === firstTrackId && !lane.target.trackId));
}

function buildAutomationPath(points: AutomationPoint[], zoom: number): string {
  if (points.length === 0) return '';
  const x = (beat: number) => beat * zoom;
  const y = (value: number) => PAD + (1 - clamp01(value)) * (LANE_HEIGHT - 2 * PAD);
  const commands: string[] = [];
  const first = points[0];
  commands.push(`M 0 ${y(first.value).toFixed(2)}`);
  commands.push(`L ${x(first.beat).toFixed(2)} ${y(first.value).toFixed(2)}`);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const samples = a.curve === 'linear' ? 1 : 10;
    for (let s = 1; s <= samples; s++) {
      const t = s / samples;
      const beat = a.beat + (b.beat - a.beat) * t;
      let value: number;
      if (a.curve === 'hold') value = s === samples ? b.value : a.value;
      else if (a.curve === 'exp' && a.value > 0 && b.value > 0) value = a.value * Math.pow(b.value / a.value, t);
      else value = a.value + (b.value - a.value) * t;
      commands.push(`L ${x(beat).toFixed(2)} ${y(value).toFixed(2)}`);
    }
  }
  return commands.join(' ');
}

export function AutomationPicker({ trackId }: { trackId: string }) {
  const { tracks, buses, masterInserts, masterVolume, addAutomationLane } = useDAWStore(useShallow(state => ({
    tracks: state.tracks,
    buses: state.buses,
    masterInserts: state.masterInserts,
    masterVolume: state.masterVolume,
    addAutomationLane: state.addAutomationLane,
  })));
  const ctx: AutomationContext = { tracks, buses, masterInserts, masterVolume };
  const descriptors = useMemo(
    () => listAutomationTargets(ctx).filter(descriptor => descriptor.target.trackId === trackId || (!descriptor.target.trackId && !descriptor.target.busId)),
    [tracks, buses, masterInserts, masterVolume, trackId],
  );
  const options = descriptors.map(descriptor => ({ value: descriptor.key, label: descriptor.label }));
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <Dropdown
        options={options}
        value=""
        onChange={(value) => {
          const descriptor = descriptors.find(candidate => candidate.key === value);
          if (!descriptor) return;
          addAutomationLane(descriptor.target, paramToNorm(descriptor.spec, Number(descriptor.spec.default)));
        }}
        align="right"
        ariaLabel="Add automation lane"
        triggerClassName="p-1 text-neutral-500 hover:text-emerald-500 dark:text-neutral-400 dark:hover:text-emerald-400 transition-colors cursor-pointer"
        trigger={<Activity size={12} aria-hidden="true" />}
      />
    </div>
  );
}

export function AutomationSidebarLanes({ trackId }: { trackId: string }) {
  const { lanes, tracks, buses, masterInserts, masterVolume, firstTrackId, updateLane, removeLane } = useDAWStore(useShallow(state => ({
    lanes: state.automationLanes,
    tracks: state.tracks,
    buses: state.buses,
    masterInserts: state.masterInserts,
    masterVolume: state.masterVolume,
    firstTrackId: state.tracks[0]?.id,
    updateLane: state.updateAutomationLane,
    removeLane: state.removeAutomationLane,
  })));
  const lanesCtx = useMemo<AutomationContext>(() => ({ tracks, buses, masterInserts, masterVolume }), [tracks, buses, masterInserts, masterVolume]);
  const relevant = filterLanesForTrack(lanes, trackId, firstTrackId);
  if (relevant.length === 0) return null;
  return (
    <>
      {relevant.map(lane => {
        const descriptor = listAutomationTargets(lanesCtx).find(candidate => automationTargetKey(candidate.target) === automationTargetKey(lane.target));
        const label = descriptor?.label ?? describeAutomationTarget(lane.target, lanesCtx);
        const current = evaluateAutomationLane(lane, 0, 0.5);
        return (
          <div
            key={lane.id}
            className={`h-24 border-b border-neutral-300 dark:border-neutral-800 px-3 flex flex-col justify-center gap-1.5 ${lane.visible ? 'bg-neutral-100/80 dark:bg-neutral-900/80' : 'bg-neutral-200/40 dark:bg-neutral-950/40 opacity-60'}`}
          >
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-500">AUTO</span>
              <span className="text-[11px] font-semibold truncate flex-1 text-neutral-700 dark:text-neutral-200" title={label}>{label}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[9px] font-mono text-neutral-500 truncate">
                {lane.points.length} pts{lane.armed && descriptor ? ` · ${formatAutomationValue(descriptor, current)}` : ''}
              </span>
              <div className="flex items-center gap-1">
                <button
                  aria-label={lane.visible ? 'Hide automation lane' : 'Show automation lane'}
                  aria-pressed={lane.visible}
                  title={lane.visible ? 'Hide lane' : 'Show lane'}
                  onClick={() => updateLane(lane.id, { visible: !lane.visible })}
                  className="p-1 rounded text-neutral-500 hover:text-emerald-500 hover:bg-neutral-300/50 dark:hover:bg-neutral-700/50"
                >
                  {lane.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                </button>
                <button
                  aria-label={lane.armed ? 'Disarm automation lane' : 'Arm automation lane'}
                  aria-pressed={lane.armed}
                  title={lane.armed ? 'Armed: playback and export use this lane' : 'Disarmed: lane is ignored'}
                  onClick={() => updateLane(lane.id, { armed: !lane.armed })}
                  className={`p-1 rounded ${lane.armed ? 'text-emerald-500 bg-emerald-500/15' : 'text-neutral-500 hover:text-emerald-500'}`}
                >
                  <Power size={12} />
                </button>
                <button
                  aria-label="Remove automation lane"
                  title="Remove lane"
                  onClick={() => removeLane(lane.id)}
                  className="p-1 rounded text-neutral-500 hover:text-red-500"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}

function AutomationLaneCanvas({ lane, descriptor, zoom, timelineWidth }: {
  key?: React.Key;
  lane: AutomationLane;
  descriptor?: AutomationDescriptor;
  zoom: number;
  timelineWidth: number;
}) {
  const { addPoint, updatePoint, deletePoints, snapGridSize, snapToGrid } = useDAWStore(useShallow(state => ({
    addPoint: state.addAutomationPoint,
    updatePoint: state.updateAutomationPoint,
    deletePoints: state.deleteAutomationPoints,
    snapGridSize: state.snapGridSize,
    snapToGrid: state.snapToGrid,
  })));
  const laneRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const points = useMemo(() => [...lane.points].sort((a, b) => a.beat - b.beat), [lane.points]);
  const path = useMemo(() => buildAutomationPath(points, zoom), [points, zoom]);
  const pathWidth = Math.max(4, (points[points.length - 1]?.beat ?? 4) * zoom + 64);

  const valueToY = (value: number) => PAD + (1 - clamp01(value)) * (LANE_HEIGHT - 2 * PAD);
  const yToValue = (clientY: number) => {
    const rect = laneRef.current!.getBoundingClientRect();
    return clamp01(1 - (((clientY - rect.top) - PAD) / (LANE_HEIGHT - 2 * PAD)));
  };
  const xToBeat = (clientX: number) => {
    const rect = laneRef.current!.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left) / zoom);
  };

  const handlePointPointerDown = (e: React.PointerEvent, point: AutomationPoint) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    if (e.altKey) {
      deletePoints(lane.id, [point.id]);
      setSelected(prev => { const next = new Set(prev); next.delete(point.id); return next; });
      return;
    }
    if (e.shiftKey) {
      setSelected(prev => {
        const next = new Set(prev);
        if (next.has(point.id)) next.delete(point.id); else next.add(point.id);
        return next;
      });
      return;
    }
    const selectedIds = selected.has(point.id) && selected.size > 0 ? [...selected] : [point.id];
    setSelected(new Set(selectedIds));
    const initial = points.filter(candidate => selectedIds.includes(candidate.id)).map(candidate => ({
      id: candidate.id, beat: candidate.beat, value: candidate.value,
    }));
    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    startPointerDrag({
      startX, startY, pointerId: e.pointerId, threshold: 3,
      onStart: () => { moved = true; beginGesture('Move automation point'); },
      onMove: ({ clientX, clientY, shiftKey }) => {
        const deltaBeat = (clientX - startX) / zoom;
        const deltaValue = -(clientY - startY) / (LANE_HEIGHT - 2 * PAD);
        for (const item of initial) {
          let beat = Math.max(0, item.beat + deltaBeat);
          if (snapToGrid && !shiftKey) beat = Math.round(beat / snapGridSize) * snapGridSize;
          updatePoint(lane.id, item.id, { beat, value: clamp01(item.value + deltaValue) });
        }
      },
      onEnd: () => { if (moved) commitGesture(); },
      onCancel: () => { if (moved) cancelGesture(); },
    });
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    let beat = xToBeat(e.clientX);
    if (snapToGrid && !e.shiftKey) beat = Math.round(beat / snapGridSize) * snapGridSize;
    const value = yToValue(e.clientY);
    beginGesture('Add automation point');
    addPoint(lane.id, beat, value);
    commitGesture();
  };

  return (
    <div
      ref={laneRef}
      data-automation-lane={lane.id}
      tabIndex={0}
      role="application"
      aria-label={`Automation lane ${descriptor?.label ?? lane.target.param}`}
      className="relative h-24 border-b border-neutral-300 dark:border-neutral-800 bg-neutral-100/60 dark:bg-neutral-900/60 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-emerald-500/60"
      style={{ width: `${timelineWidth}px` }}
      onDoubleClick={handleDoubleClick}
      onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) setSelected(new Set()); }}
      onKeyDown={(e) => {
        if ((e.key === 'Delete' || e.key === 'Backspace') && selected.size > 0) {
          e.preventDefault();
          deletePoints(lane.id, [...selected]);
          setSelected(new Set());
        } else if (e.key === 'Escape') {
          setSelected(new Set());
        }
      }}
    >
      <div className="absolute top-1 left-2 text-[9px] font-mono text-neutral-500 dark:text-neutral-400 pointer-events-none select-none bg-neutral-100/80 dark:bg-neutral-900/80 px-1 rounded">
        {descriptor?.label ?? lane.target.param} · double-click to add · right-click point for curve · Alt-click delete
      </div>
      {path && (
        <svg className="absolute left-0 top-0 pointer-events-none overflow-visible" width={pathWidth} height={LANE_HEIGHT} aria-hidden="true">
          <path d={`${path} L ${pathWidth} ${valueToY(points[points.length - 1]?.value ?? 0.5)}`} fill="none" stroke="rgba(16,185,129,0.18)" strokeWidth="8" strokeLinecap="round" />
          <path d={path} fill="none" stroke="#10b981" strokeWidth="1.5" />
        </svg>
      )}
      {points.map(point => {
        const isSelected = selected.has(point.id);
        const valueText = descriptor ? formatAutomationValue(descriptor, point.value) : point.value.toFixed(2);
        const actual = descriptor ? automationActualValue(descriptor, point.value) : point.value;
        return (
          <button
            key={point.id}
            type="button"
            aria-label={`${descriptor?.label ?? 'Automation'} point at beat ${point.beat.toFixed(2)} value ${valueText}`}
            title={`Beat ${point.beat.toFixed(2)} · ${valueText} (${actual.toFixed(2)}) · ${point.curve}\nDrag to move · Shift-click multi-select · Right-click curve · Alt-click delete`}
            onPointerDown={(e) => handlePointPointerDown(e, point)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const nextCurve = point.curve === 'linear' ? 'hold' : point.curve === 'hold' ? 'exp' : 'linear';
              updatePoint(lane.id, point.id, { curve: nextCurve });
            }}
            className={`absolute w-3 h-3 rounded-full border -translate-x-1/2 -translate-y-1/2 touch-none cursor-grab active:cursor-grabbing ${isSelected ? 'bg-amber-400 border-amber-200 ring-2 ring-amber-300/60' : 'bg-emerald-400 border-emerald-100 hover:bg-white'} ${point.curve === 'hold' ? 'rounded-sm' : ''}`}
            style={{ left: `${point.beat * zoom}px`, top: `${valueToY(point.value)}px` }}
          />
        );
      })}
    </div>
  );
}

export function AutomationTrackLanes({ trackId, timelineWidth }: { trackId: string; timelineWidth: number }) {
  const { lanes, tracks, buses, masterInserts, masterVolume, firstTrackId, zoom } = useDAWStore(useShallow(state => ({
    lanes: state.automationLanes,
    tracks: state.tracks,
    buses: state.buses,
    masterInserts: state.masterInserts,
    masterVolume: state.masterVolume,
    firstTrackId: state.tracks[0]?.id,
    zoom: state.zoom,
  })));
  const lanesCtx = useMemo<AutomationContext>(() => ({ tracks, buses, masterInserts, masterVolume }), [tracks, buses, masterInserts, masterVolume]);
  const relevant = filterLanesForTrack(lanes, trackId, firstTrackId);
  if (relevant.length === 0) return null;
  const targets = listAutomationTargets(lanesCtx);
  return (
    <>
      {relevant.map(lane => {
        if (!lane.visible) {
          return (
            <div key={lane.id} className="h-24 border-b border-neutral-300 dark:border-neutral-800 bg-neutral-200/30 dark:bg-neutral-950/30 flex items-center px-3 text-[10px] text-neutral-400" style={{ width: `${timelineWidth}px` }}>
              Automation lane hidden
            </div>
          );
        }
        const descriptor = targets.find(candidate => automationTargetKey(candidate.target) === automationTargetKey(lane.target));
        return <AutomationLaneCanvas key={lane.id} lane={lane} descriptor={descriptor} zoom={zoom} timelineWidth={timelineWidth} />;
      })}
    </>
  );
}

// Export for arranging alignment tests / tooling.
export { LANE_HEIGHT, filterLanesForTrack };
