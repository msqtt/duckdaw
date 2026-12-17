type Listener = (files: File[]) => void;
const listeners = new Set<Listener>();

export function openMidiImportFiles(files: File[]): void {
  if (files.length === 0) return;
  for (const listener of listeners) listener(files);
}

export function subscribeMidiImportFiles(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
