import { expect, test } from "@playwright/test";
import { WebAudioTransport } from "../game/web-audio-transport";

function fixture() {
  type Source = { onended: null | (() => void); connect: () => void; disconnect: () => void; start: () => void; stop: () => void; buffer: AudioBuffer | null };
  const sources: Source[] = [];
  const context = {
    state: "running",
    currentTime: 1,
    destination: {},
    createBufferSource() {
      const source: Source = {
        buffer: null, onended: null,
        connect() {}, disconnect() {}, start() {}, stop() {},
      };
      sources.push(source);
      return source;
    },
  };
  const transport = new WebAudioTransport("fixture", context as unknown as AudioContext);
  (transport as unknown as { buffer: AudioBuffer }).buffer = { duration: 2 } as AudioBuffer;
  return { transport, context, sources };
}

test("a paused source near end is not natural AUDIO END, even with a queued stale callback", async () => {
  const { transport, context, sources } = fixture();
  await transport.playAtContextTime(1.5);
  const staleEnded = sources[0].onended!;
  context.currentTime = 3.498;
  transport.pause();
  expect(transport.playing).toBe(false);
  // This actual transport state satisfies the old gameplay end predicate.
  expect(transport.getCurrentTimeMs()).toBeGreaterThanOrEqual(transport.durationMs - 5);
  staleEnded();
  expect(transport.naturallyEnded).toBe(false);
});

test("seeking to the exact endpoint does not complete an unplayed source", () => {
  const { transport } = fixture();
  transport.seek(2000);
  expect(transport.getCurrentTimeMs()).toBe(2000);
  expect(transport.naturallyEnded).toBe(false);
});

test("only the current natural source can complete; seek, new source, reset and destroy clear the observation", async () => {
  const { transport, sources } = fixture();
  await transport.playAtContextTime(1.5);
  const oldEnded = sources[0].onended!;
  await transport.playAtContextTime(1.6);
  oldEnded();
  expect(transport.naturallyEnded).toBe(false);
  sources[1].onended!();
  expect(transport.naturallyEnded).toBe(true);
  expect(transport.getCurrentTimeMs()).toBe(2000);
  expect(transport.playing).toBe(false);
  transport.seek(2000);
  expect(transport.naturallyEnded).toBe(false);
  await transport.playAtContextTime(1.7);
  sources[2].onended!();
  expect(transport.naturallyEnded).toBe(true);
  transport.reset();
  expect(transport.naturallyEnded).toBe(false);
  await transport.play();
  sources[3].onended!();
  expect(transport.naturallyEnded).toBe(true);
  await transport.destroy();
  expect(transport.naturallyEnded).toBe(false);
});
