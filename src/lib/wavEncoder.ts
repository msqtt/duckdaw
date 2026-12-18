export interface AudioBufferLike {
  numberOfChannels: number;
  sampleRate: number;
  length: number;
  getChannelData(channel: number): Float32Array;
}

export interface WavEncodeOptions {
  bitDepth?: 16 | 24 | 32;
  dither?: boolean;
  normalize?: boolean;
  ditherSeed?: number;
}

export function peakOf(buffer: AudioBufferLike): number {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

// Streams samples straight into the output DataView per channel/sample without
// allocating an interleaved Float32Array copy of the whole render. Supports
// 16/24-bit PCM with optional TPDF dither and 32-bit float output.
export function encodeWav(buffer: AudioBufferLike, options: WavEncodeOptions = {}): Blob {
  const bitDepth = options.bitDepth ?? 16;
  if (bitDepth !== 16 && bitDepth !== 24 && bitDepth !== 32) throw new Error('Unsupported WAV bit depth');
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const bytesPerSample = bitDepth / 8;
  const isFloat = bitDepth === 32;
  const dataLength = buffer.length * numChannels * bytesPerSample;
  const arrayBuffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, bitDepth, true);
  writeString(36, 'data');
  view.setUint32(40, dataLength, true);

  const channels = Array.from({ length: numChannels }, (_, c) => buffer.getChannelData(c));
  const peak = options.normalize ? peakOf(buffer) : 0;
  const scale = options.normalize && peak > 0 ? 1 / peak : 1;

  let seed = (options.ditherSeed ?? 0x1234567) >>> 0;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const dither = Boolean(options.dither) && !isFloat;
  const lsb = bitDepth === 16 ? 1 / 32768 : 1 / 8388608;
  const pcmMax = bitDepth === 16 ? 32767 : 8388607;
  const pcmMin = bitDepth === 16 ? -32768 : -8388608;

  let offset = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < numChannels; c++) {
      let sample = channels[c][i] * scale;
      if (isFloat) {
        view.setFloat32(offset, sample, true);
        offset += 4;
        continue;
      }
      if (dither) sample += (random() - random()) * lsb;
      sample = Math.max(-1, Math.min(1, sample));
      const fullScale = bitDepth === 16 ? 32768 : 8388608;
      const intSample = Math.max(pcmMin, Math.min(pcmMax, Math.round(sample * (sample < 0 ? fullScale : pcmMax))));
      if (bitDepth === 16) {
        view.setInt16(offset, intSample, true);
        offset += 2;
      } else {
        const unsigned = intSample < 0 ? intSample + 0x1000000 : intSample;
        view.setUint8(offset, unsigned & 0xff);
        view.setUint8(offset + 1, (unsigned >> 8) & 0xff);
        view.setUint8(offset + 2, (unsigned >> 16) & 0xff);
        offset += 3;
      }
    }
  }
  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

// Backward-compatible simple 16-bit entry point.
export function audioBufferToWav(buffer: AudioBuffer): Blob {
  return encodeWav(buffer, { bitDepth: 16 });
}
