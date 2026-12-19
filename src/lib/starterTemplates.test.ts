import { describe, expect, it } from 'vitest';
import { STARTER_TEMPLATES, buildStarterProject, type StarterTemplateId } from './starterTemplates';

const IDS: StarterTemplateId[] = [
  'empty',
  'beat-sketch',
  'song-structure',
  'recording-session',
  'cedar-after-rain',
  'circuit-cathedral',
  'midnight-solitude',
];

describe('starterTemplates metadata', () => {
  it('lists the seven templates in a stable order with matching ids', () => {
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
      expect(track.pan).toBeGreaterThanOrEqual(-1);
      expect(track.pan).toBeLessThanOrEqual(1);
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

  it('cedar-after-rain embeds the full mixed example project', () => {
    const project = buildStarterProject('cedar-after-rain');
    expect(project.projectName).toBe('Cedar After Rain (Remix)');
    expect(project.bpm).toBe(76);
    expect(project.keySignature).toEqual({ root: 2, scale: 'major' });
    expect(project.tracks.map(track => track.name)).toEqual([
      'Canopy Pad',
      'Rain Keys',
      'Forest Pluck',
      'Meadow Lead',
      'Roots Bass',
      'Soft Rain Kit',
    ]);
    expect(project.tracks.every(track => track.type === 'midi')).toBe(true);
    expect(project.tracks.find(track => track.id === 's1-keys')?.instrument).toBe('omni');
    expect(project.tracks.find(track => track.id === 's1-pad')?.sends).toHaveLength(3);
    expect(project.clips).toHaveLength(7);
    expect(project.buses.map(bus => bus.name)).toEqual(['Cedar Hall', 'Dew Echo', 'Dew Echo R']);
    expect(project.masterInserts).toHaveLength(1);
    expect(project.masterInserts[0].pluginId).toBe('eq3');
    expect(project.masterInserts[0].params?.band3Gain).toBeCloseTo(4.9, 6);
    expect(project.masterVolume).toBeCloseTo(0.68, 6);
    expect(project.markers.map(marker => marker.name)).toEqual([
      'Intro · First Light',
      'A · Rain Awakens',
      'B · Canopy Bloom',
      'Outro · Still Water',
    ]);
    expect(Math.max(...project.clips.map(clip => clip.start + clip.duration))).toBeLessThanOrEqual(project.loopEnd);
  });

  it('circuit-cathedral embeds the full mixed example project', () => {
    const project = buildStarterProject('circuit-cathedral');
    expect(project.projectName).toBe('Circuit Cathedral (Remix)');
    expect(project.bpm).toBe(90);
    expect(project.keySignature).toEqual({ root: 4, scale: 'dorian' });
    expect(project.tracks.map(track => track.name)).toEqual([
      'Circuit Pad',
      'Quad Osc Arp',
      'Data Keys',
      'Choir of Machines',
      'Signal Bass',
      'Lift Choir',
      'Servo Kit',
    ]);
    expect(project.tracks.every(track => track.type === 'midi')).toBe(true);
    expect(project.tracks.find(track => track.id === 's2-arp')?.instrument).toBe('omni');
    expect(project.tracks.find(track => track.id === 's2-bass')?.volume).toBeCloseTo(0.64, 6);
    expect(project.clips).toHaveLength(8);
    expect(project.buses.map(bus => bus.name)).toEqual(['Server Hall', 'Ping Bus', 'Ping Bus R']);
    expect(project.masterInserts).toHaveLength(1);
    expect(project.masterInserts[0].pluginId).toBe('eq3');
    expect(project.masterInserts[0].params?.band3Gain).toBeCloseTo(7.0, 6);
    expect(project.masterVolume).toBeCloseTo(0.56, 6);
    expect(project.markers.map(marker => marker.name)).toEqual([
      'Intro · Boot Sequence',
      'A · Signal Wakes',
      'B · Cathedral Opens',
      'Outro · Quiet Servers',
    ]);
    expect(Math.max(...project.clips.map(clip => clip.start + clip.duration))).toBeLessThanOrEqual(project.loopEnd);
  });

  it('midnight-solitude embeds the full mixed example project', () => {
    const project = buildStarterProject('midnight-solitude');
    expect(project.projectName).toBe('Midnight Solitude (Remix)');
    expect(project.bpm).toBe(66);
    expect(project.keySignature).toEqual({ root: 0, scale: 'minor' });
    expect(project.tracks.map(track => track.name)).toEqual([
      'Hollow Pad',
      'Distant Piano',
      'Nocturne Lead',
      'Frozen Air',
      'Wounded Bass',
      'Heartbeat Kit',
    ]);
    expect(project.tracks.every(track => track.type === 'midi')).toBe(true);
    expect(project.tracks.find(track => track.id === 's3-air')?.instrument).toBe('omni');
    expect(project.tracks.find(track => track.id === 's3-piano')?.volume).toBeCloseTo(0.42, 6);
    expect(project.clips).toHaveLength(8);
    expect(project.buses.map(bus => bus.name)).toEqual(['Cathedral of Night', 'Tape Echo', 'Tape Echo R']);
    expect(project.masterInserts).toHaveLength(1);
    expect(project.masterInserts[0].pluginId).toBe('eq3');
    expect(project.masterInserts[0].params?.band3Gain).toBeCloseTo(5.6, 6);
    expect(project.masterVolume).toBeCloseTo(0.60, 6);
    expect(project.markers.map(marker => marker.name)).toEqual([
      'Intro · Dusk',
      'A · Empty Rooms',
      'B · Long Night',
      'Outro · Before Dawn',
    ]);
    expect(Math.max(...project.clips.map(clip => clip.start + clip.duration))).toBeLessThanOrEqual(project.loopEnd);
  });

  it.each(['cedar-after-rain', 'circuit-cathedral', 'midnight-solitude'] as const)('%s omits neo-soul metadata and keeps noise layers disabled', (id) => {
    const info = STARTER_TEMPLATES.find(template => template.id === id)!;
    expect(info.description.toLowerCase()).not.toContain('neo-soul');
    expect(info.tags.map(tag => tag.toLowerCase())).not.toContain('neo-soul');
    const project = buildStarterProject(id);
    expect(project.projectDescription.toLowerCase()).not.toContain('neo-soul');
    expect(project.projectTags.map(tag => tag.toLowerCase())).not.toContain('neo-soul');
    for (const track of project.tracks) {
      expect(Number(track.instrumentParams?.noise ?? 0)).toBe(0);
    }
  });

  it('returns isolated copies of embedded example projects', () => {
    const first = buildStarterProject('cedar-after-rain');
    const second = buildStarterProject('cedar-after-rain');
    expect(first.projectId).not.toBe(second.projectId);
    expect(first.tracks[0]).not.toBe(second.tracks[0]);
    first.tracks[0].name = 'Changed';
    first.clips[0].notes![0].note = 'C0';
    expect(second.tracks[0].name).toBe('Canopy Pad');
    expect(second.clips[0].notes![0].note).not.toBe('C0');
  });
});
