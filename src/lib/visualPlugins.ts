import type { TrackType } from '../store/dawStore';

export type VisualPluginId = 'spectrum' | 'pitch' | 'chord' | 'duck' | string;

export interface VisualPluginDefinition {
  id: VisualPluginId;
  name: string;
  description: string;
  accent: string;
  trackTypes: TrackType[];
}

const BUILTIN_VISUAL_PLUGINS: VisualPluginDefinition[] = [
  {
    id: 'spectrum',
    name: 'Spectrum Analyzer',
    description: 'Log-frequency FFT spectrum with peak hold and frequency readouts for mixing',
    accent: '#10b981',
    trackTypes: ['midi', 'audio'],
  },
  {
    id: 'pitch',
    name: 'Pitch & Note',
    description: 'Monophonic pitch, note name, frequency and tuning readout from the track audio',
    accent: '#38bdf8',
    trackTypes: ['midi', 'audio'],
  },
  {
    id: 'chord',
    name: 'Chord Detector',
    description: 'Current chord detected from the track MIDI notes at the transport playhead',
    accent: '#a78bfa',
    trackTypes: ['midi'],
  },
  {
    id: 'duck',
    name: 'Dancing Duck',
    description: 'Cute 3D-style walking duck that reacts to track dynamics, with Normal, Christmas and Astronaut outfits',
    accent: '#f59e0b',
    trackTypes: ['midi', 'audio'],
  },
];

export const visualPluginBaseId = (id: string) => id.split('@')[0];

const visualPlugins = new Map<string, VisualPluginDefinition>();

export function registerVisualPlugin(plugin: VisualPluginDefinition): void {
  if (!plugin.id) throw new Error('Visual plugin requires an id');
  visualPlugins.set(visualPluginBaseId(plugin.id), plugin);
}

for (const plugin of BUILTIN_VISUAL_PLUGINS) registerVisualPlugin(plugin);

export function getVisualPlugin(id: string): VisualPluginDefinition | undefined {
  return visualPlugins.get(visualPluginBaseId(id));
}

export function listVisualPlugins(trackType?: TrackType): VisualPluginDefinition[] {
  const plugins = [...visualPlugins.values()];
  return trackType ? plugins.filter(plugin => plugin.trackTypes.includes(trackType)) : plugins;
}
