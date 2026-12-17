import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, SlidersHorizontal } from 'lucide-react';
import { useDAWStore, type EffectInstanceData, type EffectTarget } from '../../store/dawStore';
import { getEffectPlugin } from '../../lib/plugins/registry';
import { resolveParams } from '../../lib/plugins/params';
import type { ParamSpec, ParamValue } from '../../lib/plugins/types';
import { ParamControl } from './ParamControl';
import { PresetControls } from './PresetControls';

function groupSpecs(specs: ParamSpec[]): [string, ParamSpec[]][] {
  const groups = new Map<string, ParamSpec[]>();
  for (const spec of specs) {
    const key = spec.group ?? 'Parameters';
    const list = groups.get(key) ?? [];
    list.push(spec);
    groups.set(key, list);
  }
  return [...groups.entries()];
}

// Generic effect parameter editor driven by the plugin's declared ParamSpecs.
// Shared by track, bus and master insert racks.
export function EffectEditor({ target, effect, onClose }: { target: EffectTarget; effect: EffectInstanceData; onClose: () => void }) {
  const titleId = React.useId();
  const updateEffect = useDAWStore(state => state.updateEffect);
  const plugin = getEffectPlugin(effect.pluginId);
  const resolved = resolveParams(plugin?.params ?? [], effect.params);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const setParam = (key: string, value: ParamValue) => {
    updateEffect(target, effect.id, { params: { ...effect.params, [key]: value } });
  };

  return createPortal(
    <AnimatePresence>
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        />
        <motion.div
          role="dialog" aria-modal="true" aria-labelledby={titleId}
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 10 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="relative bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl shadow-2xl w-full max-w-lg max-h-[85vh] overflow-hidden flex flex-col"
        >
          <div className="flex items-center justify-between px-5 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/50">
            <h2 id={titleId} className="text-sm font-bold text-neutral-800 dark:text-neutral-100 flex items-center gap-2">
              <SlidersHorizontal size={16} className="text-emerald-500" />
              {plugin?.name ?? effect.pluginId}
            </h2>
            <div className="flex items-center gap-3">
              <button
                type="button"
                role="switch"
                aria-checked={!effect.bypass}
                aria-label="Enable effect"
                onClick={() => updateEffect(target, effect.id, { bypass: !effect.bypass })}
                className={`text-[10px] font-bold uppercase px-2 py-1 rounded transition-colors ${effect.bypass ? 'bg-neutral-200 dark:bg-neutral-700 text-neutral-500' : 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'}`}
              >
                {effect.bypass ? 'Bypassed' : 'Active'}
              </button>
              <button aria-label="Close effect editor" onClick={onClose} className="text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200 transition-colors">
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="p-5 overflow-y-auto custom-scrollbar flex flex-col gap-5">
            {!plugin && (
              <div className="text-xs rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 px-3 py-2">
                Effect plugin "{effect.pluginId}" is not installed. Its saved parameters are retained; remove or replace this insert in the rack.
              </div>
            )}
            <PresetControls
              pluginId={effect.pluginId}
              kind="effect"
              params={resolved}
              onApply={preset => updateEffect(target, effect.id, { params: { ...preset.params } })}
            />
            {plugin && groupSpecs(plugin.params).map(([group, specs]) => (
              <section key={group} className="flex flex-col gap-2">
                <h3 className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">{group}</h3>
                <div className="grid grid-cols-2 gap-x-5 gap-y-3">
                  {specs.map(spec => (
                    <ParamControl key={spec.key} spec={spec} value={resolved[spec.key]} onChange={value => setParam(spec.key, value)} />
                  ))}
                </div>
              </section>
            ))}
            {(!plugin || plugin.params.length === 0) && (
              <p className="text-xs text-neutral-400">This effect has no editable parameters.</p>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body,
  );
}