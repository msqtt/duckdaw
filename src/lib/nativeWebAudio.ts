// Lightweight native Web Audio replacement for Tone.js's standardized-audio-context
// dependency. The upstream wrapper performs a full-graph cycle search on every
// AudioNode.connect(), which becomes exponential on dense mixer graphs and freezes
// the main thread when instruments allocate voices. Modern browsers implement the
// Web Audio API natively, so Tone can operate directly on native nodes.

type NativeCtor = new (...args: never[]) => object;

const scope = globalThis as unknown as Record<string, unknown>;

const NativeAudioContext = (scope.AudioContext ?? scope.webkitAudioContext) as NativeCtor | undefined;
const NativeOfflineAudioContext = (scope.OfflineAudioContext ?? scope.webkitOfflineAudioContext) as NativeCtor | undefined;
const NativeAudioWorkletNode = scope.AudioWorkletNode as NativeCtor | undefined;
const NativeAudioBuffer = scope.AudioBuffer as NativeCtor | undefined;
const NativeAudioNode = scope.AudioNode as NativeCtor | undefined;
const NativeAudioParam = scope.AudioParam as NativeCtor | undefined;

export const AudioContext = NativeAudioContext;
export const OfflineAudioContext = NativeOfflineAudioContext;
export const AudioWorkletNode = NativeAudioWorkletNode;
export const AudioBuffer = NativeAudioBuffer ?? class AudioBuffer {};

function instanceOf(value: unknown, ctor: NativeCtor | undefined): boolean {
  if (!ctor) return false;
  try {
    return value instanceof ctor;
  } catch {
    return false;
  }
}

export function isAnyAudioContext(value: unknown): boolean {
  return instanceOf(value, NativeAudioContext);
}
export function isAnyOfflineAudioContext(value: unknown): boolean {
  return instanceOf(value, NativeOfflineAudioContext);
}
export function isAnyAudioNode(value: unknown): boolean {
  return instanceOf(value, NativeAudioNode);
}
export function isAnyAudioParam(value: unknown): boolean {
  return instanceOf(value, NativeAudioParam);
}
export function isSupported(): Promise<boolean> {
  return Promise.resolve(Boolean(NativeAudioContext));
}
