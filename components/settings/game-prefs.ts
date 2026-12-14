export type ControlLayout = "space-left" | "dpad-left";
export type CameraPreset = "center" | "wide" | "close";
export type ControlSize = "default" | "large";
export const CONTROL_SPACING_MAX = 28;
export const CONTROL_SPACING_STEP = 4;

type GamePrefs = { layout: ControlLayout; camera: CameraPreset; size: ControlSize; spacing: number };

export const GAME_PREFS_KEYS = {
  layout: "audition.controlLayout",
  camera: "audition.cameraPreset",
  size: "audition.controlSize",
  spacing: "audition.controlSpacing",
} as const;

export const GAME_PREFS_DEFAULTS: Readonly<GamePrefs> = Object.freeze({
  layout: "space-left", camera: "center", size: "default", spacing: 0,
});

const isLayout = (v: unknown): v is ControlLayout => v === "space-left" || v === "dpad-left";
const isCamera = (v: unknown): v is CameraPreset => v === "center" || v === "wide" || v === "close";
const isSize = (v: unknown): v is ControlSize => v === "default" || v === "large";
const isSpacing = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= CONTROL_SPACING_MAX && v % CONTROL_SPACING_STEP === 0;

export function normalizeControlSpacing(value: number) {
  return Number.isFinite(value) ? Math.min(CONTROL_SPACING_MAX,
    Math.max(0, Math.round(value / CONTROL_SPACING_STEP) * CONTROL_SPACING_STEP)) : 0;
}

export function gamePrefsStorage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}

export function readGamePrefs(storage: Pick<Storage,"getItem"> | null): GamePrefs {
  function read(field: keyof GamePrefs) {
    try { return storage?.getItem(GAME_PREFS_KEYS[field]) ?? null; } catch { return null; }
  }
  const layout = read("layout"), camera = read("camera"), size = read("size"), raw = read("spacing");
  const spacing = raw !== null && /^(0|[1-9]\d*)$/.test(raw) ? Number(raw) : NaN;
  return {
    layout: isLayout(layout) ? layout : GAME_PREFS_DEFAULTS.layout,
    camera: isCamera(camera) ? camera : GAME_PREFS_DEFAULTS.camera,
    size: isSize(size) ? size : GAME_PREFS_DEFAULTS.size,
    spacing: isSpacing(spacing) ? spacing : GAME_PREFS_DEFAULTS.spacing,
  };
}

const validators = { layout: isLayout, camera: isCamera, size: isSize, spacing: isSpacing };
export function setGamePref<K extends keyof GamePrefs>(storage: Pick<Storage,"setItem"> | null, field: K, value: GamePrefs[K]) {
  if (!storage || !validators[field](value)) return false;
  try { storage.setItem(GAME_PREFS_KEYS[field],String(value)); return true; } catch { return false; }
}

export function clearGamePrefs(storage: Pick<Storage,"removeItem"> | null) {
  if (!storage) return false;
  let success = true;
  for (const key of Object.values(GAME_PREFS_KEYS)) {
    try { storage.removeItem(key); } catch { success = false; }
  }
  return success;
}
