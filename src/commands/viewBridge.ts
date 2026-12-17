export interface ArrangeHandlers {
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  goStart: () => void;
  goEnd: () => void;
}

export interface PianoRollHandlers {
  zoomIn: () => void;
  zoomOut: () => void;
  quantize: () => void;
  nudge: (direction: 'left' | 'right' | 'up' | 'down', large: boolean) => void;
  selectAll: () => void;
}

export interface UiHandlers {
  openPalette: () => void;
  openShortcuts: () => void;
  openWelcome: () => void;
}

let arrangeHandlers: ArrangeHandlers | null = null;
let pianoRollHandlers: PianoRollHandlers | null = null;
let uiHandlers: UiHandlers = { openPalette: () => {}, openShortcuts: () => {}, openWelcome: () => {} };

export function setArrangeHandlers(handlers: ArrangeHandlers | null): void {
  arrangeHandlers = handlers;
}

export function getArrangeHandlers(): ArrangeHandlers | null {
  return arrangeHandlers;
}

export function setPianoRollHandlers(handlers: PianoRollHandlers | null): void {
  pianoRollHandlers = handlers;
}

export function getPianoRollHandlers(): PianoRollHandlers | null {
  return pianoRollHandlers;
}

export function setUiHandlers(handlers: Partial<UiHandlers>): void {
  uiHandlers = { ...uiHandlers, ...handlers };
}

export function getUiHandlers(): UiHandlers {
  return uiHandlers;
}
