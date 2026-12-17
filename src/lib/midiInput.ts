import type { Note } from '../store/dawStore';

interface ActiveMidiNote {
  noteNumber: number;
  startBeat: number;
  velocity: number;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiNoteToName(noteNumber: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(noteNumber)));
  return `${NOTE_NAMES[clamped % 12]}${Math.floor(clamped / 12) - 1}`;
}

export class MidiCapture {
  private recordingStartBeat = 0;
  private active = new Map<string, ActiveMidiNote[]>();
  private sustained = new Map<string, ActiveMidiNote[]>();
  private sustainOn = false;
  private completed: Note[] = [];
  private channelFilter: number | null;

  constructor(channelFilter: number | null = null) {
    this.channelFilter = channelFilter;
  }

  setChannelFilter(channel: number | null) {
    this.channelFilter = channel;
  }

  start(startBeat: number) {
    this.recordingStartBeat = startBeat;
    this.active.clear();
    this.sustained.clear();
    this.sustainOn = false;
    this.completed = [];
  }

  handleMessage(data: Uint8Array, currentBeat: number) {
    const [status = 0, data1 = 0, data2 = 0] = data;
    const command = status & 0xf0;
    const channel = status & 0x0f;
    if (this.channelFilter !== null && channel !== this.channelFilter) return;

    // Sustain pedal (CC64): hold note-offs until the pedal is released.
    if (command === 0xb0 && data1 === 64) {
      const nextSustain = data2 >= 64;
      if (this.sustainOn && !nextSustain) {
        for (const [key, notes] of this.sustained) {
          for (const note of notes) this.completed.push(this.toNote(note, currentBeat));
          this.sustained.delete(key);
        }
      }
      this.sustainOn = nextSustain;
      return;
    }
    if (command === 0xb0) return;

    const noteNumber = data1;
    const velocity = data2;
    const key = `${channel}:${noteNumber}`;

    if (command === 0x90 && velocity > 0) {
      const stack = this.active.get(key) ?? [];
      stack.push({ noteNumber, startBeat: currentBeat, velocity: velocity / 127 });
      this.active.set(key, stack);
      return;
    }
    if (command === 0x80 || (command === 0x90 && velocity === 0)) {
      const stack = this.active.get(key);
      if (!stack || stack.length === 0) return;
      const note = stack.shift()!;
      if (stack.length === 0) this.active.delete(key);
      if (this.sustainOn) {
        const held = this.sustained.get(key) ?? [];
        held.push(note);
        this.sustained.set(key, held);
      } else {
        this.completed.push(this.toNote(note, currentBeat));
      }
    }
  }

  stop(currentBeat?: number): Note[] {
    const endBeat = currentBeat ?? this.recordingStartBeat;
    for (const stack of this.active.values()) {
      for (const note of stack) this.completed.push(this.toNote(note, endBeat));
    }
    this.active.clear();
    for (const stack of this.sustained.values()) {
      for (const note of stack) this.completed.push(this.toNote(note, endBeat));
    }
    this.sustained.clear();
    return [...this.completed].sort((left, right) => left.start - right.start);
  }

  private toNote(active: ActiveMidiNote, endBeat: number): Note {
    return {
      id: crypto.randomUUID(),
      note: midiNoteToName(active.noteNumber),
      start: Math.max(0, active.startBeat - this.recordingStartBeat),
      duration: Math.max(1 / 64, endBeat - active.startBeat),
      velocity: active.velocity,
    };
  }
}

export interface MidiInputInfo {
  id: string;
  name: string;
  manufacturer: string;
}

export interface MidiConnectOptions {
  deviceId?: string | null;
  onStateChange?: (inputs: MidiInputInfo[]) => void;
  timeoutMs?: number;
}

interface MidiInputLike {
  id?: string;
  name?: string;
  manufacturer?: string;
  onmidimessage: ((event: { data: Uint8Array; timeStamp?: number }) => void) | null;
}

interface MidiAccessLike {
  inputs: { values(): IterableIterator<MidiInputLike> };
  onstatechange: (() => void) | null;
}

async function requestMidiAccess(timeoutMs = 10_000): Promise<MidiAccessLike> {
  const requestMIDIAccess = (navigator as Navigator & {
    requestMIDIAccess?: () => Promise<MidiAccessLike>;
  }).requestMIDIAccess;
  if (!requestMIDIAccess) throw new Error('Web MIDI is not supported by this browser');
  return Promise.race([
    requestMIDIAccess.call(navigator),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('MIDI access request timed out — check the browser permission prompt')), timeoutMs)),
  ]);
}

function describeInputs(access: MidiAccessLike): MidiInputInfo[] {
  return [...access.inputs.values()].map((input, index) => ({
    id: input.id ?? `input-${index}`,
    name: input.name || `MIDI Input ${index + 1}`,
    manufacturer: input.manufacturer || '',
  }));
}

export async function listMidiInputs(timeoutMs?: number): Promise<MidiInputInfo[]> {
  const access = await requestMidiAccess(timeoutMs);
  return describeInputs(access);
}

export async function connectMidiInputs(
  onMessage: (data: Uint8Array, timeStampMs?: number) => void,
  options: MidiConnectOptions = {},
): Promise<() => void> {
  const access = await requestMidiAccess(options.timeoutMs);
  const inputs = [...access.inputs.values()];
  if (inputs.length === 0) throw new Error('No MIDI input device is available');

  const selectedId = options.deviceId ?? null;
  const matchesSelection = (input: MidiInputLike) => {
    if (selectedId) return input.id === selectedId;
    return true;
  };
  if (selectedId && !inputs.some(matchesSelection)) {
    throw new Error('Selected MIDI input device is not connected');
  }

  const attach = () => {
    const all = [...access.inputs.values()];
    const targets = selectedId ? all.filter(matchesSelection) : all.slice(0, 1);
    for (const input of all) {
      if (!targets.includes(input)) input.onmidimessage = null;
    }
    for (const input of targets) {
      input.onmidimessage = event => onMessage(event.data, event.timeStamp);
    }
    options.onStateChange?.(describeInputs(access));
  };

  const handleStateChange = () => attach();
  access.onstatechange = handleStateChange;
  attach();

  return () => {
    access.onstatechange = null;
    for (const input of access.inputs.values()) input.onmidimessage = null;
  };
}
