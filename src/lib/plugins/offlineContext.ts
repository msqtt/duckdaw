let activeContext: any = null;
let activeBpm: number | null = null;
let activeSamples = new Map<string, AudioBuffer>();

export function setOfflineRenderContext(context: any, bpm?: number) {
  activeContext = context;
  activeBpm = bpm ?? null;
}

export function getOfflineRenderContext(): any {
  return activeContext;
}

export function getOfflineRenderBpm(): number | null {
  return activeBpm;
}

export function setOfflineSampleBuffers(buffers: Map<string, AudioBuffer>) {
  activeSamples = buffers;
}

export function getOfflineSampleBuffer(trackId: string): AudioBuffer | undefined {
  return activeSamples.get(trackId);
}
