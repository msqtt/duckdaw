import React, { useCallback, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useDAWStore, type AutomationTarget } from '../../store/dawStore';
import {
  automationTargetKey,
  resolveAutomationDescriptor,
  type AutomationContext,
} from '../../lib/automation';
import { paramToNorm } from '../../lib/plugins/params';
import { ContextMenu, type ContextMenuEntry } from '../ui/ContextMenu';

export interface AutomationMenuState {
  x: number;
  y: number;
  target: AutomationTarget;
  currentValue?: number;
}

export function useAutomationMenu() {
  const [menu, setMenu] = useState<AutomationMenuState | null>(null);
  const openMenu = useCallback((event: React.MouseEvent, target: AutomationTarget, currentValue?: number) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY, target, currentValue });
  }, []);
  const closeMenu = useCallback(() => setMenu(null), []);
  const menuElement = menu ? <AutomationContextMenu {...menu} onClose={closeMenu} /> : null;
  return { openMenu, closeMenu, isOpen: Boolean(menu), menuElement };
}

export function AutomationContextMenu({
  x,
  y,
  target,
  currentValue,
  onClose,
}: AutomationMenuState & { onClose: () => void }) {
  const {
    tracks, buses, masterInserts, masterVolume, lanes,
    addLane, updateLane, removeLane, updateTrack,
  } = useDAWStore(useShallow(state => ({
    tracks: state.tracks,
    buses: state.buses,
    masterInserts: state.masterInserts,
    masterVolume: state.masterVolume,
    lanes: state.automationLanes,
    addLane: state.addAutomationLane,
    updateLane: state.updateAutomationLane,
    removeLane: state.removeAutomationLane,
    updateTrack: state.updateTrack,
  })));
  const ctx = useMemo<AutomationContext>(
    () => ({ tracks, buses, masterInserts, masterVolume }),
    [tracks, buses, masterInserts, masterVolume],
  );
  const descriptor = useMemo(() => resolveAutomationDescriptor(target, ctx), [target, ctx]);
  if (!descriptor) return null;

  const targetKey = automationTargetKey(target);
  const lane = lanes.find(candidate => automationTargetKey(candidate.target) === targetKey);
  const ownerTrackId = target.trackId ?? tracks[0]?.id;
  const expandOwner = () => {
    if (!ownerTrackId) return;
    const owner = tracks.find(track => track.id === ownerTrackId);
    if (owner?.automationCollapsed) updateTrack(ownerTrackId, { automationCollapsed: false });
  };

  const items: ContextMenuEntry[] = lane
    ? [
        {
          id: 'toggle-visible',
          label: lane.visible ? 'Hide automation lane' : 'Show automation lane',
          onSelect: () => {
            updateLane(lane.id, { visible: !lane.visible });
            if (!lane.visible) expandOwner();
          },
        },
        {
          id: 'toggle-armed',
          label: lane.armed ? 'Disarm automation lane' : 'Arm automation lane',
          onSelect: () => updateLane(lane.id, { armed: !lane.armed }),
        },
        {
          id: 'toggle-collapsed',
          label: lane.collapsed ? 'Expand automation lane' : 'Collapse automation lane',
          onSelect: () => updateLane(lane.id, { collapsed: !lane.collapsed }),
        },
        { type: 'separator', id: 'sep' },
        {
          id: 'remove-lane',
          label: 'Remove automation lane',
          destructive: true,
          onSelect: () => removeLane(lane.id),
        },
      ]
    : [
        {
          id: 'add-lane',
          label: 'Add automation lane',
          onSelect: () => {
            const fallback = Number(descriptor.spec.default);
            const actual = currentValue !== undefined && Number.isFinite(currentValue) ? currentValue : fallback;
            addLane(target, paramToNorm(descriptor.spec, actual));
            expandOwner();
          },
        },
      ];

  return (
    <ContextMenu
      x={x}
      y={y}
      items={items}
      onClose={onClose}
      ariaLabel={`Automation options for ${descriptor.label}`}
    />
  );
}
