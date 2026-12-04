import { test, expect } from "@playwright/test";
import { anchorPlacement, type RootFrame } from "../../lib/m3-animation-flow-sandbox/stage-anchor";
const close = (value: number, to: number) => expect(value).toBeCloseTo(to, 8);
test("authored travel and a full rotation survive while the terminal transform sums to zero", () => {
  const path: RootFrame[] = [{ x: 0.2, z: -.4, yaw: .37 }, { x: 1.03, z: -.16, yaw: Math.PI + .37 },
    { x: .5, z: .1, yaw: 2 * Math.PI + .37 }];
  const [a,b,c] = anchorPlacement(path);
  close(a.x, 0); close(a.z,0); close(a.yaw,0); close(c.x,0); close(c.z,0); close(c.yaw,2*Math.PI);
  expect(Math.hypot(b.x,b.z)).toBeGreaterThan(.4);
  close(b.yaw,Math.PI);
});
test("sampling a continuous track across yaw wrap doesn't create a turn back", () => {
  const v = anchorPlacement([170, 179, -170, -110, 0, 170].map(yaw=>({ x: 0, z: 0, yaw: yaw / 180 * Math.PI })));
  expect(v.every((f,i)=> i===0 || f.yaw>=v[i-1].yaw)).toBeTruthy();
});
