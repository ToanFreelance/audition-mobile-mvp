/** Sandbox-only choreographer's stage-space score. Coordinates in metres; angles degrees. */
type Axis = readonly [number, number, number];
type Arms = readonly [number, number, number, number, number, number];
export type Key = {
  b: number; root?: Axis; yaw?: number; l?: Axis; r?: Axis;
  torso?: Axis; arms?: Arms;
};
export type Phrase = {
  label: string; style: string; group?: "Basic" | "Intermediate" | "Advanced"; keys: readonly Key[];
};
