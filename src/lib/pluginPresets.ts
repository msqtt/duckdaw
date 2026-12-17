import * as idb from 'idb-keyval';

export interface PluginPreset {
  id: string;
  name: string;
  pluginId: string;
  kind: 'instrument' | 'effect';
  params: Record<string, string | number | boolean>;
  env?: { attack: number; decay: number; sustain: number; release: number };
  createdAt: number;
}

const PRESETS_KEY = 'duckdaw_plugin_presets_v1';

function sanitizeParams(params: unknown): Record<string, string | number | boolean> {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return {};
  const result: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(params)) {
    if ((typeof value === 'string' || typeof value === 'boolean')
      || (typeof value === 'number' && Number.isFinite(value))) {
      result[key] = value;
    }
  }
  return result;
}

function sanitizePreset(raw: any): PluginPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0) return null;
  if (typeof raw.pluginId !== 'string' || raw.pluginId.length === 0) return null;
  if (raw.kind !== 'instrument' && raw.kind !== 'effect') return null;
  const preset: PluginPreset = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID(),
    name: raw.name.trim().slice(0, 80),
    pluginId: raw.pluginId,
    kind: raw.kind,
    params: sanitizeParams(raw.params),
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
  };
  if (raw.env && typeof raw.env === 'object') {
    const env = {
      attack: Number(raw.env.attack), decay: Number(raw.env.decay),
      sustain: Number(raw.env.sustain), release: Number(raw.env.release),
    };
    if (Object.values(env).every(Number.isFinite)) preset.env = env;
  }
  return preset;
}

export async function listPluginPresets(pluginId?: string): Promise<PluginPreset[]> {
  try {
    const raw = await idb.get<unknown>(PRESETS_KEY);
    if (!Array.isArray(raw)) return [];
    const presets = raw.map(sanitizePreset).filter((preset): preset is PluginPreset => preset !== null);
    return (pluginId ? presets.filter(preset => preset.pluginId === pluginId) : presets)
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export async function savePluginPreset(input: Omit<PluginPreset, 'id' | 'createdAt'> & { id?: string }): Promise<PluginPreset> {
  const preset = sanitizePreset({ ...input, id: input.id ?? crypto.randomUUID(), createdAt: Date.now() });
  if (!preset) throw new Error('Invalid preset');
  const existing = await listPluginPresets();
  const withoutOld = existing.filter(item => item.id !== preset.id && !(item.pluginId === preset.pluginId && item.name === preset.name));
  await idb.set(PRESETS_KEY, [...withoutOld, preset]);
  return preset;
}

export async function deletePluginPreset(id: string): Promise<void> {
  const existing = await listPluginPresets();
  await idb.set(PRESETS_KEY, existing.filter(preset => preset.id !== id));
}

export function exportPluginPresets(presets: PluginPreset[]): string {
  return JSON.stringify({ format: 'duckdaw-presets', version: 1, presets }, null, 2);
}

export function parsePluginPresets(text: string): Omit<PluginPreset, 'id' | 'createdAt'>[] {
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Preset file is not valid JSON');
  }
  const list = Array.isArray(parsed) ? parsed : parsed?.presets;
  if (!Array.isArray(list)) throw new Error('Preset file contains no presets');
  const sanitized = list.map(sanitizePreset).filter((preset): preset is PluginPreset => preset !== null);
  if (sanitized.length === 0 && list.length > 0) throw new Error('Preset file contains no valid presets');
  return sanitized.map(({ id: _id, createdAt: _createdAt, ...preset }) => preset);
}

export async function importPluginPresets(text: string): Promise<PluginPreset[]> {
  const incoming = parsePluginPresets(text);
  const imported: PluginPreset[] = [];
  for (const preset of incoming) {
    imported.push(await savePluginPreset(preset));
  }
  return imported;
}
