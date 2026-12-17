export const FADER_MIN_DB = -60;
export const FADER_MAX_DB = 6;
const FADER_CURVE = 1.5;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export function volumeToDb(volume: number): number {
  return volume <= 0 ? -Infinity : 20 * Math.log10(volume);
}

// Concave dB taper: resolution is finer near 0 dB and coarser toward -∞ while
// the 0..1 travel always maps to the full -60..+6 dB range.
export function volumeToFaderPosition(volume: number): number {
  if (volume <= 0) return 0;
  const db = volumeToDb(volume);
  const norm = clamp((db - FADER_MIN_DB) / (FADER_MAX_DB - FADER_MIN_DB), 0, 1);
  return Math.pow(norm, 1 / FADER_CURVE);
}

export function faderPositionToVolume(position: number): number {
  const norm = clamp(position, 0, 1);
  if (norm <= 0) return 0;
  const db = FADER_MIN_DB + Math.pow(norm, FADER_CURVE) * (FADER_MAX_DB - FADER_MIN_DB);
  return Math.pow(10, db / 20);
}

export function formatDb(db: number, digits = 1): string {
  if (!Number.isFinite(db) || db <= -90) return '-∞ dB';
  const rounded = Math.abs(db) < 0.05 ? 0 : db;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(digits)} dB`;
}

export function formatPan(pan: number): string {
  if (Math.abs(pan) < 0.01) return 'C';
  const percent = Math.round(Math.abs(pan) * 100);
  return pan < 0 ? `L${percent}` : `R${percent}`;
}

export function snapPan(value: number, threshold = 0.05): number {
  return Math.abs(value) < threshold ? 0 : clamp(value, -1, 1);
}
