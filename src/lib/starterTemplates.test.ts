import { describe, expect, it } from 'vitest';
import { STARTER_TEMPLATES, buildStarterProject, type StarterTemplateId } from './starterTemplates';

const IDS: StarterTemplateId[] = ['empty', 'beat-sketch', 'song-structure', 'recording-session'];

describe('starterTemplates metadata', () => {
  it('lists the four templates in a stable order with matching ids', () => {
    expect(STARTER_TEMPLATES.map(template => template.id)).toEqual(IDS);
    for (const template of STARTER_TEMPLATES) {
      expect(template.title.length).toBeGreaterThan(0);
      expect(template.description.length).toBeGreaterThan(0);
      expect(template.tags.length).toBeGreaterThan(0);
      expect(template.bpm).toBeGreaterThan(0);
      expect(template.meter).toHaveLength(2);
      expect(template.lengthBeats).toBeGreaterThan(0);
      expect(template.trackSummary.length).toBeGreaterThan(0);
    }
  });
});

describe('buildStarterProject', () => {
  it.each(IDS)('builds a valid project for %s', (id) => {
    const project = buildStarterProject(id);
    expect(project.projectId).toBeTruthy();
    expect(project.projectName.length).toBeGreaterThan(0);
    expect(project.arrangements).toEqual([{ id: 'main', name: 'Main Arrangement' }]);
    expect(project.activeArrangementId).toBe('main');
    expect(project.tempoEvents[0].beat).toBe(0);
    expect(project.tempoEvents[0].bpm).toBe(project.bpm);
    expect(project.timeSignatureEvents[0]).toEqual({ beat: 0, numerator: 4, denominator: 4 });

    const trackIds = new Set(project.tracks.map(track => track.id));
    expect(trackIds.size).toBe(project.tracks.length);
    for (const track of project.tracks) {
      expect(track.name.length).toBeGreaterThan(0);
      expect(track.volume).toBeGreaterThan(0);
      expect(track.pan).toBe(0);
      if (track.type === 'midi') expect(track.instrument).toBeTruthy();
    }
    const clipIds = new Set(project.clips.map(clip => clip.id));
    expect(clipIds.size).toBe(project.clips.length);
    for (const clip of project.clips) {
      expect(trackIds.has(clip.trackId)).toBe(true);
      expect(clip.arrangementId).toBe('main');
      expect(clip.type).toBe('midi');
      expect(clip.duration).toBeGreaterThan(0);
      for (const note of clip.notes ?? []) {
        expect(note.start).toBeGreaterThanOrEqual(0);
        expect(note.duration).toBeGreaterThan(0);
        expect(note.velocity).toBeGreaterThan(0);
        expect(note.velocity).toBeLessThanOrEqual(1);
      }
    }
    for (const marker of project.markers) {
      expect(marker.position).toBeGreaterThanOrEqual(0);
      expect(marker.name.length).toBeGreaterThan(0);
    }
  });

  it('empty template has no tracks or clips', () => {
    const project = buildStarterProject('empty');
    expect(project.tracks).toEqual([]);
    expect(project.clips).toEqual([]);
    expect(project.projectName).toBe('Untitled Session');
    expect(project.bpm).toBe(120);
  });

  it('beat-sketch is a 140 BPM four-bar groove with drums, bass, chords, lead and markers', () => {
    const project = buildStarterProject('beat-sketch');
    expect(project.bpm).toBe(140);
    expect(project.tracks.map(track => track.name)).toEqual(['Drums', 'Bass', 'Chords', 'Lead']);
    expect(project.tracks.every(track => track.type === 'midi')).toBe(true);
    expect(project.clips).toHaveLength(4);
    expect(project.clips.every(clip => clip.duration === 16)).toBe(true);
    expect(project.markers.map(marker => marker.name)).toEqual(['Sketch A', 'Turnaround']);
    expect(project.loopEnd).toBe(16);
    const leadClip = project.clips.find(clip => clip.id === 'tpl-clip-lead')!;
    expect(leadClip.notes!.length).toBeGreaterThan(10);
  });

  it('song-structure spans 96 beats with section markers and arrangement clips', () => {
    const project = buildStarterProject('song-structure');
    expect(project.bpm).toBe(128);
    expect(project.markers.map(marker => marker.name)).toEqual(['Intro', 'Build', 'Drop', 'Break', 'Drop 2', 'Outro']);
    expect(project.markers.map(marker => marker.position)).toEqual([0, 16, 32, 48, 64, 80]);
    expect(project.loopEnd).toBe(96);
    const maxNoteEnd = (clipId: string) => Math.max(...(project.clips.find(clip => clip.id === clipId)!.notes ?? []).map(note => note.start + note.duration));
    expect(maxNoteEnd('tpl-pads-all')).toBeLessThanOrEqual(96);
    expect(maxNoteEnd('tpl-lead-drop')).toBeLessThanOrEqual(16);
    expect(maxNoteEnd('tpl-lead-drop2')).toBeLessThanOrEqual(16);
  });

  it('recording-session enables count-in, looping metronome and armed audio track', () => {
    const project = buildStarterProject('recording-session');
    expect(project.bpm).toBe(96);
    expect(project.tracks.map(track => `${track.name}:${track.type}`)).toEqual(['Vocals:audio', 'Guitar:audio', 'Keys:midi']);
    expect(project.tracks[0].armed).toBe(true);
    expect(project.metronomeOn).toBe(true);
    expect(project.loopEnd).toBe(32);
    expect(project.recordSettings?.countInBars).toBe(1);
    expect(project.recordSettings?.autoMetronome).toBe(true);
    expect(project.clips).toHaveLength(1);
    expect(project.clips[0].trackId).toBe('tpl-keys');
    expect(project.clips[0].notes!.length).toBeGreaterThan(0);
  });
});
