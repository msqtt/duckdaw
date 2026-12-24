import { describe, expect, it } from 'vitest';
import {
  getVisualPlugin,
  listVisualPlugins,
  registerVisualPlugin,
  visualPluginBaseId,
} from './visualPlugins';
import { createDefaultBuses, dawStore, type Track } from '../store/dawStore';

describe('visual plugin registry', () => {
  it('ships spectrum, pitch, chord and duck plugins', () => {
    expect(listVisualPlugins().map(plugin => plugin.id)).toEqual(expect.arrayContaining(['spectrum', 'pitch', 'chord', 'duck']));
  });

  it('filters plugins by track type', () => {
    expect(listVisualPlugins('audio').map(plugin => plugin.id)).toEqual(['spectrum', 'pitch', 'duck']);
    expect(listVisualPlugins('midi').map(plugin => plugin.id)).toEqual(['spectrum', 'pitch', 'chord', 'duck']);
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

describe('visual plugin inserts and floating windows', () => {
  const midiTrack = {
    id: 't1',
    name: 'Lead',
    type: 'midi',
    volume: 0.8,
    pan: 0,
    isMuted: false,
    isSolo: false,
    color: '#10b981',
    insertEffects: [],
    sends: [],
  } as Track;
  const audioTrack = {
    ...midiTrack,
    id: 't2',
    name: 'Vocal',
    type: 'audio',
    insertEffects: [],
    sends: [],
  } as Track;

  const reset = () => dawStore.setState({
    tracks: [midiTrack, audioTrack],
    buses: createDefaultBuses(),
    masterInserts: [],
    isDirty: false,
    clips: [],
    visualWindows: {},
    visualWindowOrder: 0,
  });

  it('adds a visual plugin to the track insert chain and opens a floating window', () => {
    reset();
    dawStore.getState().addEffect({ kind: 'track', id: 't1' }, 'spectrum');
    const effects = dawStore.getState().tracks[0].insertEffects ?? [];
    expect(effects).toHaveLength(1);
    expect(effects[0]).toMatchObject({ pluginId: 'spectrum', params: {}, bypass: false });
    const window = dawStore.getState().visualWindows[effects[0].id];
    expect(window).toMatchObject({
      effectId: effects[0].id,
      trackId: 't1',
      open: true,
      pinned: false,
    });
    expect(dawStore.getState().isDirty).toBe(true);
  });

  it('adds visual plugins to bus and master inserts and opens floating windows', () => {
    reset();
    dawStore.getState().addEffect({ kind: 'bus', id: 'bus-reverb' }, 'spectrum');
    dawStore.getState().addEffect({ kind: 'master' }, 'duck');
    const busEffect = dawStore.getState().buses.find(bus => bus.id === 'bus-reverb')?.insertEffects.find(effect => effect.pluginId === 'spectrum');
    const masterEffect = dawStore.getState().masterInserts.find(effect => effect.pluginId === 'duck');
    expect(busEffect).toBeDefined();
    expect(masterEffect).toBeDefined();
    expect(dawStore.getState().visualWindows[busEffect!.id]).toMatchObject({
      effectId: busEffect!.id,
      target: { kind: 'bus', id: 'bus-reverb' },
      open: true,
      pinned: false,
    });
    expect(dawStore.getState().visualWindows[busEffect!.id].trackId).toBeUndefined();
    expect(dawStore.getState().visualWindows[masterEffect!.id]).toMatchObject({
      effectId: masterEffect!.id,
      target: { kind: 'master' },
      open: true,
      pinned: false,
    });
  });

  it('rejects unsupported visual plugins and missing targets', () => {
    reset();
    dawStore.getState().addEffect({ kind: 'bus', id: 'bus-reverb' }, 'chord');
    dawStore.getState().addEffect({ kind: 'master' }, 'chord');
    dawStore.getState().addEffect({ kind: 'bus', id: 'missing-bus' }, 'spectrum');
    dawStore.getState().addEffect({ kind: 'track', id: 't2' }, 'chord');
    dawStore.getState().addEffect({ kind: 'track', id: 'missing' }, 'pitch');
    expect(dawStore.getState().tracks[0].insertEffects).toHaveLength(0);
    expect(dawStore.getState().tracks[1].insertEffects).toHaveLength(0);
    expect(dawStore.getState().buses.find(bus => bus.id === 'bus-reverb')?.insertEffects).toHaveLength(1);
    expect(dawStore.getState().masterInserts).toHaveLength(0);
    expect(dawStore.getState().visualWindows).toEqual({});
  });

  it('keeps the insert when a window is hidden and reopens it with its position and pin', () => {
    reset();
    dawStore.getState().addEffect({ kind: 'track', id: 't1' }, 'spectrum');
    const effectId = dawStore.getState().tracks[0].insertEffects![0].id;
    dawStore.getState().setVisualWindowPosition(effectId, 220, 180);
    dawStore.getState().setVisualWindowPinned(effectId, true);
    dawStore.setState({ isDirty: false });

    dawStore.getState().toggleVisualWindow({ kind: 'track', id: 't1' }, effectId);
    expect(dawStore.getState().visualWindows[effectId].open).toBe(false);
    expect(dawStore.getState().tracks[0].insertEffects?.[0].id).toBe(effectId);

    dawStore.getState().toggleVisualWindow({ kind: 'track', id: 't1' }, effectId);
    expect(dawStore.getState().visualWindows[effectId]).toMatchObject({
      open: true,
      pinned: true,
      x: 220,
      y: 180,
    });
    expect(dawStore.getState().isDirty).toBe(false);
  });

  it('cleans up window state when the insert or track is removed', () => {
    reset();
    dawStore.getState().addEffect({ kind: 'track', id: 't1' }, 'spectrum');
    dawStore.getState().addEffect({ kind: 'track', id: 't1' }, 'chord');
    const firstId = dawStore.getState().tracks[0].insertEffects![0].id;
    const secondId = dawStore.getState().tracks[0].insertEffects![1].id;

    dawStore.getState().removeEffect({ kind: 'track', id: 't1' }, firstId);
    expect(dawStore.getState().visualWindows[firstId]).toBeUndefined();
    expect(dawStore.getState().visualWindows[secondId]).toBeDefined();

    dawStore.getState().deleteTrack('t1');
    expect(dawStore.getState().visualWindows).toEqual({});
  });

  it('toggles and cleans up bus and master visual windows', () => {
    reset();
    dawStore.getState().addEffect({ kind: 'bus', id: 'bus-reverb' }, 'spectrum');
    dawStore.getState().addEffect({ kind: 'master' }, 'duck');
    const busEffectId = dawStore.getState().buses
      .find(bus => bus.id === 'bus-reverb')!.insertEffects.find(effect => effect.pluginId === 'spectrum')!.id;
    const masterEffectId = dawStore.getState().masterInserts
      .find(effect => effect.pluginId === 'duck')!.id;

    dawStore.getState().setVisualWindowPosition(busEffectId, 260, 140);
    dawStore.getState().toggleVisualWindow({ kind: 'bus', id: 'bus-reverb' }, busEffectId);
    expect(dawStore.getState().visualWindows[busEffectId].open).toBe(false);
    dawStore.getState().toggleVisualWindow({ kind: 'bus', id: 'bus-reverb' }, busEffectId);
    expect(dawStore.getState().visualWindows[busEffectId]).toMatchObject({
      target: { kind: 'bus', id: 'bus-reverb' },
      open: true,
      x: 260,
      y: 140,
    });

    dawStore.getState().deleteBus('bus-reverb');
    expect(dawStore.getState().visualWindows[busEffectId]).toBeUndefined();
    expect(dawStore.getState().visualWindows[masterEffectId]).toBeDefined();

    dawStore.getState().removeEffect({ kind: 'master' }, masterEffectId);
    expect(dawStore.getState().visualWindows).toEqual({});
  });

  it('raises focus order when focusing or pinning windows', () => {
    reset();
    dawStore.getState().addEffect({ kind: 'track', id: 't1' }, 'spectrum');
    dawStore.getState().addEffect({ kind: 'track', id: 't1' }, 'pitch');
    const [first, second] = dawStore.getState().tracks[0].insertEffects!;
    expect(dawStore.getState().visualWindows[second.id].order).toBeGreaterThan(
      dawStore.getState().visualWindows[first.id].order,
    );

    dawStore.getState().focusVisualWindow(first.id);
    expect(dawStore.getState().visualWindows[first.id].order).toBeGreaterThan(
      dawStore.getState().visualWindows[second.id].order,
    );

    dawStore.getState().setVisualWindowPinned(first.id, true);
    expect(dawStore.getState().visualWindows[first.id].pinned).toBe(true);
    expect(dawStore.getState().visualWindows[first.id].order).toBeGreaterThan(
      dawStore.getState().visualWindows[second.id].order,
    );
  });

  it('carries visual inserts through the audio graph without treating them as audio effects', () => {
    reset();
    dawStore.getState().addEffect({ kind: 'track', id: 't1' }, 'spectrum');
    dawStore.getState().addEffect({ kind: 'track', id: 't1' }, 'eq3');
    expect(dawStore.getState().tracks[0].insertEffects?.map(effect => effect.pluginId)).toEqual([
      'spectrum',
      'eq3',
    ]);
  });

  it('inserts the dancing duck on audio, MIDI, bus and master inserts and persists its outfit', () => {
    reset();
    dawStore.getState().addEffect({ kind: 'track', id: 't1' }, 'duck');
    dawStore.getState().addEffect({ kind: 'track', id: 't2' }, 'duck');
    dawStore.getState().addEffect({ kind: 'bus', id: 'bus-reverb' }, 'duck');
    dawStore.getState().addEffect({ kind: 'master' }, 'duck');
    const midiEffect = dawStore.getState().tracks[0].insertEffects![0];
    const audioEffect = dawStore.getState().tracks[1].insertEffects![0];
    const busEffect = dawStore.getState().buses
      .find(bus => bus.id === 'bus-reverb')!.insertEffects.find(effect => effect.pluginId === 'duck')!;
    const masterEffect = dawStore.getState().masterInserts.find(effect => effect.pluginId === 'duck')!;
    expect(midiEffect.pluginId).toBe('duck');
    expect(audioEffect.pluginId).toBe('duck');
    expect(getVisualPlugin('duck')?.name).toBe('Dancing Duck');
    expect(dawStore.getState().visualWindows[midiEffect.id]).toMatchObject({ open: true, trackId: 't1' });
    expect(dawStore.getState().visualWindows[audioEffect.id]).toMatchObject({ open: true, trackId: 't2' });
    expect(dawStore.getState().visualWindows[busEffect.id]).toMatchObject({
      open: true,
      target: { kind: 'bus', id: 'bus-reverb' },
    });
    expect(dawStore.getState().visualWindows[masterEffect.id]).toMatchObject({
      open: true,
      target: { kind: 'master' },
    });

    dawStore.getState().updateEffect(
      { kind: 'track', id: 't1' },
      midiEffect.id,
      { params: { ...midiEffect.params, outfit: 'christmas' } },
    );
    dawStore.getState().updateEffect(
      { kind: 'master' },
      masterEffect.id,
      { params: { ...masterEffect.params, outfit: 'astronaut' } },
    );
    expect(dawStore.getState().tracks[0].insertEffects![0].params.outfit).toBe('christmas');
    expect(dawStore.getState().masterInserts.find(effect => effect.id === masterEffect.id)?.params.outfit).toBe('astronaut');
  });

  it('clears floating windows when a project is loaded', () => {
    reset();
    dawStore.getState().addEffect({ kind: 'track', id: 't1' }, 'spectrum');
    dawStore.getState().loadProject({ projectName: 'Fresh', bpm: 120, tracks: [midiTrack], clips: [] });
    expect(dawStore.getState().visualWindows).toEqual({});
    expect(dawStore.getState().visualWindowOrder).toBe(0);
  });
});
