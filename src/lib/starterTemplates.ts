import type { Clip, InstrumentType, Marker, Note, PersistedProjectState, Track } from '../store/dawStore';
import cedarAfterRainData from './exampleProjects/cedarAfterRain.json';
import circuitCathedralData from './exampleProjects/circuitCathedral.json';
import midnightSolitudeData from './exampleProjects/midnightSolitude.json';

export type StarterTemplateId =
  | 'empty'
  | 'beat-sketch'
  | 'song-structure'
  | 'recording-session'
  | 'cedar-after-rain'
  | 'circuit-cathedral'
  | 'midnight-solitude';

export interface StarterTemplateInfo {
  id: StarterTemplateId;
  title: string;
  description: string;
  tags: string[];
  bpm: number;
  meter: [number, number];
  lengthBeats: number;
  trackSummary: string;
}

export const STARTER_TEMPLATES: StarterTemplateInfo[] = [
  {
    id: 'empty',
    title: 'Empty Project',
    description: 'A clean session with a default stereo bus, ready for your own tracks.',
    tags: ['Blank', 'Freeform'],
    bpm: 120,
    meter: [4, 4],
    lengthBeats: 16,
    trackSummary: 'No tracks',
  },
  {
    id: 'beat-sketch',
    title: 'Beat Sketch',
    description: 'Four-bar electronic groove with drums, bass, pads and a lead hook at 140 BPM.',
    tags: ['Electronic', '140 BPM', 'C minor'],
    bpm: 140,
    meter: [4, 4],
    lengthBeats: 16,
    trackSummary: 'Drums · Bass · Chords · Lead',
  },
  {
    id: 'song-structure',
    title: 'Song Structure',
    description: '24 bars with Intro, Build, Drop, Break, Drop 2 and Outro markers plus arrangement clips.',
    tags: ['Arrangement', '128 BPM', 'Markers'],
    bpm: 128,
    meter: [4, 4],
    lengthBeats: 96,
    trackSummary: 'Drums · Bass · Pads · Lead',
  },
  {
    id: 'recording-session',
    title: 'Recording Session',
    description: 'Audio and MIDI tracks, count-in enabled and a guide chord part for tracking live takes.',
    tags: ['Recording', '96 BPM', 'Count-in'],
    bpm: 96,
    meter: [4, 4],
    lengthBeats: 32,
    trackSummary: 'Vocals · Guitar · Keys',
  },
  {
    id: 'cedar-after-rain',
    title: 'Cedar After Rain',
    description: 'Full mixed ambient neo-soul example praising the natural world, with layered synths, reverb and delay buses plus a complete master chain.',
    tags: ['Example', 'Ambient', 'Neo-soul', '76 BPM'],
    bpm: 76,
    meter: [4, 4],
    lengthBeats: 80,
    trackSummary: 'Canopy Pad · Rain Keys · Forest Pluck · Meadow Lead · Roots Bass · Soft Rain Kit',
  },
  {
    id: 'circuit-cathedral',
    title: 'Circuit Cathedral',
    description: 'Full mixed ambient neo-soul example in awe of technology, with dense arpeggios, choir swells, ping-pong delays and a complete master chain.',
    tags: ['Example', 'Ambient', 'Neo-soul', '90 BPM'],
    bpm: 90,
    meter: [4, 4],
    lengthBeats: 96,
    trackSummary: 'Circuit Pad · Quad Osc Arp · Data Keys · Choir of Machines · Signal Bass · Lift Choir · Servo Kit',
  },
  {
    id: 'midnight-solitude',
    title: 'Midnight Solitude',
    description: 'Full mixed ambient neo-soul example with a dark, melancholic mood, distant piano, nocturne lead, tape echoes and a complete master chain.',
    tags: ['Example', 'Ambient', 'Neo-soul', '66 BPM'],
    bpm: 66,
    meter: [4, 4],
    lengthBeats: 80,
    trackSummary: 'Hollow Pad · Distant Piano · Nocturne Lead · Frozen Air · Wounded Bass · Heartbeat Kit',
  },
];

let noteCounter = 0;
function makeNote(note: string, start: number, duration: number, velocity = 0.85): Note {
  noteCounter += 1;
  return { id: `tpl-note-${noteCounter}`, note, start, duration, velocity };
}

function makeTrack(
  id: string,
  name: string,
  type: 'midi' | 'audio',
  color: string,
  instrument?: InstrumentType,
  volume = 0.8,
  extra: Partial<Track> = {},
): Track {
  return {
    id,
    name,
    type,
    volume,
    pan: 0,
    isMuted: false,
    isSolo: false,
    instrument,
    color,
    reverb: type === 'midi' ? 0.12 : 0,
    delay: 0,
    ...extra,
  };
}

function makeClip(id: string, track: Track, start: number, duration: number, notes: Note[]): Clip {
  return {
    id,
    name: `${track.name} Clip`,
    trackId: track.id,
    arrangementId: 'main',
    start,
    duration,
    type: 'midi',
    color: track.color,
    notes,
  };
}

function repeatPattern(pattern: Array<[string, number, number, number?]>, repetitions: number, length: number): Note[] {
  const notes: Note[] = [];
  for (let i = 0; i < repetitions; i++) {
    for (const [name, start, duration, velocity] of pattern) {
      notes.push(makeNote(name, i * length + start, duration, velocity ?? 0.85));
    }
  }
  return notes;
}

const CHORD_PROGRESSION: Array<{ bass: string; chord: string[] }> = [
  { bass: 'C2', chord: ['C3', 'Eb3', 'G3'] },
  { bass: 'Ab1', chord: ['Ab2', 'C3', 'Eb3'] },
  { bass: 'Eb2', chord: ['Eb3', 'G3', 'Bb3'] },
  { bass: 'Bb1', chord: ['Bb2', 'D3', 'F3'] },
];

function buildBaseProject(name: string, description: string, bpm: number, keyRoot = 0): PersistedProjectState {
  return {
    projectId: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    projectName: name,
    projectAuthor: '',
    projectDescription: description,
    projectTags: ['template'],
    sampleRate: 48000,
    bitDepth: 24,
    bpm,
    timeSignature: [4, 4],
    tempoEvents: [{ beat: 0, bpm }],
    timeSignatureEvents: [{ beat: 0, numerator: 4, denominator: 4 }],
    swing: { grid: '8th', amount: 0 },
    keySignature: { root: keyRoot, scale: 'minor' },
    isLooping: false,
    loopStart: 0,
    loopEnd: 16,
    metronomeOn: false,
    metronomeVolume: 0.8,
    metronomeSound: 'cute',
    metronomeSubdivisions: 1,
    masterVolume: 0.8,
    tracks: [],
    clips: [],
    buses: [],
    masterInserts: [],
    automationLanes: [],
    markers: [],
    arrangements: [{ id: 'main', name: 'Main Arrangement' }],
    activeArrangementId: 'main',
  };
}

function buildExampleProject(data: unknown): PersistedProjectState {
  const project = JSON.parse(JSON.stringify(data)) as PersistedProjectState;
  return {
    ...project,
    projectId: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  };
}

export function buildStarterProject(id: StarterTemplateId): PersistedProjectState {
  if (id === 'empty') {
    return buildBaseProject('Untitled Session', 'New empty project', 120);
  }

  if (id === 'cedar-after-rain') {
    return buildExampleProject(cedarAfterRainData);
  }

  if (id === 'circuit-cathedral') {
    return buildExampleProject(circuitCathedralData);
  }

  if (id === 'midnight-solitude') {
    return buildExampleProject(midnightSolitudeData);
  }

  if (id === 'beat-sketch') {
    const project = buildBaseProject('Beat Sketch', 'Four-bar electronic groove sketch', 140);
    const drums = makeTrack('tpl-drums', 'Drums', 'midi', '#f59e0b', 'drum', 0.95);
    const bass = makeTrack('tpl-bass', 'Bass', 'midi', '#ef4444', 'bass', 0.9);
    const chords = makeTrack('tpl-chords', 'Chords', 'midi', '#8b5cf6', 'supersaw', 0.65, { reverb: 0.25, delay: 0.12 });
    const lead = makeTrack('tpl-lead', 'Lead', 'midi', '#0ea5e9', 'pluck', 0.72, { reverb: 0.2, delay: 0.28 });
    project.tracks = [drums, bass, chords, lead];

    const drumPattern: Array<[string, number, number, number?]> = [
      ['C2', 0, 0.25, 1], ['D2', 0.5, 0.25, 0.9], ['C2', 1, 0.25, 1], ['C2', 1.5, 0.25, 0.8],
      ['D2', 2, 0.5, 0.95], ['C2', 3, 0.25, 1], ['D2', 3.5, 0.25, 0.85],
    ];
    const bassNotes: Note[] = [];
    const chordNotes: Note[] = [];
    for (let i = 0; i < 4; i++) {
      const bar = i * 4;
      const chord = CHORD_PROGRESSION[i];
      for (const pitch of chord.chord) chordNotes.push(makeNote(pitch, bar, 3.5, 0.75));
      bassNotes.push(
        makeNote(chord.bass, bar, 1.5, 0.9),
        makeNote(chord.bass, bar + 2, 1.5, 0.8),
      );
    }
    const leadNotes: Note[] = [
      ['G4', 0, 0.5], ['F4', 0.5, 0.5], ['Eb4', 1, 1], ['C4', 2, 0.5], ['Eb4', 2.5, 0.5], ['G4', 3, 1],
      ['Ab4', 4, 0.5], ['G4', 4.5, 0.5], ['F4', 5, 1], ['Eb4', 6, 0.5], ['F4', 6.5, 0.5], ['G4', 7, 1],
      ['Bb4', 8, 0.5], ['G4', 8.5, 0.5], ['Eb4', 9, 1], ['D4', 10, 0.5], ['Eb4', 10.5, 0.5], ['F4', 11, 1],
      ['D4', 12, 0.5], ['F4', 12.5, 0.5], ['Bb4', 13, 1.5],
    ].map(([name, start, duration]) => makeNote(name as string, start as number, duration as number, 0.82));

    project.clips = [
      makeClip('tpl-clip-drums', drums, 0, 16, repeatPattern(drumPattern, 4, 4)),
      makeClip('tpl-clip-bass', bass, 0, 16, bassNotes),
      makeClip('tpl-clip-chords', chords, 0, 16, chordNotes),
      makeClip('tpl-clip-lead', lead, 0, 16, leadNotes),
    ];
    project.markers = [
      { id: 'tpl-marker-1', name: 'Sketch A', position: 0, color: '#22c55e' },
      { id: 'tpl-marker-2', name: 'Turnaround', position: 8, color: '#0ea5e9' },
    ];
    project.loopEnd = 16;
    return project;
  }

  if (id === 'song-structure') {
    const project = buildBaseProject('Song Structure', 'Structured song arrangement template with section markers', 128);
    const drums = makeTrack('tpl-drums', 'Drums', 'midi', '#f59e0b', 'drum', 0.95);
    const bass = makeTrack('tpl-bass', 'Bass', 'midi', '#ef4444', 'bass', 0.88);
    const pads = makeTrack('tpl-pads', 'Pads', 'midi', '#8b5cf6', 'pad', 0.6, { reverb: 0.35 });
    const lead = makeTrack('tpl-lead', 'Lead', 'midi', '#0ea5e9', 'synth', 0.72, { reverb: 0.2, delay: 0.25 });
    project.tracks = [drums, bass, pads, lead];

    const markers: Marker[] = [
      { id: 'tpl-marker-intro', name: 'Intro', position: 0, color: '#22c55e' },
      { id: 'tpl-marker-build', name: 'Build', position: 16, color: '#eab308' },
      { id: 'tpl-marker-drop', name: 'Drop', position: 32, color: '#ef4444' },
      { id: 'tpl-marker-break', name: 'Break', position: 48, color: '#0ea5e9' },
      { id: 'tpl-marker-drop2', name: 'Drop 2', position: 64, color: '#ef4444' },
      { id: 'tpl-marker-outro', name: 'Outro', position: 80, color: '#8b5cf6' },
    ];
    project.markers = markers;

    const padNotes: Note[] = [];
    const bassNotes: Note[] = [];
    for (let section = 0; section < 6; section++) {
      for (let bar = 0; bar < 4; bar++) {
        const beat = section * 16 + bar * 4;
        const chord = CHORD_PROGRESSION[bar];
        for (const pitch of chord.chord) padNotes.push(makeNote(pitch, beat, 4, 0.7));
        if (section !== 0) {
          bassNotes.push(makeNote(chord.bass, beat, 2, 0.9), makeNote(chord.bass, beat + 2, 1.5, 0.82));
        }
      }
    }

    const clip = (id: string, track: Track, start: number, duration: number, notes: Note[]) => makeClip(id, track, start, duration, notes);
    const drumClip = (id: string, start: number, fill: boolean) => {
      const pattern: Array<[string, number, number, number?]> = [
        ['C2', 0, 0.25, 1], ['D2', 1, 0.25, 0.9], ['C2', 2, 0.25, 1], ['D2', 3, 0.5, 0.95],
      ];
      const notes = repeatPattern(pattern, 4, 4);
      if (fill) {
        notes.push(makeNote('D2', 15, 0.25, 0.85), makeNote('D2', 15.25, 0.25, 0.9), makeNote('D2', 15.5, 0.5, 0.95));
      }
      return clip(id, drums, start, 16, notes);
    };

    const leadNotes = (start: number) => [
      ['G4', 0, 0.75], ['Eb4', 1, 0.75], ['C4', 2, 1], ['D4', 4, 0.75], ['F4', 5, 0.75], ['Bb4', 6, 1.5],
      ['C5', 8, 0.75], ['Bb4', 9, 0.75], ['G4', 10, 1], ['F4', 12, 0.75], ['G4', 13, 0.75], ['Eb4', 14, 1.5],
    ].map(([name, beat, duration]) => makeNote(name as string, start + (beat as number), duration as number, 0.8));

    project.clips = [
      clip('tpl-pads-all', pads, 0, 96, padNotes),
      clip('tpl-bass-all', bass, 0, 96, bassNotes),
      drumClip('tpl-drums-intro', 0, false),
      drumClip('tpl-drums-build', 16, true),
      drumClip('tpl-drums-drop', 32, false),
      drumClip('tpl-drums-drop2', 64, true),
      clip('tpl-lead-drop', lead, 32, 16, leadNotes(0)),
      clip('tpl-lead-drop2', lead, 64, 16, leadNotes(0)),
    ];
    project.loopStart = 0;
    project.loopEnd = 96;
    return project;
  }

  const project = buildBaseProject('Recording Session', 'Session template with audio tracks and a guide piano part', 96);
  const vocals = makeTrack('tpl-vocals', 'Vocals', 'audio', '#ec4899', undefined, 0.8, { armed: true });
  const guitar = makeTrack('tpl-guitar', 'Guitar', 'audio', '#f97316', undefined, 0.8);
  const keys = makeTrack('tpl-keys', 'Keys', 'midi', '#22c55e', 'piano', 0.7, { reverb: 0.15 });
  project.tracks = [vocals, guitar, keys];
  const guideChords: Note[] = [];
  for (let bar = 0; bar < 8; bar++) {
    const chord = CHORD_PROGRESSION[bar % CHORD_PROGRESSION.length];
    for (const pitch of chord.chord) guideChords.push(makeNote(pitch, bar * 4, 3.75, 0.7));
    guideChords.push(makeNote(chord.bass.replace(/\d/, '3'), bar * 4, 2, 0.65));
  }
  project.clips = [makeClip('tpl-guide-keys', keys, 0, 32, guideChords)];
  project.markers = [
    { id: 'tpl-marker-start', name: 'Song Start', position: 0, color: '#22c55e' },
    { id: 'tpl-marker-verse', name: 'Verse', position: 8, color: '#0ea5e9' },
    { id: 'tpl-marker-chorus', name: 'Chorus', position: 16, color: '#ef4444' },
  ];
  project.loopStart = 0;
  project.loopEnd = 32;
  project.metronomeOn = true;
  project.recordSettings = {
    countInBars: 1,
    punchEnabled: false,
    punchIn: 0,
    punchOut: 32,
    mode: 'overdub',
    quantizeOnRecord: false,
    quantizeGrid: 0.25,
    latencyMs: 0,
    loopTakes: true,
    autoMetronome: true,
    midiDeviceId: null,
    midiChannel: null,
    micDeviceId: null,
    micGain: 1,
    micMonitor: false,
  };
  return project;
}
