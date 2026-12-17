import type { AutomationLane } from '../store/dawStore';

export const AUTOMATION_LANE_HEIGHT = 96;
export const AUTOMATION_LANE_COMPACT_HEIGHT = 32;
export const AUTOMATION_GROUP_HEIGHT = 28;

export function filterAutomationLanesForTrack(
  lanes: AutomationLane[],
  trackId: string,
  firstTrackId: string | undefined,
): AutomationLane[] {
  return lanes.filter(lane => lane.target.trackId === trackId || (trackId === firstTrackId && !lane.target.trackId));
}

export function automationLaneHeight(lane: Pick<AutomationLane, 'visible' | 'collapsed'>): number {
  return lane.visible && !lane.collapsed ? AUTOMATION_LANE_HEIGHT : AUTOMATION_LANE_COMPACT_HEIGHT;
}

export function automationTrackRowsHeight(
  lanes: AutomationLane[],
  trackId: string,
  firstTrackId: string | undefined,
  groupCollapsed: boolean,
): number {
  const relevant = filterAutomationLanesForTrack(lanes, trackId, firstTrackId);
  if (relevant.length === 0) return 0;
  if (groupCollapsed) return AUTOMATION_GROUP_HEIGHT;
  return AUTOMATION_GROUP_HEIGHT + relevant.reduce((sum, lane) => sum + automationLaneHeight(lane), 0);
}
