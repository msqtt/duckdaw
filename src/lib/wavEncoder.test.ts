import { describe, expect, it } from 'vitest';
import { encodeWav, peakOf } from './wavEncoder';

function fakeBuffer(channels: number[][], sampleRate = 44100) {
  return {
    numberOfChannels: channels.length,
    sampleRate,
    length: channels[0].length,
    getChannelData: (c: number) => new Float32Array(channels[c]),
  };
}

async function header(blob: Blob) {
  const bytes = new DataView(await blob.arrayBuffer());
  return {
    riff: String.fromCharCode(bytes.getUint8(0), bytes.getUint8(1), bytes.getUint8(2), bytes.getUint8(3)),
    format: bytes.getUint16(20, true),
    channels: bytes.getUint16(22, true),
    sampleRate: bytes.getUint32(24, true),
    bitDepth: bytes.getUint16(34, true),
    dataLength: bytes.getUint32(40, true),
    bytes,
  };
}

describe('encodeWav', () => {
  it('encodes 16-bit stereo PCM with correct headers and sample count', async () => {
    const blob = encodeWav(fakeBuffer([[0, 0.5], [0, -0.5]]), { bitDepth: 16 });
    const h = await header(blob);
    expect(h.riff).toBe('RIFF');
    expect(h.format).toBe(1);
    expect(h.channels).toBe(2);
    expect(h.sampleRate).toBe(44100);
    expect(h.bitDepth).toBe(16);
    expect(h.dataLength).toBe(4 * 2);
    expect(h.bytes.byteLength).toBe(44 + 8);
    expect(h.bytes.getInt16(48, true)).toBeGreaterThan(16000);
  });

  it('encodes 24-bit PCM and 32-bit float with matching format tags', async () => {
    const buf = fakeBuffer([[0.25, -0.25]]);
    const pcm24 = await header(encodeWav(buf, { bitDepth: 24 }));
    expect(pcm24.format).toBe(1);
    expect(pcm24.bitDepth).toBe(24);
    expect(pcm24.dataLength).toBe(2 * 3);
    const read24 = (offset: number) => {
      const value = pcm24.bytes.getUint8(offset)
        | (pcm24.bytes.getUint8(offset + 1) << 8)
        | (pcm24.bytes.getUint8(offset + 2) << 16);
      return (value & 0x800000 ? value - 0x1000000 : value) / 0x800000;
    };
    expect(read24(44)).toBeCloseTo(0.25, 5);
    expect(read24(47)).toBeCloseTo(-0.25, 5);
    const float32 = await header(encodeWav(buf, { bitDepth: 32 }));
    expect(float32.format).toBe(3);
    expect(float32.bitDepth).toBe(32);
    expect(float32.dataLength).toBe(2 * 4);
    expect(float32.bytes.getFloat32(44, true)).toBeCloseTo(0.25, 5);
  });

  it('normalizes peaks and applies deterministic dither', async () => {
    const buf = fakeBuffer([[0.25, -0.125]]);
    expect(peakOf(buf)).toBeCloseTo(0.25, 5);
    const normalized = await header(encodeWav(buf, { bitDepth: 16, normalize: true }));
    expect(normalized.bytes.getInt16(44, true)).toBe(32767);
    const many = fakeBuffer([Array.from({ length: 32 }, (_, i) => (i - 16) / 32)]);
    const a = await header(encodeWav(many, { bitDepth: 16, dither: true, ditherSeed: 42 }));
    const b = await header(encodeWav(many, { bitDepth: 16, dither: true, ditherSeed: 42 }));
    const c = await header(encodeWav(many, { bitDepth: 16, dither: true, ditherSeed: 43 }));
    const data = (h: Awaited<ReturnType<typeof header>>) => Array.from(new Uint8Array(h.bytes.buffer, 44, h.dataLength));
    expect(data(a)).toEqual(data(b));
    expect(data(a)).not.toEqual(data(c));
  });
});
