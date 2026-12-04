import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { fixedSongRadius, LIBRARY, STUDIO_CUES, SONG, readSong } from "../../lib/m3-animation-flow-sandbox/studio";

test("studio displays 39 uninterrupted global turns, one Level 9 Finish and a musical outro", () => {
  expect(new Set(STUDIO_CUES.map(c => c.id)).size).toBeGreaterThanOrEqual(16);
  expect(STUDIO_CUES.filter(c => c.id.startsWith("finish")).length).toBe(1);
  const intro = readSong(0);
  expect([intro.turn, intro.beat, intro.cue.id]).toEqual([0, 1, "Ready"]);
  for (let i = 0; i < 39; i++) {
    const s = readSong(2000 + i * 2000 + 1500);
    expect([s.turn, s.beat, s.total]).toEqual([i+1,4,39]);
    expect(s.level).toBeGreaterThan(0);
  }
  expect(readSong(77999).cue.id).not.toMatch(/^finish/);
  const finish = readSong(78000);
  expect([finish.level, finish.turn, finish.cue.id, finish.ended]).toEqual([9,39,"finish-reach",false]);
  expect(readSong(80000).cue.id).toBe("REST");
  expect(readSong(87999).ended).toBe(false);
  expect(readSong(SONG.durationMs).ended).toBe(true);
});

test("each curated window fits its independently pinned BVH on disk", () => {
  const root = process.env.M3_REPLAY_DIR;
  test.skip(!root, "Point M3_REPLAY_DIR at the verified offline fixture bytes.");
  for (const [id, motion] of Object.entries(LIBRARY)) {
    const source = readFileSync(join(root!, "cmu", motion.source + ".bvh"), "utf8");
    const count = Number(source.match(/^Frames:\s*(\d+)/m)?.[1]);
    const step = Number(source.match(/^Frame Time:\s*([\d.]+)/m)?.[1]);
    expect(motion.start, id).toBeGreaterThanOrEqual(0);
    expect(motion.end, id).toBeGreaterThan(motion.start);
    expect(motion.end, id).toBeLessThanOrEqual((count - 1) * step);
  }
});

test("fixed framing includes travel towards and across the lens on a phone", () => {
  const path = [{ x: -2, z: -1.8 }, { x: 2, z: 1.8 }];
  const aspect = .84, tan = .287, height = 1.55;
  const radius = fixedSongRadius(path, 0, height, aspect, tan);
  for (const p of path) {
    expect((Math.abs(p.x) + height * .44) / ((radius - p.z) * tan * aspect)).toBeLessThanOrEqual(.95);
  }
  expect(radius).toBeGreaterThan(fixedSongRadius(path.map(() => ({x:0,z:0})), 0, height, aspect, tan));
});
