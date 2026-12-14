import { expect, test } from "@playwright/test";
import { WebAudioTransport } from "../game/web-audio-transport";
import { MUSIC_VOLUME_KEY, readMusicVolume, setMusicVolumePref } from "../components/settings/game-prefs";

test("device Music volume defaults to 100 and stores only whole percent values", () => {
  let value: string | null = null;
  const storage = {
    getItem(key: string) { expect(key).toBe(MUSIC_VOLUME_KEY); return value; },
    setItem(key: string, next: string) { expect(key).toBe(MUSIC_VOLUME_KEY); value = next; },
  };
  expect(readMusicVolume(null)).toBe(100);
  for (const invalid of ["", "03", "-1", "101", "0.5", " 70", "NaN"]) {
    value = invalid;
    expect(readMusicVolume(storage)).toBe(100);
  }
  expect(setMusicVolumePref(storage, 0)).toBe(true);
  expect(readMusicVolume(storage)).toBe(0);
  expect(setMusicVolumePref(storage, 37)).toBe(true);
  expect(readMusicVolume(storage)).toBe(37);
  expect(setMusicVolumePref(storage, 37.5)).toBe(false);
  expect(setMusicVolumePref(storage, Infinity)).toBe(false);
  expect(readMusicVolume(storage)).toBe(37);
});

test("opt-in output gain changes without touching the already scheduled source or owned shared clock", async () => {
  const gains: number[] = [];
  let gainCreates = 0, disconnects = 0, starts = 0, closes = 0;
  let sourceConnection: unknown;
  const destination = {};
  const musicNode = {
    gain: { setValueAtTime: (value: number) => gains.push(value) },
    connect: (node: unknown) => expect(node).toBe(destination),
    disconnect: () => { disconnects += 1; },
  };
  const context = {
    state: "running" as AudioContextState,
    currentTime: 1,
    destination,
    createGain: () => { gainCreates += 1; return musicNode; },
    createBufferSource: () => ({
      buffer: null, connect: (node: unknown) => { sourceConnection = node; },
      start: (when: number) => { expect(when).toBe(1.5); starts += 1; },
      stop: () => undefined, disconnect: () => undefined, onended: null,
    }),
    close: () => { closes += 1; },
  };
  const transport = new WebAudioTransport("fixture", context as unknown as AudioContext);
  (transport as unknown as { buffer: AudioBuffer }).buffer = { duration: 2 } as AudioBuffer;
  transport.setMusicVolume(0);
  expect(gainCreates).toBe(1);
  expect(starts).toBe(0);
  await transport.playAtContextTime(1.5);
  expect(sourceConnection).toBe(musicNode);
  expect(gains).toEqual([0]);
  context.currentTime = 2;
  transport.setMusicVolume(55);
  expect(gains).toEqual([0, .55]);
  transport.setMusicVolume(NaN);
  expect(gains).toEqual([0, .55]);
  expect(transport.getCurrentTimeMs()).toBe(500);
  expect(transport.getEpochClockProbe().scheduledStartSec).toBe(1.5);
  expect(starts).toBe(1);
  expect(gainCreates).toBe(1);
  await transport.destroy();
  expect(disconnects).toBe(1);
  expect(closes).toBe(0);
});
