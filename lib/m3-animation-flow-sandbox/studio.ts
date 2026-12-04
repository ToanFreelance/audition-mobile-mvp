import { SOLO_SEQUENCE_COUNTS, soloCycle, turnDurationMs } from "../../game/solo-easy";
import { DANCE_PHRASES } from "./dance-phrases";
import { FINISH_PHRASES } from "./finish-phrases";
export { FINISH_PHRASES };
export type FinishId = keyof typeof FINISH_PHRASES;
export const DEFAULT_FINISH: FinishId = "spin";

export const SONG = {
  title: "Pocket Voltage", bpm: 120, durationMs: 88000,
  audioUrl: "/api/m3-animation-flow-sandbox/song?v=pocket-voltage-1", introMs: 2000,
} as const;

export const LIBRARY = {
  ...Object.fromEntries(Object.entries(DANCE_PHRASES)),
  ...Object.fromEntries(Object.entries(FINISH_PHRASES).map(([id, phrase]) => [id, { ...phrase, group: "Finish" as const }])),
} as Record<string, { label:string; style:string; group: "Basic"|"Intermediate"|"Advanced"|"Finish" }>;
export type MotionId = keyof typeof LIBRARY;
export type StudioId = MotionId | "Ready" | "REST";
type Cue = { readonly id: StudioId; readonly startMs: number; readonly endMs: number };
const turnMs = turnDurationMs(SONG.bpm);
const chart = soloCycle(1);
const picks = (group: string) =>
  Object.keys(DANCE_PHRASES).filter(id => DANCE_PHRASES[id as keyof typeof DANCE_PHRASES].group === group);
const groups = [picks("Basic"), picks("Intermediate"), picks("Advanced")];
function createCues(): Cue[] {
  const cues: Cue[] = [{ id: "Ready", startMs: 0, endMs: SONG.introMs }];
  const used = [0,0,0];
  chart.forEach((step,i) => {
    const level = step.level;
    // Keep the chart. Use unrepeated phrases first, staying in the intended
    // difficulty group when possible and avoiding adjacent repeated styles.
    const rank = level <= 3 ? 0 : level <= 6 ? 1 : 2;
    const main = groups[rank];
    const remaining = [...main.slice(used[rank]), ...groups.flatMap((g,j) => j === rank ? [] : g.slice(used[j]))];
    const last = cues.at(-1)!.id;
    const chosen = step.isFinish ? DEFAULT_FINISH :
      remaining.find(id => LIBRARY[id].style !== LIBRARY[last]?.style) ??
      remaining[0] ?? main[(i + level) % main.length];
    if (!step.isFinish) {
      const j = groups.findIndex(g=>g.includes(chosen));
      const at = groups[j].indexOf(chosen);
      // Preserve the complete unused pool when switching between styles.
      if (at >= used[j]) {
        const [entry] = groups[j].splice(at,1);
        groups[j].splice(used[j]++,0,entry);
      }
    }
    cues.push({ id:chosen, startMs:SONG.introMs+i*turnMs, endMs:SONG.introMs+(i+1)*turnMs });
  });
  cues.push({ id: "REST", startMs: SONG.introMs + chart.length * turnMs, endMs: SONG.durationMs });
  return cues;
}
export const STUDIO_CUES = createCues();
export function readSong(timeMs: number, finish: FinishId = DEFAULT_FINISH) {
  const time = Math.min(SONG.durationMs, Math.max(0, timeMs));
  const i = Math.floor((time - SONG.introMs) / turnMs);
  const entry = chart[i];
  const cueIndex = STUDIO_CUES.findLastIndex(cue => time >= cue.startMs);
  const original = STUDIO_CUES[cueIndex];
  const cue = original.id === DEFAULT_FINISH ? { ...original, id:finish } : original;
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
