import { SOLO_SEQUENCE_COUNTS, soloCycle, turnDurationMs } from "../../game/solo-easy";
import { WINDOWS } from "./fixtures";

export const SONG = {
  title: "Pocket Voltage", bpm: 120, durationMs: 88000,
  audioUrl: "/api/m3-animation-flow-sandbox/song?v=pocket-voltage-1", introMs: 2000,
} as const;

type Motion = { source: string; start: number; end: number; label: string; group: "Basic" | "Intermediate" | "Advanced" | "Finish" };
const window = (source: string, start: number, end: number, label: string, group: Motion["group"]): Motion =>
  ({ source, start, end, label, group });
export const LIBRARY = {
  "pocket-groove": window("111_05", .6, 3, "Pocket Groove", "Basic"),
  "step-point": window("94_08", 19.5, 22.7, "Point Step", "Basic"),
  "swing-kick": window("93_03", 1.2, 3.45, "Swing Kick", "Basic"),
  "twist-groove": window("141_12", .6, 2.6, "Twist Groove", "Basic"),
  "heel-switch": window("85_04", 2, 4.4, "Heel Switch", "Basic"),
  "swing-return": window("93_04", .8, 3.15, "Swing Return", "Intermediate"),
  "cross-step": window("85_04", 5, 7.6, "Cross Step", "Intermediate"),
  "upright-hit": window("85_11", 1.3, 3.8, "Upright Hit", "Intermediate"),
  "point-and-turn": window("94_08", 9.6, 12, "Point & Turn", "Intermediate"),
  "twist-release": window("141_12", 2.1, 4.4, "Twist Release", "Intermediate"),
  "charleston-pulse": window("93_08", 2, 4.6, "Charleston Pulse", "Intermediate"),
  "break-combo": window("85_04", 8.1, 12.2, "Break Combo", "Advanced"),
  "fancy-swing": window("93_08", .45, 4.55, "Fancy Swing", "Advanced"),
  "upright-break": window("85_11", 4.2, 8.2, "Upright Break", "Advanced"),
  "step-accent": window("94_08", 18.2, 22.2, "Step Accent", "Advanced"),
  "quick-feet": window("85_04", 13, 17, "Quick Feet", "Advanced"),
  "finish-reach": window(WINDOWS.Finish.id, WINDOWS.Finish.start, WINDOWS.Finish.end, "Upright Reach", "Finish"),
} as const;
export type MotionId = keyof typeof LIBRARY;
export type StudioId = MotionId | "Ready" | "REST";
type Cue = { readonly id: StudioId; readonly startMs: number; readonly endMs: number };
const turnMs = turnDurationMs(SONG.bpm);
const chart = soloCycle(1);
const picks = (group: Motion["group"]) =>
  (Object.keys(LIBRARY) as MotionId[]).filter(id => LIBRARY[id].group === group);
const basic = picks("Basic"), intermediate = picks("Intermediate"), advanced = picks("Advanced");
const createCues = () => {
  const cues: Cue[] = [{ id: "Ready", startMs: 0, endMs: SONG.introMs }];
  for (let i = 0; i < chart.length;) {
    const step = chart[i];
    const group = step.level <= 3 ? basic : step.level <= 6 ? intermediate : advanced;
    // Two-turn phrases for advanced moves, except when the next beat is the Level 9 Finish.
    const count = group === advanced && chart[i+1]?.level === step.level && !chart[i+1]?.isFinish ? 2 : 1;
    const id = step.isFinish ? "finish-reach" : group[cues.filter(c => group.includes(c.id as MotionId)).length % group.length];
    cues.push({ id, startMs: SONG.introMs + i * turnMs, endMs: SONG.introMs + (i + count) * turnMs });
    i += count;
  }
  // Deliberately not part of chart duration: only the source's onended stops the transport.
  cues.push({ id: "REST", startMs: SONG.introMs + chart.length * turnMs, endMs: SONG.durationMs });
  return cues;
};
export const STUDIO_CUES = createCues();
export const ALLOWED_STUDIO_SOURCES = [...new Set(Object.values(LIBRARY).map(m => m.source))];

export function readSong(timeMs: number) {
  const time = Math.min(SONG.durationMs, Math.max(0, timeMs));
  const i = Math.floor((time - SONG.introMs) / turnMs);
  const entry = chart[i];
  const cueIndex = STUDIO_CUES.findLastIndex(cue => time >= cue.startMs);
  const cue = STUDIO_CUES[cueIndex];
  return {
    time, cue, cueIndex, level: i >= chart.length ? 9 : entry?.level ?? 0,
    turn: Math.min(chart.length, Math.max(0, i + 1)), total: SOLO_SEQUENCE_COUNTS.reduce((a, b) => Number(a) + b, 0 as number),
    beat: 1 + Math.floor((time % turnMs) * 4 / turnMs),
    progress: (time % turnMs) / turnMs, ended: time >= SONG.durationMs,
  };
}

// One stationary shot for the authored path. Coordinates are relative to the
// chosen static center. Near-side travel needs extra depth as well as width.
export function fixedSongRadius(path: readonly { x: number; z: number }[],
  bearing: number, height: number, aspect: number, tanHalfFov: number) {
  const sin = Math.sin(bearing), cos = Math.cos(bearing);
  const view = tanHalfFov * .91;
  return Math.max(...path.map(p => {
    const forward = p.x * sin + p.z * cos;
    const lateral = Math.abs(p.x * cos - p.z * sin);
    return forward + height * .27 + Math.max(height * .78 / view,
      (lateral + height * .47) / (view * aspect));
  }));
}
