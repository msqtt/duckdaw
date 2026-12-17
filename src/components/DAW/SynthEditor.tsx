import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X, SlidersHorizontal } from 'lucide-react';
import { useDAWStore, type EnvConfig, type Track } from '../../store/dawStore';
import { getInstrumentPlugin } from '../../lib/plugins/registry';
import { resolveParams } from '../../lib/plugins/params';
import type { ParamSpec, ParamValue } from '../../lib/plugins/types';
import { instrumentDefaultEnv } from '../../lib/plugins/instruments';
import { ParamControl } from './ParamControl';
import { PresetControls } from './PresetControls';

const ADSR: ParamSpec[] = [
  { key: 'attack', label: 'Attack', type: 'float', min: 0.001, max: 2, step: 0.001, default: 0.01, unit: 's', group: 'Envelope' },
  { key: 'decay', label: 'Decay', type: 'float', min: 0.01, max: 2, step: 0.01, default: 0.2, unit: 's', group: 'Envelope' },
  { key: 'sustain', label: 'Sustain', type: 'float', min: 0, max: 1, step: 0.01, default: 0.5, group: 'Envelope' },
  { key: 'release', label: 'Release', type: 'float', min: 0.01, max: 4, step: 0.01, default: 0.5, unit: 's', group: 'Envelope' },
];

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

// Generic synthesizer editor: renders the instrument plugin's declared params
// (grouped) plus the amp envelope. Editing instrumentParams changes the engine's
// rebuild signature, so the voice is recreated with the new timbre.
export function SynthEditor({ track, onClose }: { track: Track; onClose: () => void }) {
  const titleId = React.useId();
  const updateTrack = useDAWStore(state => state.updateTrack);
  const plugin = getInstrumentPlugin(track.instrument ?? 'synth');
  const resolved = resolveParams(plugin?.params ?? [], track.instrumentParams);
  const supportsEnv = (track.instrument ?? 'synth') !== 'drum';
  const currentEnv: EnvConfig = track.env ?? instrumentDefaultEnv[track.instrument ?? 'synth'] ?? { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.5 };

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const setParam = (key: string, value: ParamValue) => {
    updateTrack(track.id, { instrumentParams: { ...track.instrumentParams, [key]: value } });
  };
  const setEnv = (key: string, value: ParamValue) => {
    updateTrack(track.id, { env: { ...currentEnv, [key]: Number(value) } });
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
              {plugin?.name ?? 'Synth'} — {track.name}
            </h2>
            <button aria-label="Close synth editor" onClick={onClose} className="text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200 transition-colors">
              <X size={16} />
            </button>
          </div>

          <div className="p-5 overflow-y-auto custom-scrollbar flex flex-col gap-5">
            {!plugin && (
              <div className="text-xs rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 px-3 py-2">
                Instrument plugin "{track.instrument}" is not installed. Saved parameters were kept intact — choose another instrument from the track header to replace it.
              </div>
            )}
            <PresetControls
              pluginId={track.instrument ?? 'synth'}
              kind="instrument"
              params={resolved}
              env={supportsEnv ? currentEnv : undefined}
              onApply={preset => updateTrack(track.id, {
                instrumentParams: { ...preset.params },
                ...(preset.env && supportsEnv ? { env: preset.env } : {}),
              })}
            />
            {supportsEnv && (
              <section className="flex flex-col gap-2">
                <h3 className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">Envelope</h3>
                <div className="grid grid-cols-2 gap-x-5 gap-y-3">
                  {ADSR.map(spec => (
                    <ParamControl key={spec.key} spec={spec} value={currentEnv[spec.key as keyof EnvConfig]} onChange={value => setEnv(spec.key, value)} />
                  ))}
                </div>
              </section>
            )}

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

            {(!plugin || plugin.params.length === 0) && !supportsEnv && (
              <p className="text-xs text-neutral-400">This instrument has no editable parameters.</p>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body,
  );
}