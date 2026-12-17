import * as Tone from 'tone';
import type { EffectInstance, ParamValue } from '../types';

interface WrapOptions {
  setParam?: (key: string, value: ParamValue) => void;
  setParamAtTime?: (key: string, value: ParamValue, time: number, rampSeconds: number) => void;
  ready?: Promise<void>;
  onDispose?: () => void;
}

// Universal insert-effect shell: input Gain -> processing node -> output Gain.
// Bypass cuts the input feed and adds a dry input->output path while KEEPING the
// node->output connection, so reverb/delay tails ring out instead of clicking off.
export function wrapEffect(node: Tone.ToneAudioNode, options: WrapOptions = {}): EffectInstance {
  const input = new Tone.Gain(1);
  const output = new Tone.Gain(1);
  input.connect(node);
  node.connect(output);
  let bypassed = false;

  // Every wrapped effect is automation-ready: use a native ramp when the plugin
  // supplies one, otherwise defer setParam to the scheduled audio time.
  const setParamAtTime = options.setParamAtTime ?? ((key: string, value: ParamValue, time: number, rampSeconds: number) => {
    const context = Tone.getContext() as unknown as {
      currentTime?: number;
      setTimeout?: (callback: () => void, delay: number) => unknown;
    };
    if (typeof context?.setTimeout === 'function' && typeof context.currentTime === 'number') {
      const delay = Math.max(0, time - context.currentTime) + Math.max(0, rampSeconds);
      context.setTimeout(() => options.setParam?.(key, value), delay);
    } else {
      options.setParam?.(key, value);
    }
  });

  return {
    input,
    output,
    ready: options.ready,
    setParam: (key, value) => options.setParam?.(key, value),
    setParamAtTime,
    setBypass: (on) => {
      if (on === bypassed) return;
      bypassed = on;
      if (on) {
        input.disconnect(node);
        input.connect(output);
      } else {
        input.disconnect(output);
        input.connect(node);
      }
    },
    dispose: () => {
      input.dispose();
      output.dispose();
      node.dispose();
      options.onDispose?.();
    },
  };
}