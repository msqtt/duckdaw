import { describe, expect, it } from 'vitest';
import type { AutomationLane } from '../store/dawStore';
import {
  AUTOMATION_GROUP_HEIGHT,
  AUTOMATION_LANE_COMPACT_HEIGHT,
  AUTOMATION_LANE_HEIGHT,
  automationLaneHeight,
  automationTrackRowsHeight,
  filterAutomationLanesForTrack,
} from './automationLayout';

const lane = (overrides: Partial<AutomationLane> = {}): AutomationLane => ({
  id: 'l1',
  target: { scope: 'track', trackId: 't1', param: 'volume' },
  points: [],
  visible: true,
  armed: true,
  ...overrides,
});

describe('automation lane layout helpers', () => {
  it('assigns compact height to collapsed or hidden lanes and full height to expanded visible lanes', () => {
    expect(automationLaneHeight(lane())).toBe(AUTOMATION_LANE_HEIGHT);
    expect(automationLaneHeight(lane({ collapsed: true }))).toBe(AUTOMATION_LANE_COMPACT_HEIGHT);
    expect(automationLaneHeight(lane({ visible: false }))).toBe(AUTOMATION_LANE_COMPACT_HEIGHT);
    expect(automationLaneHeight(lane({ visible: false, collapsed: true }))).toBe(AUTOMATION_LANE_COMPACT_HEIGHT);
  });

  it('filters lanes per track and attaches master lanes to the first track only', () => {
    const lanes = [
      lane({ id: 'a', target: { scope: 'track', trackId: 't1', param: 'volume' } }),
      lane({ id: 'b', target: { scope: 'track', trackId: 't2', param: 'pan' } }),
      lane({ id: 'm', target: { scope: 'master', param: 'volume' } }),
    ];
    expect(filterAutomationLanesForTrack(lanes, 't1', 't1').map(item => item.id)).toEqual(['a', 'm']);
    expect(filterAutomationLanesForTrack(lanes, 't2', 't1').map(item => item.id)).toEqual(['b']);
  });

  it('collapses an entire track automation group into a single compact summary row', () => {
    const lanes = [
      lane({ id: 'a' }),
      lane({ id: 'b', collapsed: true }),
      lane({ id: 'c', visible: false }),
    ];
    expect(automationTrackRowsHeight([], 't1', 't1', false)).toBe(0);
    expect(automationTrackRowsHeight(lanes, 't1', 't1', true)).toBe(AUTOMATION_GROUP_HEIGHT);
    expect(automationTrackRowsHeight(lanes, 't1', 't1', false))
      .toBe(AUTOMATION_GROUP_HEIGHT + AUTOMATION_LANE_HEIGHT + AUTOMATION_LANE_COMPACT_HEIGHT * 2);
  });
});
