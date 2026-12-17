import React, { useState } from 'react';
import { ChevronUp, ChevronDown, X, Plus, Power } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useDAWStore, type EffectInstanceData, type EffectTarget } from '../../store/dawStore';
import { getEffectPlugin, listEffectPlugins } from '../../lib/plugins/registry';
import '../../lib/plugins/builtins';
import { Dropdown } from '../ui/Dropdown';
import { EffectEditor } from './EffectEditor';

// Compact insert-effect rack for a track, bus or the master chain. Add from the
// registry, bypass, reorder, delete, or click a name to edit its parameters.
export function EffectRack({ target, effects }: { target: EffectTarget; effects: EffectInstanceData[]; key?: React.Key }) {
  const { addEffect, updateEffect, removeEffect, reorderEffect } = useDAWStore(useShallow(state => ({
    addEffect: state.addEffect,
    updateEffect: state.updateEffect,
    removeEffect: state.removeEffect,
    reorderEffect: state.reorderEffect,
  })));
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = effects.find(effect => effect.id === editingId) ?? null;

  return (
    <div className="flex flex-col gap-1 w-full">
      <div className="flex items-center justify-between">
        <span className="text-[9px] font-bold uppercase tracking-wider text-neutral-400">Inserts</span>
        <Dropdown
          options={listEffectPlugins().map(plugin => ({ value: plugin.id, label: plugin.name }))}
          value=""
          onChange={value => addEffect(target, value as string)}
          align="right"
          triggerClassName="flex items-center justify-center w-4 h-4 rounded text-neutral-400 hover:text-emerald-500 hover:bg-neutral-300 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
          trigger={<Plus size={11} />}
        />
      </div>
      {effects.length === 0 && (
        <span className="text-[9px] text-neutral-400 italic">No inserts</span>
      )}
      {effects.map((effect, index) => {
        const plugin = getEffectPlugin(effect.pluginId);
        return (
          <div key={effect.id} className="group/fx flex items-center gap-0.5 bg-neutral-300/40 dark:bg-neutral-800/60 rounded px-1 py-0.5">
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
              onClick={() => setEditingId(effect.id)}
              className={`flex-1 truncate text-left text-[10px] cursor-pointer ${effect.bypass ? 'text-neutral-400 line-through' : 'text-neutral-700 dark:text-neutral-200'}`}
            >
              {plugin?.name ?? effect.pluginId}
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