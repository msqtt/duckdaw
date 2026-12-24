import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createDuckDawPackage, loadDuckDawPackage, validatePersistedProjectState, migrateProject } from './projectStorage';
import JSZip from 'jszip';

// Setup environment mocks for API used by storage
global.fetch = vi.fn().mockImplementation((url: string) => {
  if (url.startsWith('blob:')) {
    return Promise.resolve({
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(10))
    });
  }
  return Promise.reject(new Error('not found'));
}) as unknown as typeof fetch;

global.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-url');

// Mock the DAW store
vi.mock('../store/dawStore', () => ({
  createDefaultBuses: () => ([
    { id: 'bus-reverb', name: 'Reverb', volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#8b5cf6', insertEffects: [{ id: 'fx-reverb', pluginId: 'reverb', params: { decay: 2, wet: 1 }, bypass: false }], outputBus: 'master' },
    { id: 'bus-delay', name: 'Delay', volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#0ea5e9', insertEffects: [{ id: 'fx-delay', pluginId: 'delay', params: { delayTime: '8n', feedback: 0.3, wet: 1 }, bypass: false }], outputBus: 'master' },
  ]),
  useDAWStore: {
    getState: () => ({
      projectId: 'project-stable-id',
      createdAt: '2026-08-17T00:00:00.000Z',
      projectName: 'Store Project',
      bpm: 125,
      timeSignature: [7, 8],
      isLooping: false,
      loopStart: 0,
      loopEnd: 9.5,
      metronomeOn: false,
      metronomeSound: 'woodblock',
      metronomeVolume: 0,
      metronomeSubdivisions: 2,
      masterVolume: 0,
      markers: [{ id: 'marker-1', name: 'Drop', position: 3.5, color: '#abcdef' }],
      arrangements: [
        { id: 'main', name: 'Main Arrangement' },
        { id: 'alternate', name: 'Alternate' }
      ],
      activeArrangementId: 'alternate',
      tracks: [
        { id: 'track-1', name: 'Bass', type: 'midi', volume: 0.8, pan: 0,
          insertEffects: [
            { id: 't1-fx', pluginId: 'eq3', params: { low: 3 }, bypass: false },
            { id: 'visual-spectrum', pluginId: 'spectrum', params: {}, bypass: false },
          ],
          sends: [{ id: 't1-send', busId: 'bus-reverb', level: 0.4, preFader: true }],
          outputBus: 'bus-delay' },
        { id: 'track-2', name: 'Audio', type: 'audio', volume: 0.8, pan: 0 }
      ],
      buses: [
        { id: 'bus-reverb', name: 'Reverb', volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#8b5cf6', insertEffects: [{ id: 'fx-reverb', pluginId: 'reverb', params: { decay: 2, wet: 1 }, bypass: false }], outputBus: 'master' },
        { id: 'bus-delay', name: 'Delay', volume: 0.8, pan: 0, isMuted: false, isSolo: false, color: '#0ea5e9', insertEffects: [{ id: 'fx-delay', pluginId: 'delay', params: { delayTime: '8n', feedback: 0.3, wet: 1 }, bypass: false }], outputBus: 'master' },
      ],
      masterInserts: [{ id: 'master-fx', pluginId: 'limiter', params: { threshold: -1 }, bypass: false }],
      clips: [
        { id: 'clip-1', trackId: 'track-1', arrangementId: 'main', start: 0, duration: 4, type: 'midi', notes: [] },
        { id: 'clip-2', trackId: 'track-2', arrangementId: 'main', start: 4, duration: 4, type: 'audio', bufferUrl: 'blob:http://localhost/fake-audio-blob.wav', mimeType: 'audio/webm' }
      ]
    })
  }
}));

describe('Project Storage (DuckDAW format)', () => {
  beforeEach(() => {
    // any setup
  });

  it('should create a valid DuckDAW package blob', async () => {
    const blob = await createDuckDawPackage('Test Project', 'A test project');
    expect(blob).toBeInstanceOf(Blob);

    // Verify ZIP contents
    const zip = new JSZip();
    const buffer = await blob.arrayBuffer();
    const loadedZip = await zip.loadAsync(buffer);
    
    const manifestStr = await loadedZip.file('manifest.json')?.async('text');
    expect(manifestStr).toBeDefined();
    
    const manifest = JSON.parse(manifestStr!);
    expect(manifest.format).toBe('duckdaw');
    expect(manifest.version).toBe('1.2.0');
    expect(manifest.name).toBe('Test Project');
    expect(manifest.description).toBe('A test project');

    const projectStr = await loadedZip.file('project.json')?.async('text');
    expect(projectStr).toBeDefined();
    
    const projectData = JSON.parse(projectStr!);
    expect(projectData.meta.version).toBe('1.2.0');
    expect(projectData.transport.bpm).toBe(125);
    expect(projectData.tracks.length).toBe(2);
    expect(projectData.tracks[0].name).toBe('Bass');
    expect(projectData.clips.length).toBe(2);
  });

  it('should load a valid DuckDAW package from Blob', async () => {
    const blob = await createDuckDawPackage('Load Test');
    
    const pkg = await loadDuckDawPackage(blob);
    
    expect(pkg.manifest.format).toBe('duckdaw');
    expect(pkg.manifest.name).toBe('Load Test');
    
    expect(pkg.project.bpm).toBe(125);
    expect(pkg.project.tracks.length).toBe(2);
    expect(pkg.project.clips.length).toBe(2);
  });

  it('should round-trip every persisted field and preserve falsy values', async () => {
    const blob = await createDuckDawPackage('Full State');
    const pkg = await loadDuckDawPackage(blob);

    expect(pkg.project).toMatchObject({
      projectName: 'Full State',
      bpm: 125,
      timeSignature: [7, 8],
      isLooping: false,
      loopStart: 0,
      loopEnd: 9.5,
      metronomeOn: false,
      metronomeVolume: 0,
      metronomeSound: 'woodblock',
      metronomeSubdivisions: 2,
      masterVolume: 0,
      markers: [{ id: 'marker-1', name: 'Drop', position: 3.5, color: '#abcdef' }],
      arrangements: [
        { id: 'main', name: 'Main Arrangement' },
        { id: 'alternate', name: 'Alternate' }
      ],
      activeArrangementId: 'alternate',
    });

    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const projectData = JSON.parse((await zip.file('project.json')!.async('text')));
    expect(projectData.master.volume).toBe(0);
  });

  it('should throw an error when loading an invalid package (no manifest)', async () => {
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify({ meta: { version: '1.1.0' } }));
    const badBlob = await zip.generateAsync({ type: 'blob' });

    await expect(loadDuckDawPackage(badBlob)).rejects.toThrow('missing manifest.json');
  });

  it('should throw an error when loading an invalid package (no project data)', async () => {
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({
      format: 'duckdaw',
      version: '1.1.0',
      projectId: 'missing-project-data',
      name: 'Missing Project Data',
      bpm: 120,
      timeSignature: [4, 4],
      resources: { samples: [], presets: [] }
    }));
    const badBlob = await zip.generateAsync({ type: 'blob' });

    await expect(loadDuckDawPackage(badBlob)).rejects.toThrow('missing project.json');
  });

  it('should package audio sample blobs into the samples/ directory and update resources', async () => {
    const blob = await createDuckDawPackage('Audio Test', 'Testing audio packing');
    const zip = new JSZip();
    const buffer = await blob.arrayBuffer();
    const loadedZip = await zip.loadAsync(buffer);
    
    // Check manifest
    const manifestStr = await loadedZip.file('manifest.json')?.async('text');
    const manifest = JSON.parse(manifestStr!);
    expect(manifest.resources?.samples).toBeDefined();
    expect(manifest.resources!.samples!.length).toBe(1);
    expect(manifest.resources!.samples![0]).toBe('clip-2.webm');
    
    // Check project data 
    const projectStr = await loadedZip.file('project.json')?.async('text');
    const projectData = JSON.parse(projectStr!);
    const audioClip = projectData.clips.find((c: any) => c.type === 'audio');
    expect(audioClip.bufferUrl).toBe('samples/clip-2.webm');
    
    // Check sample file in zip
    const sampleData = await loadedZip.file('samples/clip-2.webm')?.async('arraybuffer');
    expect(sampleData).toBeDefined();
    expect(sampleData?.byteLength).toBe(10);
  });
  
  it('should restore audio samples and create blob URLs when loading package', async () => {
    const blob = await createDuckDawPackage('Audio Load Test');
    const pkg = await loadDuckDawPackage(blob);
    
    const audioClip = pkg.project.clips.find((c: any) => c.id === 'clip-2');
    expect(audioClip).toBeDefined();
    expect(audioClip.bufferUrl).toBe('blob:mock-url'); // Since we mocked createObjectURL
    expect(audioClip.mimeType).toBe('audio/webm');
    expect(pkg.samples.size).toBe(1);
  });
});

  it('keeps project identity stable across consecutive package saves', async () => {
    const first = await createDuckDawPackage('Stable Project');
    const second = await createDuckDawPackage('Stable Project');
    const firstZip = await JSZip.loadAsync(await first.arrayBuffer());
    const secondZip = await JSZip.loadAsync(await second.arrayBuffer());
    const firstManifest = JSON.parse(await firstZip.file('manifest.json')!.async('text'));
    const secondManifest = JSON.parse(await secondZip.file('manifest.json')!.async('text'));

    expect(firstManifest.projectId).toBe('project-stable-id');
    expect(secondManifest.projectId).toBe(firstManifest.projectId);
    expect(secondManifest.createdAt).toBe(firstManifest.createdAt);
  });

  it('fails the whole package when an audio resource cannot be read', async () => {
    vi.mocked(global.fetch).mockRejectedValueOnce(new Error('blob unavailable'));

    await expect(createDuckDawPackage('Broken Audio')).rejects.toThrow(/audio|blob|resource/i);
  });

  it('rejects a package created by an unsupported future major version', async () => {
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({
      format: 'duckdaw',
      version: '2.0.0',
      projectId: 'future-project',
      name: 'Future',
      bpm: 120,
      timeSignature: [4, 4],
      resources: { samples: [], presets: [] },
    }));
    zip.file('project.json', JSON.stringify({
      meta: { version: '2.0.0', projectId: 'future-project' },
      transport: { bpm: 120, timeSignature: [4, 4] },
      tracks: [], clips: [], markers: [],
      arrangements: [{ id: 'main', name: 'Main' }],
      activeArrangementId: 'main',
    }));

    await expect(loadDuckDawPackage(await zip.generateAsync({ type: 'blob' })))
      .rejects.toThrow(/version/i);
  });

  it('rejects mismatched manifest and project identities', async () => {
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({
      format: 'duckdaw', version: '1.1.0', projectId: 'manifest-id',
      name: 'Mismatch', bpm: 120, timeSignature: [4, 4],
      resources: { samples: [], presets: [] },
    }));
    zip.file('project.json', JSON.stringify({
      meta: { version: '1.1.0', projectId: 'project-id' },
      transport: { bpm: 120, timeSignature: [4, 4] },
      tracks: [], clips: [], markers: [],
      arrangements: [{ id: 'main', name: 'Main' }],
      activeArrangementId: 'main',
    }));

    await expect(loadDuckDawPackage(await zip.generateAsync({ type: 'blob' })))
      .rejects.toThrow(/project.*id|identity|mismatch/i);
  });


it('rejects a package whose declared audio resource is missing', async () => {
  const blob = await createDuckDawPackage('Missing Audio');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  zip.remove('samples/clip-2.webm');

  await expect(loadDuckDawPackage(await zip.generateAsync({ type: 'blob' })))
    .rejects.toThrow(/resource.*missing|missing.*resource/i);
});

it('rejects invalid MIDI note values before replacing project state', async () => {
  const blob = await createDuckDawPackage('Invalid Note');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const project = JSON.parse(await zip.file('project.json')!.async('text'));
  project.clips.find((clip: any) => clip.type === 'midi').notes = [
    { id: 'bad-note', note: 'C4', start: -1, duration: 0, velocity: 2 },
  ];
  zip.file('project.json', JSON.stringify(project));

  await expect(loadDuckDawPackage(await zip.generateAsync({ type: 'blob' })))
    .rejects.toThrow(/MIDI note/i);
});


it('rejects invalid legacy JSON project references before loading', () => {
  expect(() => validatePersistedProjectState({
    bpm: 120,
    timeSignature: [4, 4],
    tracks: [],
    clips: [{
      id: 'orphan', trackId: 'missing', arrangementId: 'main', type: 'midi',
      start: 0, duration: 1, notes: [],
    }],
    markers: [],
    arrangements: [{ id: 'main', name: 'Main' }],
    activeArrangementId: 'main',
  })).toThrow(/clip|track reference/i);
});


it('accepts a minimal valid legacy JSON project with migration defaults', () => {
  expect(() => validatePersistedProjectState({
    bpm: 120,
    tracks: [{
      id: 'legacy-track', name: 'Legacy', type: 'midi', volume: 0.8, pan: 0,
      isMuted: false, isSolo: false, instrument: 'synth', color: '#fff', reverb: 0, delay: 0,
    }],
    clips: [{
      id: 'legacy-clip', trackId: 'legacy-track', arrangementId: 'main', type: 'midi',
      start: 0, duration: 4, notes: [],
    }],
  })).not.toThrow();
});

it('round-trips buses, master inserts, track inserts and sends', async () => {
  const blob = await createDuckDawPackage('Mix Graph');
  const pkg = await loadDuckDawPackage(blob);

  expect(pkg.project.buses.map(b => b.id)).toEqual(['bus-reverb', 'bus-delay']);
  expect(pkg.project.buses[0].insertEffects[0]).toMatchObject({ id: 'fx-reverb', pluginId: 'reverb', params: { decay: 2, wet: 1 } });
  expect(pkg.project.masterInserts).toEqual([{ id: 'master-fx', pluginId: 'limiter', params: { threshold: -1 }, bypass: false }]);

  const bass = pkg.project.tracks.find(t => t.id === 'track-1')!;
  expect(bass.insertEffects).toEqual([
    { id: 't1-fx', pluginId: 'eq3', params: { low: 3 }, bypass: false },
    { id: 'visual-spectrum', pluginId: 'spectrum', params: {}, bypass: false },
  ]);
  expect(bass.sends).toEqual([{ id: 't1-send', busId: 'bus-reverb', level: 0.4, preFader: true }]);
  expect(bass.outputBus).toBe('bus-delay');
});

it('rejects invalid track visual plugin instances', async () => {
  const blob = await createDuckDawPackage('Bad Visual');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const project = JSON.parse(await zip.file('project.json')!.async('text'));
  project.tracks[0].visualPlugins = [{ id: 'dup', pluginId: 'spectrum' }, { id: 'dup', pluginId: 'pitch' }];
  zip.file('project.json', JSON.stringify(project));

  await expect(loadDuckDawPackage(await zip.generateAsync({ type: 'blob' })))
    .rejects.toThrow(/visual plugin/i);
});

it('migrates legacy track visual plugins into the insert chain', () => {
  const migrated = migrateProject({
    meta: { version: '1.2.0', projectId: 'legacy-visual' },
    transport: { bpm: 120, timeSignature: [4, 4] },
    tracks: [
      {
        id: 't', name: 'T', type: 'midi', volume: 0.8, pan: 0,
        insertEffects: [{ id: 'existing', pluginId: 'eq3', params: { low: 1 }, bypass: false }],
        visualPlugins: [{ id: 'existing', pluginId: 'spectrum' }, { id: 'pitch-1', pluginId: 'pitch' }],
      },
      { id: 'audio', name: 'A', type: 'audio', volume: 0.8, pan: 0 },
    ],
    clips: [],
  });
  expect(migrated.tracks[0].visualPlugins).toBeUndefined();
  expect(migrated.tracks[0].insertEffects).toEqual([
    { id: 'existing', pluginId: 'eq3', params: { low: 1 }, bypass: false },
    { id: 'existing-visual', pluginId: 'spectrum', params: {}, bypass: false },
    { id: 'pitch-1', pluginId: 'pitch', params: {}, bypass: false },
  ]);
  expect(migrated.tracks[1].insertEffects).toEqual([]);
});

it('migrates a pre-1.2 project lacking buses and insert chains', () => {
  const migrated = migrateProject({
    tracks: [{ id: 't', name: 'T', type: 'midi', volume: 0.8, pan: 0 }],
    clips: [],
  });
  expect(migrated.buses.map((b: any) => b.id)).toEqual(['bus-reverb', 'bus-delay']);
  expect(migrated.masterInserts).toEqual([]);
  expect(migrated.tracks[0].insertEffects).toEqual([]);
  expect(migrated.tracks[0].sends).toEqual([]);
});

it('rejects a send that references a missing bus', async () => {
  const blob = await createDuckDawPackage('Bad Send');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const project = JSON.parse(await zip.file('project.json')!.async('text'));
  project.tracks[0].sends = [{ id: 's', busId: 'bus-nope', level: 0.5, preFader: false }];
  zip.file('project.json', JSON.stringify(project));

  await expect(loadDuckDawPackage(await zip.generateAsync({ type: 'blob' })))
    .rejects.toThrow(/send|bus reference/i);
});

it('rejects a bus output that references a missing bus', async () => {
  const blob = await createDuckDawPackage('Bad Bus Output');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const project = JSON.parse(await zip.file('project.json')!.async('text'));
  project.buses[0].outputBus = 'bus-ghost';
  zip.file('project.json', JSON.stringify(project));

  await expect(loadDuckDawPackage(await zip.generateAsync({ type: 'blob' })))
    .rejects.toThrow(/bus output reference/i);
});

it('migrates 1.0 projects through the registry to timing maps and metadata defaults', () => {
  const migrated = migrateProject({
    meta: { version: '1.0.0', projectId: 'old' },
    transport: { bpm: 140, timeSignature: [3, 4] },
    tracks: [{ id: 't', name: 'T', type: 'midi', volume: 0.8, pan: 0 }],
    clips: [],
  }, '1.0.0');
  expect(migrated.meta.version).toBe('1.2.0');
  expect(migrated.buses.map((b: any) => b.id)).toEqual(['bus-reverb', 'bus-delay']);
  expect(migrated.tracks[0]).toMatchObject({ insertEffects: [], sends: [], reverb: 0, delay: 0 });
  expect(migrated.tempoEvents).toEqual([{ beat: 0, bpm: 140 }]);
  expect(migrated.timeSignatureEvents).toEqual([{ beat: 0, numerator: 3, denominator: 4 }]);
  expect(migrated.swing).toEqual({ grid: '8th', amount: 0 });
  expect(migrated.keySignature).toEqual({ root: 0, scale: 'minor' });
  expect(migrated.automationLanes).toEqual([]);
});

it('rejects malformed nested project fields with specific errors', async () => {
  const cases: [string, (project: any) => void, RegExp][] = [
    ['track env', project => { project.tracks[0].env = { attack: -1, decay: 0.2, sustain: 0.5, release: 0.5 }; }, /instrument envelope/i],
    ['track params', project => { project.tracks[0].instrumentParams = { cutoff: [1, 2] }; }, /instrument parameter/i],
    ['tempo map', project => { project.tempoEvents = [{ beat: 0, bpm: 120 }, { beat: 0, bpm: 140 }]; }, /tempo map/i],
    ['meter map', project => { project.timeSignatureEvents = [{ beat: 0, numerator: 3, denominator: 5 }]; }, /time signature map/i],
    ['swing', project => { project.swing = { grid: '8th', amount: 2 }; }, /swing/i],
    ['key', project => { project.keySignature = { root: 12, scale: 'minor' }; }, /key signature/i],
    ['metadata', project => { project.meta.sampleRate = 12345; }, /metadata/i],
    ['clip offset', project => { project.clips[0].offset = -1; }, /clip/i],
    ['automation', project => {
      project.automationLanes = [{ id: 'a', target: { scope: 'track', trackId: 'ghost', param: 'volume' }, points: [], visible: true, armed: true }];
    }, /automation track reference/i],
  ];
  for (const [, mutate, pattern] of cases) {
    const blob = await createDuckDawPackage('Malformed');
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const project = JSON.parse(await zip.file('project.json')!.async('text'));
    mutate(project);
    zip.file('project.json', JSON.stringify(project));
    await expect(loadDuckDawPackage(await zip.generateAsync({ type: 'blob' }))).rejects.toThrow(pattern);
  }
});

it('round-trips metadata, tempo maps, swing and key signature', async () => {
  const blob = await createDuckDawPackage('Meta');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const project = JSON.parse(await zip.file('project.json')!.async('text'));
  project.meta = { ...project.meta, author: 'Artist', description: 'Desc', tags: ['a', 'b'], sampleRate: 96000, bitDepth: 32 };
  project.tempoEvents = [{ beat: 0, bpm: 120 }, { beat: 16, bpm: 150 }];
  project.timeSignatureEvents = [{ beat: 0, numerator: 4, denominator: 4 }, { beat: 16, numerator: 5, denominator: 4 }];
  project.swing = { grid: '16th', amount: 0.3 };
  project.keySignature = { root: 2, scale: 'dorian' };
  zip.file('project.json', JSON.stringify(project));
  const pkg = await loadDuckDawPackage(await zip.generateAsync({ type: 'blob' }));
  expect(pkg.project).toMatchObject({
    projectAuthor: 'Artist', projectDescription: 'Desc', projectTags: ['a', 'b'],
    sampleRate: 96000, bitDepth: 32, swing: { grid: '16th', amount: 0.3 },
    keySignature: { root: 2, scale: 'dorian' },
    tempoEvents: [{ beat: 0, bpm: 120 }, { beat: 16, bpm: 150 }],
  });
});
