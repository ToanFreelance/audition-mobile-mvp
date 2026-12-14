import { expect, test } from "@playwright/test";
import { GAME_PREFS_DEFAULTS, GAME_PREFS_KEYS, readGamePrefs, setGamePref, clearGamePrefs } from "../components/settings/game-prefs";

function storage(seed: Record<string,string> = {}) {
  const values = new Map(Object.entries(seed));
  return { values, getItem: (k: string) => values.get(k) ?? null, setItem: (k: string,v: string) => { values.set(k,v); }, removeItem: (k:string) => { values.delete(k); } };
}
test("preserves the existing keys and each valid device value", () => {
  expect(GAME_PREFS_KEYS).toEqual({ layout:"audition.controlLayout", camera:"audition.cameraPreset", size:"audition.controlSize", spacing:"audition.controlSpacing" });
  for (const spacing of [0,4,8,12,16,20,24,28]) {
    const s = storage({ "audition.controlLayout":"dpad-left", "audition.cameraPreset":"wide", "audition.controlSize":"large", "audition.controlSpacing":String(spacing), "audition.roomCameraPreset":"close" });
    expect(readGamePrefs(s)).toEqual({ layout:"dpad-left", camera:"wide", size:"large", spacing });
  }
});
test("rejects corrupt spacing rather than introducing an off-grid setting", () => {
  for (const bad of ["5","-4","32","12.5","0x10"," 4","4 ","", "Infinity","NaN","4e0"]) {
    expect(readGamePrefs(storage({ "audition.controlSpacing":bad }))).toEqual(GAME_PREFS_DEFAULTS);
  }
});
test("one unavailable key does not discard unrelated healthy settings", () => {
  expect(readGamePrefs({getItem: (k) => {
    if(k===GAME_PREFS_KEYS.camera) throw new Error("denied");
    return k===GAME_PREFS_KEYS.spacing ? "12" : null;
  }})).toEqual({...GAME_PREFS_DEFAULTS,spacing:12});
  expect(readGamePrefs(null)).toEqual(GAME_PREFS_DEFAULTS);
});
test("validates writes and resets only gameplay preferences", () => {
  const s=storage({"audition.roomCameraPreset":"wide", "Ready":"true", "auth":"untouched", "clock":"unchanged"});
  expect(setGamePref(s,"camera","close")).toBe(true);
  expect(setGamePref(s,"spacing",16)).toBe(true);
  expect(setGamePref(s,"spacing",5)).toBe(false);
  expect(readGamePrefs(s)).toEqual({...GAME_PREFS_DEFAULTS,camera:"close",spacing:16});
  expect(clearGamePrefs(s)).toBe(true);
  expect(Object.fromEntries(s.values)).toEqual({"audition.roomCameraPreset":"wide","Ready":"true","auth":"untouched","clock":"unchanged"});
});
test("unavailable browser storage returns an honest result", () => {
  expect(setGamePref(null,"camera","wide")).toBe(false);
  expect(clearGamePrefs(null)).toBe(false);
  expect(setGamePref({setItem:()=>{throw new Error();}},"layout","space-left")).toBe(false);
  expect(clearGamePrefs({removeItem:()=>{throw new Error();}})).toBe(false);
});
