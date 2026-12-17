import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  deletePluginPreset, exportPluginPresets, importPluginPresets, listPluginPresets, savePluginPreset,
  type PluginPreset,
} from '../../lib/pluginPresets';
import type { EnvConfig } from '../../store/dawStore';

interface PresetControlsProps {
  pluginId: string;
  kind: 'instrument' | 'effect';
  params: Record<string, string | number | boolean>;
  env?: EnvConfig;
  onApply: (preset: PluginPreset) => void;
}

export function PresetControls({ pluginId, kind, params, env, onApply }: PresetControlsProps) {
  const [presets, setPresets] = useState<PluginPreset[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [name, setName] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = async (nextSelected?: string) => {
    const list = await listPluginPresets(pluginId);
    setPresets(list);
    if (nextSelected !== undefined) setSelectedId(nextSelected);
    else if (selectedId && !list.some(preset => preset.id === selectedId)) setSelectedId('');
  };

  useEffect(() => {
    listPluginPresets(pluginId).then(setPresets).catch(() => setPresets([]));
  }, [pluginId]);

  const applySelected = (id: string) => {
    setSelectedId(id);
    const preset = presets.find(item => item.id === id);
    if (preset) onApply(preset);
  };

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      const preset = await savePluginPreset({ name: trimmed, pluginId, kind, params, env });
      await refresh(preset.id);
      setName('');
      toast.success(`Preset "${preset.name}" saved`);
    } catch (error) {
      toast.error(`Failed to save preset: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const remove = async () => {
    if (!selectedId) return;
    await deletePluginPreset(selectedId);
    await refresh('');
    toast.success('Preset deleted');
  };

  const exportPresets = () => {
    if (presets.length === 0) return;
    const blob = new Blob([exportPluginPresets(presets)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pluginId}-presets.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importPresets = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const imported = await importPluginPresets(await file.text());
      await refresh();
      toast.success(`Imported ${imported.length} preset${imported.length === 1 ? '' : 's'}`);
    } catch (error) {
      toast.error(`Preset import failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const smallButton = 'px-2 py-1 rounded bg-neutral-200 dark:bg-neutral-700 hover:bg-neutral-300 dark:hover:bg-neutral-600 text-[10px] font-medium disabled:opacity-40';
  const inputClass = 'bg-white dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 rounded px-2 py-1 text-[11px] outline-none focus:border-emerald-500';

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-neutral-200 dark:border-neutral-800 pb-3">
      <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">Presets</span>
      <select
        aria-label={`${pluginId} presets`}
        className={`${inputClass} max-w-40`}
        value={selectedId}
        onChange={event => applySelected(event.target.value)}
      >
        <option value="">Select preset…</option>
        {presets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
      </select>
      <input
        className={`${inputClass} w-28`}
        placeholder="Preset name"
        aria-label="New preset name"
        value={name}
        onChange={event => setName(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') save(); }}
      />
      <button className={smallButton} onClick={save} disabled={!name.trim()}>Save</button>
      <button className={smallButton} onClick={remove} disabled={!selectedId}>Delete</button>
      <button className={smallButton} onClick={exportPresets} disabled={presets.length === 0} title="Export presets for this plugin">Export</button>
      <button className={smallButton} onClick={() => fileInputRef.current?.click()} title="Import preset JSON">Import</button>
      <input ref={fileInputRef} type="file" accept=".json,application/json" className="hidden" onChange={importPresets} />
    </div>
  );
}
