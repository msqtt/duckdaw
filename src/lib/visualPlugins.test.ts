import { describe, expect, it } from 'vitest';
import {
  getVisualPlugin,
  listVisualPlugins,
  registerVisualPlugin,
  visualPluginBaseId,
} from './visualPlugins';
import { dawStore, type Track } from '../store/dawStore';

describe('visual plugin registry', () => {
  it('ships spectrum, pitch and chord plugins', () => {
    expect(listVisualPlugins().map(plugin => plugin.id)).toEqual(expect.arrayContaining(['spectrum', 'pitch', 'chord']));
  });

  it('filters plugins by track type', () => {
    expect(listVisualPlugins('audio').map(plugin => plugin.id)).toEqual(['spectrum', 'pitch']);
    expect(listVisualPlugins('midi').map(plugin => plugin.id)).toEqual(['spectrum', 'pitch', 'chord']);
  });

  it('resolves versioned plugin ids through their base id', () => {
    expect(visualPluginBaseId('spectrum@1.2.0')).toBe('spectrum');
    expect(getVisualPlugin('spectrum@1.2.0')?.id).toBe('spectrum');
    expect(getVisualPlugin('unknown-plugin')).toBeUndefined();
  });

  it('registers custom visual plugins', () => {
    registerVisualPlugin({
      id: 'test-meter',
      name: 'Test Meter',
      description: 'Test visual plugin',
      accent: '#f97316',
      trackTypes: ['audio'],
    });
    expect(getVisualPlugin('test-meter')?.name).toBe('Test Meter');
    expect(listVisualPlugins('audio').some(plugin => plugin.id === 'test-meter')).toBe(true);
    expect(listVisualPlugins('midi').some(plugin => plugin.id === 'test-meter')).toBe(false);
  });
});

describe('visual plugin track actions', () => {
  const track = {
    id: 't1',
    name: 'Lead',
    type: 'midi',
    volume: 0.8,
    pan: 0,
    isMuted: false,
    isSolo: false,
    color: '#10b981',
  } as Track;

  const reset = () => dawStore.setState({ tracks: [track], isDirty: false, clips: [] });

  it('adds a plugin once per base id and marks the project dirty', () => {
    reset();
    dawStore.getState().addVisualPlugin('t1', 'spectrum');
    const first = dawStore.getState().tracks[0].visualPlugins ?? [];
    expect(first).toHaveLength(1);
    expect(first[0].pluginId).toBe('spectrum');
    expect(dawStore.getState().isDirty).toBe(true);

    dawStore.setState({ isDirty: false });
    dawStore.getState().addVisualPlugin('t1', 'spectrum@2');
    expect(dawStore.getState().tracks[0].visualPlugins).toHaveLength(1);
    expect(dawStore.getState().isDirty).toBe(false);
  });

  it('removes an instance by id and ignores unknown tracks', () => {
    reset();
    dawStore.getState().addVisualPlugin('t1', 'spectrum');
    dawStore.getState().addVisualPlugin('t1', 'chord');
    const instances = dawStore.getState().tracks[0].visualPlugins ?? [];
    expect(instances).toHaveLength(2);

    dawStore.getState().removeVisualPlugin('t1', instances[0].id);
    expect(dawStore.getState().tracks[0].visualPlugins?.map(plugin => plugin.pluginId)).toEqual(['chord']);

    const before = dawStore.getState().tracks;
    dawStore.getState().addVisualPlugin('missing', 'pitch');
    expect(dawStore.getState().tracks).toBe(before);
  });
});
