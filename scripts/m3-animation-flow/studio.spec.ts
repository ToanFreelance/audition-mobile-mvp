import { test, expect } from "@playwright/test";
import { DANCE_PHRASES } from "../../lib/m3-animation-flow-sandbox/dance-phrases";
import type { Phrase } from "../../lib/m3-animation-flow-sandbox/phrase-types";
import { DEFAULT_FINISH, FINISH_PHRASES, LIBRARY, STUDIO_CUES, SONG, readSong } from "../../lib/m3-animation-flow-sandbox/studio";

test("studio displays 39 uninterrupted global turns, one Level 9 Finish and a musical outro", () => {
  expect(new Set(STUDIO_CUES.map(c => c.id)).size).toBeGreaterThanOrEqual(16);
  expect(STUDIO_CUES.filter(c => c.id in FINISH_PHRASES).length).toBe(1);
  const intro = readSong(0);
  expect([intro.turn, intro.beat, intro.cue.id]).toEqual([0, 1, "Ready"]);
  for (let i = 0; i < 39; i++) {
    const s = readSong(2000 + i * 2000 + 1500);
    expect([s.turn, s.beat, s.total]).toEqual([i+1,4,39]);
    expect(s.level).toBeGreaterThan(0);
  }
  expect(readSong(77999).cue.id in FINISH_PHRASES).toBe(false);
  const finish = readSong(78000);
  expect([finish.level, finish.turn, finish.cue.id, finish.ended]).toEqual([9,39,DEFAULT_FINISH,false]);
  expect(readSong(80000).cue.id).toBe("REST");
  expect(readSong(87999).ended).toBe(false);
  expect(readSong(SONG.durationMs).ended).toBe(true);
});

test("six finish choices use the same single chart turn and timeline", () => {
  expect(Object.keys(FINISH_PHRASES)).toHaveLength(6);
  const testCase = (id:keyof typeof FINISH_PHRASES)=> {
    expect(readSong(78000,id).cue.id).toBe(id);
    expect(readSong(80000,id).cue.id).toBe("REST");
    expect(readSong(88000,id).ended).toBe(true);
  };
  (Object.keys(FINISH_PHRASES) as Array<keyof typeof FINISH_PHRASES>).forEach(testCase);
});

test("original stage scores are unique, song exercises every normal, and endpoints recover Front", () => {
  const catalogue:Record<string,Phrase> = { ...DANCE_PHRASES, ...FINISH_PHRASES };
  const order=STUDIO_CUES.map(c=>c.id);
  expect(new Set(Object.values(catalogue).map(p=>JSON.stringify(p.keys))).size).toBe(Object.keys(catalogue).length);
  expect(Object.keys(DANCE_PHRASES).filter(id=>!order.includes(id))).toEqual([]);
  for (const [id,phrase] of Object.entries(catalogue)) {
    expect(phrase.keys.length,id).toBeGreaterThanOrEqual(7);
    expect(phrase.keys[0].b,id).toBe(0);
    expect(phrase.keys.at(-1)!.b,id).toBe(4);
    expect(phrase.keys.every((k,i)=>!i || k.b>phrase.keys[i-1].b),id).toBe(true);
    for (const key of [phrase.keys[0],phrase.keys.at(-1)!]) {
      expect(Math.hypot(...(key.root??[0,0,0])),id).toBeLessThanOrEqual(.001);
      expect((key.yaw??0)%360,id).toBe(0);
    }
    expect(LIBRARY[id].style,id).toBeTruthy();
  }
});
