// Window curation ported selectively from legacy V2.2; these are QA fixtures, not gameplay releases.
export const CMU_PIN = "09a07f54f3bbb58797325f009282d0b2048a2871";
export const WINDOWS = {
  "Dance A": { id: "111_05", start: .6, end: 3, label: "Groove" },
  "Dance B": { id: "143_35", start: 1, end: 5, label: "Macarena" },
  "Finish": { id: "120_03", start: 1, end: 2.4, label: "Upright reach" },
  "REST": { id: "83_01", start: 3.65, end: 5.2, label: "Close and settle" },
} as const;
export type Phase = keyof typeof WINDOWS;
export type Pipeline = "cmu" | "cmu-v1" | "quaternius";
export const PHASES = Object.keys(WINDOWS) as Phase[];
export const LOOKS = {
  "m3-drophunter": { hairStyle: "short", hairColor: "red",
    skinTone: "originalskin", m3Outfit: { top: "shirt", bottom: "casualshorts" } },
  "m3-neurohacker": { hairStyle: "hair1", hairColor: "yellow",
    skinTone: "originalskin", m3Outfit: { top: "simpleshirt", bottom: "shorts" } },
} as const;
export type Rig = keyof typeof LOOKS;
