export interface WaveformData {
  duration: number;
  channelCount: number;
  bins: number;
  min: Float32Array;
  max: Float32Array;
  peak: number;
}

const BIN_COUNT = 2048;
const cache = new Map<string, Promise<WaveformData>>();
const resolved = new Map<string, WaveformData>();

let sharedDecodeContext: AudioContext | null = null;
export function getDecodeContext(): AudioContext {
  if (!sharedDecodeContext || sharedDecodeContext.state === 'closed') {
    sharedDecodeContext = new window.AudioContext();
  }
  return sharedDecodeContext;
}

export function computeWaveformData(buffer: Pick<AudioBuffer, 'duration' | 'numberOfChannels' | 'getChannelData' | 'sampleRate'>): WaveformData {
  const bins = Math.max(1, Math.min(BIN_COUNT, Math.ceil(buffer.duration * buffer.sampleRate)));
  const min = new Float32Array(bins);
  const max = new Float32Array(bins);
  const channelCount = Math.max(1, buffer.numberOfChannels);
  const channels: Float32Array[] = [];
  for (let c = 0; c < channelCount; c++) channels.push(buffer.getChannelData(c));
  const frames = buffer.getChannelData(0).length;
  let peak = 0;

  for (let bin = 0; bin < bins; bin++) {
    const start = Math.floor((bin / bins) * frames);
    const end = Math.max(start + 1, Math.floor(((bin + 1) / bins) * frames));
    let lo = 1;
    let hi = -1;
    for (let i = start; i < end; i++) {
      for (const channel of channels) {
        const value = channel[i] ?? 0;
        if (value < lo) lo = value;
        if (value > hi) hi = value;
      }
    }
    if (lo > hi) { lo = 0; hi = 0; }
    min[bin] = lo;
    max[bin] = hi;
    peak = Math.max(peak, Math.abs(lo), Math.abs(hi));
  }
  return { duration: buffer.duration, channelCount, bins, min, max, peak };
}

function decodeWithSharedContext(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    getDecodeContext().decodeAudioData(arrayBuffer, resolve, reject);
  });
}

export function getWaveformData(url: string): Promise<WaveformData> {
  const existing = resolved.get(url);
  if (existing) return Promise.resolve(existing);
  const pending = cache.get(url);
  if (pending) return pending;

  const promise = fetch(url)
    .then(res => {
      if (!res.ok) throw new Error(`Failed to fetch audio: ${res.status}`);
      return res.arrayBuffer();
    })
    .then(decodeWithSharedContext)
    .then(buffer => {
      const data = computeWaveformData(buffer);
      resolved.set(url, data);
      return data;
    })
    .catch(error => {
      cache.delete(url);
      throw error;
    });
  cache.set(url, promise);
  return promise;
}

export function primeWaveformFromBuffer(url: string, buffer: Pick<AudioBuffer, 'duration' | 'numberOfChannels' | 'getChannelData' | 'sampleRate'>): WaveformData {
  const data = computeWaveformData(buffer);
  resolved.set(url, data);
  cache.set(url, Promise.resolve(data));
  return data;
}

export function decodeAudioFile(file: File): Promise<AudioBuffer> {
  return file.arrayBuffer().then(decodeWithSharedContext);
}

export interface WaveformEnvelope {
  min: number[];
  max: number[];
}

// Downsample cached peak bins to an arbitrary pixel width for zoom detail.
export function sampleWaveform(data: WaveformData, buckets: number): WaveformEnvelope {
  const width = Math.max(1, Math.floor(buckets));
  const min: number[] = new Array(width);
  const max: number[] = new Array(width);
  for (let bucket = 0; bucket < width; bucket++) {
    const start = Math.floor((bucket / width) * data.bins);
    const end = Math.max(start + 1, Math.floor(((bucket + 1) / width) * data.bins));
    let lo = 1;
    let hi = -1;
    for (let i = start; i < end && i < data.bins; i++) {
      if (data.min[i] < lo) lo = data.min[i];
      if (data.max[i] > hi) hi = data.max[i];
    }
    if (lo > hi) { lo = 0; hi = 0; }
    min[bucket] = lo;
    max[bucket] = hi;
  }
  return { min, max };
}

export function clearWaveformCache() {
  cache.clear();
  resolved.clear();
}
