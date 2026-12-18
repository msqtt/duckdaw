import type { Bus, Track } from '../store/dawStore';
import { MASTER_BUS_ID } from '../store/dawStore';
import { resolveRouting } from './mixSettings';

export const GRAPH_NODE_WIDTH = 288;
export const PORT_IN_Y = 50;
export const PORT_OUT_Y = 50;
export const PORT_SEND_Y = 82;
const NODE_ROW_GAP = 380;

export interface GraphPoint {
  x: number;
  y: number;
}

export type GraphNodePositions = Record<string, GraphPoint>;

export type LegacySendField = 'reverb' | 'delay';

export interface EffectiveSend {
  id: string;
  busId: string;
  level: number;
  preFader: boolean;
  legacyField?: LegacySendField;
}

const LEGACY_SENDS: { field: LegacySendField; busId: string }[] = [
  { field: 'reverb', busId: 'bus-reverb' },
  { field: 'delay', busId: 'bus-delay' },
];

export const graphTrackNodeId = (id: string) => `track:${id}`;
export const graphBusNodeId = (id: string) => `bus:${id}`;
export const graphMasterNodeId = () => 'master';

export function parseGraphNodeId(nodeId: string): { kind: 'track' | 'bus' | 'master'; id: string } | null {
  if (nodeId === graphMasterNodeId()) return { kind: 'master', id: MASTER_BUS_ID };
  if (nodeId.startsWith('track:')) return { kind: 'track', id: nodeId.slice('track:'.length) };
  if (nodeId.startsWith('bus:')) return { kind: 'bus', id: nodeId.slice('bus:'.length) };
  return null;
}

// Legacy reverb/delay scalars still drive sends in the audio graph; expose them
// as send connections unless an explicit send to the same bus already exists.
export function effectiveSends(track: Track, buses: Bus[]): EffectiveSend[] {
  const busIds = new Set(buses.map(bus => bus.id));
  const explicit: EffectiveSend[] = (track.sends ?? [])
    .filter(send => busIds.has(send.busId))
    .map(send => ({ ...send }));
  const result = [...explicit];
  for (const { field, busId } of LEGACY_SENDS) {
    const level = track[field] ?? 0;
    if (level > 0 && busIds.has(busId) && !result.some(send => send.busId === busId)) {
      result.push({ id: `__${field}`, busId, level, preFader: false, legacyField: field });
    }
  }
  return result;
}

export type GraphEdgeKind = 'output' | 'send';

export interface MixerGraphEdge {
  id: string;
  kind: GraphEdgeKind;
  sourceNodeId: string;
  targetNodeId: string;
  sourceId: string;
  sourceKind: 'track' | 'bus';
  targetId: string;
  level: number;
  preFader: boolean;
  sendId?: string;
  legacyField?: LegacySendField;
  color: string;
}

export const graphOutputEdgeId = (kind: 'track' | 'bus', sourceId: string) => `output:${kind}:${sourceId}`;
export const graphSendEdgeId = (trackId: string, sendId: string) => `send:${trackId}:${sendId}`;

export function buildMixerGraphEdges(tracks: Track[], buses: Bus[]): MixerGraphEdge[] {
  const routing = resolveRouting(tracks, buses);
  const busById = new Map(buses.map(bus => [bus.id, bus]));
  const edges: MixerGraphEdge[] = [];

  for (const track of tracks) {
    const targetId = routing.get(track.id) ?? MASTER_BUS_ID;
    edges.push({
      id: graphOutputEdgeId('track', track.id),
      kind: 'output',
      sourceNodeId: graphTrackNodeId(track.id),
      targetNodeId: targetId === MASTER_BUS_ID ? graphMasterNodeId() : graphBusNodeId(targetId),
      sourceId: track.id,
      sourceKind: 'track',
      targetId,
      level: 1,
      preFader: false,
      color: track.color,
    });
    for (const send of effectiveSends(track, buses)) {
      const bus = busById.get(send.busId);
      if (!bus) continue;
      edges.push({
        id: graphSendEdgeId(track.id, send.id),
        kind: 'send',
        sourceNodeId: graphTrackNodeId(track.id),
        targetNodeId: graphBusNodeId(send.busId),
        sourceId: track.id,
        sourceKind: 'track',
        targetId: send.busId,
        level: send.level,
        preFader: send.preFader,
        sendId: send.legacyField ? undefined : send.id,
        legacyField: send.legacyField,
        color: bus.color,
      });
    }
  }

  for (const bus of buses) {
    const targetId = routing.get(bus.id) ?? MASTER_BUS_ID;
    edges.push({
      id: graphOutputEdgeId('bus', bus.id),
      kind: 'output',
      sourceNodeId: graphBusNodeId(bus.id),
      targetNodeId: targetId === MASTER_BUS_ID ? graphMasterNodeId() : graphBusNodeId(targetId),
      sourceId: bus.id,
      sourceKind: 'bus',
      targetId,
      level: 1,
      preFader: false,
      color: bus.color,
    });
  }

  return edges;
}

export function defaultGraphPositions(tracks: Track[], buses: Bus[]): GraphNodePositions {
  const positions: GraphNodePositions = {};
  tracks.forEach((track, index) => {
    positions[graphTrackNodeId(track.id)] = { x: 40, y: 60 + index * NODE_ROW_GAP };
  });
  buses.forEach((bus, index) => {
    positions[graphBusNodeId(bus.id)] = { x: 500, y: 60 + index * NODE_ROW_GAP };
  });
  const rows = Math.max(tracks.length, buses.length, 1);
  positions[graphMasterNodeId()] = { x: 960, y: 60 + ((rows - 1) * NODE_ROW_GAP) / 2 };
  return positions;
}

const LAYOUT_STORAGE_KEY = 'duckdaw_mixer_graph_layout';

export function loadGraphLayout(): GraphNodePositions {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const positions: GraphNodePositions = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue;
      const point = value as Record<string, unknown>;
      if (typeof point.x === 'number' && typeof point.y === 'number' && Number.isFinite(point.x) && Number.isFinite(point.y)) {
        positions[id] = { x: point.x, y: point.y };
      }
    }
    return positions;
  } catch {
    return {};
  }
}

export function saveGraphLayout(positions: GraphNodePositions) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(positions));
  } catch {
    // Layout persistence is best effort.
  }
}

export function clearGraphLayout() {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(LAYOUT_STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

export function outputAnchor(nodeId: string, position: GraphPoint, port: 'out' | 'send'): GraphPoint & { nodeId: string } {
  return {
    nodeId,
    x: position.x + GRAPH_NODE_WIDTH,
    y: position.y + (port === 'send' ? PORT_SEND_Y : PORT_OUT_Y),
  };
}

export function inputAnchor(nodeId: string, position: GraphPoint): GraphPoint & { nodeId: string } {
  return { nodeId, x: position.x, y: position.y + PORT_IN_Y };
}

export function curveControls(start: GraphPoint, end: GraphPoint): [GraphPoint, GraphPoint] {
  const dx = end.x - start.x;
  const handle = Math.max(70, Math.min(260, Math.abs(dx) * 0.5));
  const backward = dx >= 0 ? 0 : 90;
  return [
    { x: start.x + handle + backward, y: start.y },
    { x: end.x - handle - backward, y: end.y },
  ];
}

const round = (value: number) => Math.round(value * 100) / 100;

export function curvePath(start: GraphPoint, end: GraphPoint): string {
  const [c1, c2] = curveControls(start, end);
  return `M ${round(start.x)} ${round(start.y)} C ${round(c1.x)} ${round(c1.y)}, ${round(c2.x)} ${round(c2.y)}, ${round(end.x)} ${round(end.y)}`;
}

export function curveMidpoint(start: GraphPoint, end: GraphPoint): GraphPoint {
  const [c1, c2] = curveControls(start, end);
  return {
    x: (start.x + 3 * c1.x + 3 * c2.x + end.x) / 8,
    y: (start.y + 3 * c1.y + 3 * c2.y + end.y) / 8,
  };
}

export function edgeAnchors(edge: MixerGraphEdge, positions: GraphNodePositions) {
  const source = positions[edge.sourceNodeId] ?? { x: 0, y: 0 };
  const target = positions[edge.targetNodeId] ?? { x: 0, y: 0 };
  return {
    start: outputAnchor(edge.sourceNodeId, source, edge.kind === 'send' ? 'send' : 'out'),
    end: inputAnchor(edge.targetNodeId, target),
  };
}

export type GraphConnectionPlan =
  | { kind: 'set-track-output'; trackId: string; targetId: string }
  | { kind: 'set-bus-output'; busId: string; targetId: string }
  | { kind: 'add-send'; trackId: string; busId: string };

function wouldCreateBusCycle(busId: string, outputBus: string, buses: Bus[]): boolean {
  const busById = new Map(buses.map(bus => [bus.id, bus]));
  const seen = new Set<string>([busId]);
  let cursor = outputBus;
  while (cursor !== MASTER_BUS_ID) {
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    const next = busById.get(cursor);
    if (!next) return false;
    cursor = next.outputBus;
  }
  return false;
}

export function planGraphConnection({
  sourceNodeId,
  sourcePort,
  targetNodeId,
  tracks,
  buses,
}: {
  sourceNodeId: string;
  sourcePort: 'out' | 'send';
  targetNodeId: string;
  tracks: Track[];
  buses: Bus[];
}): GraphConnectionPlan | null {
  const source = parseGraphNodeId(sourceNodeId);
  const target = parseGraphNodeId(targetNodeId);
  if (!source || !target || source.kind === 'master') return null;
  const busIds = new Set(buses.map(bus => bus.id));

  if (source.kind === 'track') {
    const track = tracks.find(candidate => candidate.id === source.id);
    if (!track) return null;
    if (sourcePort === 'out') {
      if (target.kind === 'master') {
        const current = track.outputBus ?? MASTER_BUS_ID;
        return current === MASTER_BUS_ID ? null : { kind: 'set-track-output', trackId: track.id, targetId: MASTER_BUS_ID };
      }
      if (target.kind === 'bus' && busIds.has(target.id)) {
        const current = track.outputBus ?? MASTER_BUS_ID;
        return current === target.id ? null : { kind: 'set-track-output', trackId: track.id, targetId: target.id };
      }
      return null;
    }
    if (target.kind !== 'bus' || !busIds.has(target.id)) return null;
    if (effectiveSends(track, buses).some(send => send.busId === target.id)) return null;
    return { kind: 'add-send', trackId: track.id, busId: target.id };
  }

  if (sourcePort !== 'out') return null;
  const bus = buses.find(candidate => candidate.id === source.id);
  if (!bus) return null;
  if (target.kind === 'master') {
    return bus.outputBus === MASTER_BUS_ID ? null : { kind: 'set-bus-output', busId: bus.id, targetId: MASTER_BUS_ID };
  }
  if (target.kind === 'bus' && target.id !== bus.id && busIds.has(target.id)) {
    if (bus.outputBus === target.id) return null;
    if (wouldCreateBusCycle(bus.id, target.id, buses)) return null;
    return { kind: 'set-bus-output', busId: bus.id, targetId: target.id };
  }
  return null;
}

export function normalizeSignalDb(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(1, (db + 60) / 60));
}

export function sendSignalDb(sourceDb: number, level: number): number {
  if (level <= 0 || !Number.isFinite(sourceDb)) return -100;
  return sourceDb + 20 * Math.log10(level);
}
