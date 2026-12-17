import { beforeEach, describe, expect, it, vi } from 'vitest';

const memory = vi.hoisted(() => new Map<string, unknown>());
vi.mock('idb-keyval', () => ({
  get: vi.fn(async (key: string) => memory.get(key)),
  set: vi.fn(async (key: string, value: unknown) => { memory.set(key, value); }),
  del: vi.fn(async (key: string) => { memory.delete(key); }),
}));

import {
  deletePluginPreset, exportPluginPresets, importPluginPresets, listPluginPresets,
  parsePluginPresets, savePluginPreset,
} from './pluginPresets';

describe('plugin presets', () => {
  beforeEach(() => memory.clear());

  it('saves, lists and deletes presets per plugin', async () => {
    const saved = await savePluginPreset({ name: 'Growl Lead', pluginId: 'growl', kind: 'instrument', params: { drive: 0.6, lfoRate: '16n' }, env: { attack: 0.01, decay: 0.2, sustain: 0.8, release: 0.15 } });
    await savePluginPreset({ name: 'Bright', pluginId: 'reverb', kind: 'effect', params: { decay: 3 } });
    expect((await listPluginPresets('growl')).map(preset => preset.name)).toEqual(['Growl Lead']);
    expect((await listPluginPresets()).length).toBe(2);
    await deletePluginPreset(saved.id);
    expect(await listPluginPresets('growl')).toEqual([]);
  });

  it('overwrites same-name presets instead of duplicating', async () => {
    await savePluginPreset({ name: 'Lead', pluginId: 'synth', kind: 'instrument', params: { cutoff: 100 } });
    await savePluginPreset({ name: 'Lead', pluginId: 'synth', kind: 'instrument', params: { cutoff: 200 } });
    const presets = await listPluginPresets('synth');
    expect(presets).toHaveLength(1);
    expect(presets[0].params.cutoff).toBe(200);
  });

  it('exports and imports preset JSON with sanitization', async () => {
    const saved = await savePluginPreset({ name: 'Wobble', pluginId: 'wobble', kind: 'instrument', params: { rate: 4 } });
    const text = exportPluginPresets(await listPluginPresets());
    const imported = await importPluginPresets(text);
    expect(imported.map(preset => preset.name)).toEqual(['Wobble']);
    expect(imported[0].params).toEqual({ rate: 4 });
    expect(saved.id).toBeTruthy();
  });

  it('rejects malformed preset files', () => {
    expect(() => parsePluginPresets('not json')).toThrow(/JSON/i);
    expect(() => parsePluginPresets('{}')).toThrow(/no presets/i);
    expect(() => parsePluginPresets(JSON.stringify({ presets: [{ name: 'x', pluginId: 'y', kind: 'nope', params: {} }] }))).toThrow(/no valid presets/i);
    expect(parsePluginPresets(JSON.stringify({ presets: [] }))).toEqual([]);
  });
});
