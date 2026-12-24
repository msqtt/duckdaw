import React, { useMemo, useState } from 'react';
import { Activity, Bird, ChevronUp, ChevronDown, Eye, EyeOff, Music, Plus, Power, Radio, SlidersHorizontal, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  useDAWStore,
  beginGesture,
  commitGesture,
  type EffectInstanceData,
  type EffectTarget,
  type TrackType,
} from '../../store/dawStore';
import { getEffectPlugin, listEffectPlugins } from '../../lib/plugins/registry';
import '../../lib/plugins/builtins';
import { getVisualPlugin, listVisualPlugins, type VisualPluginDefinition } from '../../lib/visualPlugins';
import { EffectEditor } from './EffectEditor';
import { PluginPickerModal, type PluginPickerItem } from './PluginPickerModal';

function VisualPluginIcon({ plugin, size = 12 }: { plugin: VisualPluginDefinition; size?: number }) {
  if (plugin.id === 'spectrum') return <Activity size={size} />;
  if (plugin.id === 'pitch') return <Music size={size} />;
  if (plugin.id === 'duck') return <Bird size={size} />;
  return <Radio size={size} />;
}

// Compact insert-effect rack for a track, bus or the master chain. Add from the
// registry, bypass, reorder, delete, or click a name to edit its parameters.
// Track racks also list visual analysis plugins, which open as floating windows.
export function EffectRack({
  target,
  effects,
  trackType,
}: {
  target: EffectTarget;
  effects: EffectInstanceData[];
  trackType?: TrackType;
  key?: React.Key;
}) {
  const { addEffect, updateEffect, removeEffect, reorderEffect, toggleVisualWindow } = useDAWStore(useShallow(state => ({
    addEffect: state.addEffect,
    updateEffect: state.updateEffect,
    removeEffect: state.removeEffect,
    reorderEffect: state.reorderEffect,
    toggleVisualWindow: state.toggleVisualWindow,
  })));
  const openVisualIds = useDAWStore(state => Object.values(state.visualWindows)
    .filter(window => window.open)
    .map(window => window.effectId)
    .join('|'));
  const openSet = new Set(openVisualIds ? openVisualIds.split('|') : []);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const editing = effects.find(effect => effect.id === editingId) ?? null;
  const pickerItems = useMemo<PluginPickerItem[]>(() => [
    ...listEffectPlugins().map(plugin => ({
      id: plugin.id,
      name: plugin.name,
      description: `${plugin.params.length} parameter${plugin.params.length === 1 ? '' : 's'}`,
      category: plugin.category,
      kindLabel: 'Effect',
      accent: '#34d399',
      icon: <SlidersHorizontal size={15} />,
    })),
    ...(target.kind === 'track' && trackType
      ? listVisualPlugins(trackType).map(plugin => ({
          id: plugin.id,
          name: plugin.name,
          description: plugin.description,
          category: 'visual',
          kindLabel: 'Visual',
          accent: plugin.accent,
          icon: <VisualPluginIcon plugin={plugin} size={15} />,
        }))
      : []),
  ], [target.kind, trackType]);
  const pickerTitle = target.kind === 'track'
    ? 'Add track insert'
    : target.kind === 'bus' ? 'Add bus insert' : 'Add master insert';

  const handlePickPlugins = (pluginIds: string[]) => {
    if (pluginIds.length === 0) return;
    if (pluginIds.length > 1) beginGesture('Add inserts');
    for (const pluginId of pluginIds) addEffect(target, pluginId);
    if (pluginIds.length > 1) commitGesture();
  };

  return (
    <div className="flex flex-col gap-1 w-full">
      <div className="flex items-center justify-between">
        <span className="text-[9px] font-bold uppercase tracking-wider text-neutral-400">Inserts</span>
        <button
          type="button"
          onClick={event => {
            event.stopPropagation();
            setPickerOpen(true);
          }}
          aria-label="Add insert"
          aria-haspopup="dialog"
          title="Add insert"
          data-add-insert
          className="flex items-center justify-center w-4 h-4 rounded text-neutral-400 hover:text-emerald-500 hover:bg-neutral-300 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
        >
          <Plus size={11} />
        </button>
      </div>
      <PluginPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title={pickerTitle}
        description={target.kind === 'track' && trackType
          ? 'Search and select one or more effects or visual plugins.'
          : 'Search and select one or more effects.'}
        items={pickerItems}
        multiple
        searchPlaceholder="Search plugins…"
        confirmLabel="Insert"
        onConfirm={handlePickPlugins}
      />
      {effects.length === 0 && (
        <span className="text-[9px] text-neutral-400 italic">No inserts</span>
      )}
      {effects.map((effect, index) => {
        const plugin = getEffectPlugin(effect.pluginId);
        const visual = getVisualPlugin(effect.pluginId);
        const name = visual?.name ?? plugin?.name ?? effect.pluginId;
        const windowOpen = Boolean(visual && openSet.has(effect.id));
        return (
          <div
            key={effect.id}
            data-effect-row={effect.id}
            data-visual-effect={visual ? 'true' : undefined}
            data-visual-window-open={visual ? String(windowOpen) : undefined}
            className="group/fx flex items-center gap-0.5 bg-neutral-300/40 dark:bg-neutral-800/60 rounded px-1 py-0.5"
          >
            <button
              type="button"
              aria-label={effect.bypass ? 'Enable effect' : 'Bypass effect'}
              onClick={() => updateEffect(target, effect.id, { bypass: !effect.bypass })}
              className={`flex-shrink-0 ${effect.bypass ? 'text-neutral-400' : 'text-emerald-500'}`}
            >
              <Power size={10} />
            </button>
            <button
              type="button"
              data-visual-window-toggle={visual ? effect.id : undefined}
              aria-pressed={visual ? windowOpen : undefined}
              aria-label={visual ? `${windowOpen ? 'Hide' : 'Show'} ${name} window` : undefined}
              title={visual
                ? `${windowOpen ? 'Hide' : 'Show'} floating window`
                : plugin ? 'Open effect editor' : `Missing plugin: ${effect.pluginId}`}
              onClick={() => {
                if (visual && target.kind === 'track') toggleVisualWindow(target.id, effect.id);
                else setEditingId(effect.id);
              }}
              className={`flex-1 min-w-0 flex items-center gap-1 text-left text-[10px] cursor-pointer ${effect.bypass ? 'text-neutral-400 line-through' : 'text-neutral-700 dark:text-neutral-200'}`}
            >
              {visual && (
                <span className="shrink-0" style={{ color: visual.accent }}>
                  {windowOpen ? <Eye size={10} /> : <EyeOff size={10} />}
                </span>
              )}
              <span className="truncate">{name}</span>
            </button>
            <div className="flex items-center opacity-0 group-hover/fx:opacity-100 focus-within:opacity-100 transition-opacity hover-only-actions">
              <button aria-label="Move up" disabled={index === 0} onClick={() => reorderEffect(target, effect.id, index - 1)} className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 disabled:opacity-30">
                <ChevronUp size={10} />
              </button>
              <button aria-label="Move down" disabled={index === effects.length - 1} onClick={() => reorderEffect(target, effect.id, index + 2)} className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 disabled:opacity-30">
                <ChevronDown size={10} />
              </button>
              <button aria-label="Remove effect" onClick={() => removeEffect(target, effect.id)} className="text-neutral-400 hover:text-red-500">
                <X size={10} />
              </button>
            </div>
          </div>
        );
      })}
      {editing && <EffectEditor target={target} effect={editing} onClose={() => setEditingId(null)} />}
    </div>
  );
}
