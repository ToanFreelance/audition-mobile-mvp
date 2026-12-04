import { expect, test } from "@playwright/test";
import * as T from "three";
import { plantWeights, kneeTarget } from "../../lib/m3-animation-flow-sandbox/stance";

const sample = (x: number, y = 0, heelX = x) => ({ toe: new T.Vector3(x, y, 0), heel: new T.Vector3(heelX, y, 0) });
const times = Array.from({length: 20}, (_, i) => i / 30);

test("sustained two-point stationary support settles with soft edges", () => {
  const w = plantWeights(times, times.map(() => sample(0)), 0);
  expect(w[0]).toBe(0);
  expect(w[8]).toBeGreaterThan(.93);
  expect(w.at(-1)).toBe(0);
});

test("toe pivot, deliberate slide, and raised feet are not pinned", () => {
  for (const input of [times.map(t => sample(0, 0, t * .6)), times.map(t => sample(t * .65)),
    times.map(t => ({ toe: new T.Vector3(), heel: new T.Vector3(0, t * .65, 0) })), times.map(() => sample(0, .17))]) {
    expect(Math.max(...plantWeights(times, input, 0))).toBe(0);
  }
});

test("brief passes through the ground threshold do not make a planted segment", () => {
  const input = times.map((_, i) => sample(0, i >= 6 && i <= 8 ? 0 : .12));
  expect(Math.max(...plantWeights(times, input, 0))).toBe(0);
});

test("two-segment knee target preserves bone lengths and natural knee pole even near unreachable goals", () => {
  const h = new T.Vector3(0, 1, 0);
  const k = new T.Vector3(0, .56, .18);
  const a = new T.Vector3(0, .08, .03);
  for (const goal of [new T.Vector3(.05, .09, .07), new T.Vector3(0, -1, 0)]) {
    const sol = kneeTarget(h, k, a, goal);
    expect(h.distanceTo(sol.knee)).toBeCloseTo(h.distanceTo(k), 6);
    expect(sol.knee.distanceTo(sol.ankle)).toBeCloseTo(k.distanceTo(a), 6);
    expect(sol.knee.z).toBeGreaterThan(0);
  }
});

test("a stage-authored anatomical pole bends the knee forward and away from the centre", () => {
  const hip = new T.Vector3(.08, .78, 0);
  const knee = new T.Vector3(-.055, .39, .13);
  const ankle = new T.Vector3(.13,.08,0);
  const goal = new T.Vector3(.13,.11,0);
  const solved = kneeTarget(hip,knee,ankle,goal,new T.Vector3(.49,0,1));
  expect(solved.knee.x).toBeGreaterThan(.15);
  expect(solved.knee.z).toBeGreaterThan(.10);
  expect(solved.ankle.distanceTo(goal)).toBeLessThan(1e-6);
});
