import { expect, test } from "@playwright/test";
import * as T from "three";
import type { PhraseSpec } from "../../../lib/animation-flow-v2/catalog";
import { SourceFlowEngine, type PreparedPhrase } from "../../../lib/animation-flow-v2/engine";
import { HEADING_LIMITS, STAGE_FRONT } from "../../../lib/animation-flow-v2/heading";

const Y = new T.Vector3(0, 1, 0);
function fixture(make: (phrase: (
  id: string, role: PhraseSpec["role"], x: (time: number) => number,
  heading?: number, protection?: [number, number][],
) => PreparedPhrase) => PreparedPhrase[]) {
  const root = new T.Bone(), bones = [root];
  root.name = "Hips";
  for (const [name, x, z] of [
    ["LeftUpLeg", 1, 0], ["RightUpLeg", -1, 0], ["LeftArm", 1, 0], ["RightArm", -1, 0],
    ["LeftFoot", 1, 0], ["RightFoot", -1, 0], ["LeftToeBase", 1, 1], ["RightToeBase", -1, 1],
  ] as const) {
    const b = new T.Bone(); b.name = name; b.position.set(x, 1, z); root.add(b); bones.push(b);
  }
  const phrases = make((id, role, x, heading = 0, protection) => ({
    spec: {
      id, role, source: id, label: id, group: id, start: 0, end: 2, policy: "FREE",
      exitMarkers: [1, 2], referenceBpm: 120, tempoBasis: "testing-assumption", protectedRanges: protection,
    },
    duration: 2, clip: new T.AnimationClip(id, 2, []),
    translation: { evaluate: t => [x(t), 0, 0] },
    rotations: bones.map((_, i) => ({ evaluate: () => new T.Quaternion().setFromAxisAngle(Y, i === 0 ? heading : 0).toArray() })),
    path: [0, .5, 1, 2].map(t => new T.Vector3(x(t), 0, 0)),
    headings: [heading, heading, heading], sourceScale: 1, floorReference: 0,
  }));
  return new SourceFlowEngine({ root, bones, names: bones.map(b => b.name), scale: 1 }, new Map(phrases.map(p => [p.spec.id, p])));
}

test("protected gameplay preflight uses the commit beat's displayed XZ and rejects a path crossing the radius", () => {
  const flow = fixture(phrase => [
    phrase("A", "core", t => Math.min(1.2 * t, 1.2), 0, [[0, 1]]),
    phrase("B", "core", t => .2 * t),
  ]);
  flow.start("A");
  expect(flow.placementAtExit("B", 1, true)).toBeNull();
  expect(Math.hypot(...flow.placementDecisions.get("B")!.rootXZ)).toBeCloseTo(1.2);
  expect(flow.request("B", 1, undefined, true)).toBe(true); // Queued, not a successful commit.
  expect(flow.pending?.dueBeat).toBe(2);
  flow.update(2);
  expect(flow.snapshot().current).toBe("A");
  expect(flow.snapshot().stageAnchor).toEqual([0, 0, 0]);
});

test("changing from 120 to 200 BPM mid-fade leaves entry continuous and caps placement-added yaw", () => {
  const flow = fixture(phrase => [
    phrase("A", "fixture", () => 0, STAGE_FRONT - 44 * Math.PI / 180),
    phrase("B", "core", () => 0),
  ]);
  flow.start("A");
  const before = flow.rig.root.quaternion.clone();
  expect(flow.request("B", 1, .15, true)).toBe(true);
  const row = flow.history.at(-1)!;
  expect(Math.abs(row.orientation.headingDeltaDeg)).toBeGreaterThan(30);
  expect(row.entryDisplacement).toBeLessThan(1e-6);
  expect(flow.rig.root.quaternion.angleTo(before)).toBeLessThan(1e-6);
  for (let i = 1; i <= 200; i++) {
    if (i === 20) flow.bpm = 200;
    flow.update(1 + row.headingBlendBeats * i / 200);
  }
  expect(row.orientation.measuredMaxYawDegPerSecond).toBeLessThanOrEqual(HEADING_LIMITS.transitionAddedYawDegPerSecond + .01);
  expect(flow.snapshot().orientation.predictionBudgetBpm).toBe(200);
});
