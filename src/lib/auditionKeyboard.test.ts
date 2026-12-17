import { describe, expect, it } from 'vitest';
import { buildAuditionKeyboard, auditionStartMidi, AUDITION_OCTAVES } from './auditionKeyboard';

describe('audition keyboard layout', () => {
  it('builds two octaves of white and black keys starting at the chosen octave', () => {
    expect(auditionStartMidi(4)).toBe(60);
    const layout = buildAuditionKeyboard(4);
    expect(layout.white).toHaveLength(14);
    expect(layout.black).toHaveLength(10);
    expect(layout.label).toBe('C4–B5');
    expect(layout.startMidi).toBe(60);
    expect(layout.endMidi).toBe(83);
    expect(layout.white[0]).toMatchObject({ note: 'C4', midi: 60, isBlack: false, label: 'C4' });
    expect(layout.white[1].label).toBeUndefined();
    expect(layout.black[0]).toMatchObject({ note: 'C#4', midi: 61, isBlack: true, afterWhiteIndex: 0 });
    expect(layout.black[2]).toMatchObject({ note: 'F#4', afterWhiteIndex: 3 });
    expect(layout.white[layout.white.length - 1].note).toBe('B5');
    expect(AUDITION_OCTAVES).toBe(2);
  });

  it('supports octave shifting for low bass and drum auditioning', () => {
    const low = buildAuditionKeyboard(2);
    expect(low.white[0].note).toBe('C2');
    expect(low.black[0].note).toBe('C#2');
    expect(low.label).toBe('C2–B3');
  });
});
