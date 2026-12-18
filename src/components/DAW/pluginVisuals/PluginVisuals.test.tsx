import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import '../../../lib/plugins/builtins';
import { listEffectPlugins, listInstrumentPlugins } from '../../../lib/plugins/registry';
import { resolveParams } from '../../../lib/plugins/params';
import { instrumentDefaultEnv } from '../../../lib/plugins/instruments';
import { InstrumentVisual } from './InstrumentVisuals';
import { EffectVisual } from './EffectVisuals';

describe('plugin visualizers', () => {
  it('renders a dedicated visual for every built-in instrument plugin', () => {
    const plugins = listInstrumentPlugins();
    expect(plugins.length).toBeGreaterThanOrEqual(13);
    for (const plugin of plugins) {
      const markup = renderToStaticMarkup(
        <InstrumentVisual
          pluginId={plugin.id}
          params={resolveParams(plugin.params)}
          env={instrumentDefaultEnv[plugin.id]}
        />,
      );
      expect(markup).toContain(`data-plugin-visual="${plugin.id}"`);
      expect(markup).toContain('<svg');
      expect(markup).not.toContain('Generic instrument preview');
    }
  });

  it('renders a dedicated visual for every built-in effect plugin', () => {
    const plugins = listEffectPlugins();
    expect(plugins.length).toBeGreaterThanOrEqual(8);
    for (const plugin of plugins) {
      const markup = renderToStaticMarkup(
        <EffectVisual pluginId={plugin.id} params={resolveParams(plugin.params)} />,
      );
      expect(markup).toContain(`data-plugin-visual="${plugin.id}"`);
      expect(markup).toContain('<svg');
      expect(markup).not.toContain('Generic effect preview');
    }
  });

  it('updates effect visuals when parameters change', () => {
    const eqBase = { low: 0, mid: 0, high: 0, lowFrequency: 250, highFrequency: 2500 };
    const eqLow = renderToStaticMarkup(<EffectVisual pluginId="eq3" params={{ ...eqBase, low: -18 }} />);
    const eqHigh = renderToStaticMarkup(<EffectVisual pluginId="eq3" params={{ ...eqBase, low: 9 }} />);
    expect(eqLow).not.toBe(eqHigh);
    expect(eqLow).toContain('EQ7');
    expect(eqLow).toContain('7-point parametric');
    const eqPresence = renderToStaticMarkup(<EffectVisual pluginId="eq3" params={{ ...eqBase, band3Gain: 8, band3Frequency: 3000, band3Q: 2 }} />);
    expect(eqPresence).not.toBe(eqLow);

    const compSoft = renderToStaticMarkup(<EffectVisual pluginId="compressor" params={{ threshold: -24, ratio: 2, knee: 0, attack: 0.01, release: 0.2 }} />);
    const compHard = renderToStaticMarkup(<EffectVisual pluginId="compressor" params={{ threshold: -24, ratio: 20, knee: 12, attack: 0.01, release: 0.2 }} />);
    expect(compSoft).not.toBe(compHard);

    const filterLowpass = renderToStaticMarkup(<EffectVisual pluginId="filter" params={{ cutoff: 800, type: 'lowpass', rolloff: -12, q: 1 }} />);
    const filterNotch = renderToStaticMarkup(<EffectVisual pluginId="filter" params={{ cutoff: 800, type: 'notch', rolloff: -48, q: 8 }} />);
    expect(filterLowpass).not.toBe(filterNotch);

    const delayShort = renderToStaticMarkup(<EffectVisual pluginId="delay" params={{ delayTime: '16n', feedback: 0.1, wet: 0.4 }} />);
    const delayLong = renderToStaticMarkup(<EffectVisual pluginId="delay" params={{ delayTime: '4n', feedback: 0.85, wet: 1 }} />);
    expect(delayShort).not.toBe(delayLong);

    const reverbShort = renderToStaticMarkup(<EffectVisual pluginId="reverb" params={{ decay: 0.4, preDelay: 0.002, wet: 0.2 }} />);
    const reverbLong = renderToStaticMarkup(<EffectVisual pluginId="reverb" params={{ decay: 8, preDelay: 0.08, wet: 1 }} />);
    expect(reverbShort).not.toBe(reverbLong);

    const satLow = renderToStaticMarkup(<EffectVisual pluginId="distortion" params={{ drive: 0, wet: 0 }} />);
    const satHigh = renderToStaticMarkup(<EffectVisual pluginId="distortion" params={{ drive: 1, wet: 1 }} />);
    expect(satLow).not.toBe(satHigh);

    const crushHigh = renderToStaticMarkup(<EffectVisual pluginId="bitcrusher" params={{ bits: 12, wet: 1 }} />);
    const crushLow = renderToStaticMarkup(<EffectVisual pluginId="bitcrusher" params={{ bits: 2, wet: 1 }} />);
    expect(crushHigh).not.toBe(crushLow);

    const limiterSoft = renderToStaticMarkup(<EffectVisual pluginId="limiter" params={{ threshold: -1 }} />);
    const limiterHard = renderToStaticMarkup(<EffectVisual pluginId="limiter" params={{ threshold: -18 }} />);
    expect(limiterSoft).not.toBe(limiterHard);
  });

  it('updates instrument visuals from params and envelope', () => {
    const envA = { attack: 0.01, decay: 0.2, sustain: 0.4, release: 0.2 };
    const envB = { attack: 1.2, decay: 0.8, sustain: 0.9, release: 2.5 };
    const synthA = renderToStaticMarkup(<InstrumentVisual pluginId="synth" params={{}} env={envA} />);
    const synthB = renderToStaticMarkup(<InstrumentVisual pluginId="synth" params={{}} env={envB} />);
    expect(synthA).not.toBe(synthB);

    const growlA = renderToStaticMarkup(<InstrumentVisual pluginId="growl" params={{ drive: 0.1, cutoff: 300, lfoRate: '4n' }} env={envA} />);
    const growlB = renderToStaticMarkup(<InstrumentVisual pluginId="growl" params={{ drive: 0.9, cutoff: 3000, lfoRate: '16n' }} env={envA} />);
    expect(growlA).not.toBe(growlB);
    expect(growlB).toContain('1/16');

    const reeseA = renderToStaticMarkup(<InstrumentVisual pluginId="reese" params={{ osc: 'sawtooth', unison: 2, spread: 10, sub: 0, cutoff: 300, q: 1, drive: 0, crush: 0 }} env={envA} />);
    const reeseB = renderToStaticMarkup(<InstrumentVisual pluginId="reese" params={{ osc: 'fatsquare', unison: 9, spread: 50, sub: 0.8, cutoff: 3000, q: 8, drive: 0.8, crush: 4 }} env={envA} />);
    expect(reeseA).not.toBe(reeseB);

    const wobbleAmp = renderToStaticMarkup(<InstrumentVisual pluginId="wobble" params={{ osc: 'fatsawtooth', cutoff: 600, drive: 0.5, crush: 0, lfoRate: '8n', lfoDepth: 0.3, lfoTo: 'amp' }} env={envA} />);
    const wobbleFilter = renderToStaticMarkup(<InstrumentVisual pluginId="wobble" params={{ osc: 'fatsawtooth', cutoff: 600, drive: 0.5, crush: 0, lfoRate: '8n', lfoDepth: 0.8, lfoTo: 'filter' }} env={envA} />);
    expect(wobbleAmp).toContain('AMPLITUDE LFO');
    expect(wobbleFilter).toContain('FILTER LFO SWEEP');
    expect(wobbleAmp).not.toBe(wobbleFilter);

    const fmA = renderToStaticMarkup(<InstrumentVisual pluginId="fm" params={{ harmonicity: 1, modIndex: 1, cutoff: 2500, drive: 0 }} env={envA} />);
    const fmB = renderToStaticMarkup(<InstrumentVisual pluginId="fm" params={{ harmonicity: 6, modIndex: 24, cutoff: 800, drive: 0.8 }} env={envA} />);
    expect(fmA).not.toBe(fmB);
  });

  it('shows a bypassed overlay and supports unknown plugin fallbacks', () => {
    const bypassed = renderToStaticMarkup(<EffectVisual pluginId="limiter" params={{ threshold: -6 }} bypassed />);
    expect(bypassed).toContain('Bypassed');
    expect(bypassed).toContain('data-plugin-visual="limiter"');

    const customInstrument = renderToStaticMarkup(<InstrumentVisual pluginId="custom-synth@2" params={{}} />);
    expect(customInstrument).toContain('data-plugin-visual="custom-synth"');
    expect(customInstrument).toContain('Generic instrument preview');

    const customEffect = renderToStaticMarkup(<EffectVisual pluginId="custom-fx@3" params={{}} />);
    expect(customEffect).toContain('data-plugin-visual="custom-fx"');
    expect(customEffect).toContain('Generic effect preview');
  });
});
