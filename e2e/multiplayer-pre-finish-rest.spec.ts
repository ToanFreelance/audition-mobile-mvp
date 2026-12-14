import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { zoneEntryMs, zoneExitMs } from "../game/solo-easy";
import {
  describeSharedTurn,
  firstFinishTurn,
  repeatCycleTurns,
} from "../multiplayer/determinism";
import { MultiplayerGameplayRuntime, type MultiplayerGameplayJudgementEvent } from "../multiplayer/gameplay-runtime";
import { createP41QaFixture } from "../multiplayer/simulated-room";

const { manifest } = createP41QaFixture();
const bpm = manifest.gameplay.bpmExact;
const target = (turn: number) => describeSharedTurn(manifest, turn).targetSpaceMs;
const expiry = (turn: number) => zoneExitMs(target(turn), bpm);
const first = firstFinishTurn(manifest), period = repeatCycleTurns(manifest);

function actor(id: string) {
  let now = 0;
  const events: MultiplayerGameplayJudgementEvent[] = [];
  const runtime = new MultiplayerGameplayRuntime(manifest, id, {
    onJudgement: event => events.push(event),
  });
  runtime.setTimeSource(() => now);
  runtime.start();
  const at = (time: number) => {
    if (time < now) throw new Error("Fixture clock must not rewind");
    now = time;
    return runtime.snapshot();
  };
  const hit = (turn: number, time = target(turn)) => {
    expect(at(time)).toMatchObject({ activeCommandTurn: turn, commandVisible: true });
    for (const token of describeSharedTurn(manifest, turn).command) {
      expect(runtime.handleDirection(token.requiredDirection)).toBe(true);
    }
    return runtime.handleSpace();
  };
  return { runtime, events, at, hit };
}

function playEarlier(client: ReturnType<typeof actor>, before: number, alternate = false) {
  for (let turn = 0; turn < before; turn++) {
    const s = client.at(target(turn));
    if (s.activeCommandTurn !== turn || !s.commandVisible) continue;
    if (alternate && turn % 2 === 1) client.at(expiry(turn) + 1);
    else expect(client.hit(turn)).toBe("perfect");
  }
}

for (const finish of [38, 62]) {
  test(`L9 F${finish}: local success and MISS agree on the silent slot and canonical Finish reveal`, () => {
    expect(first).toBe(38);
    expect(period).toBe(24);
    expect(manifest.gameplay.sequenceCounts[8]).toBe(6);
    const preRest = finish - 1, lastDance = finish - 2, reveal = target(preRest);
    const host = actor("human-host"), peer = actor("bot-1");
    playEarlier(host, lastDance);
    playEarlier(peer, lastDance, true);
    // The different local path still accepts legal input just after F−2 target.
    const outcome = peer.hit(lastDance, target(lastDance) + 12);
    expect(outcome).not.toBeNull();
    expect(outcome).not.toBe("miss");
    for (const client of [host, peer]) {
      const before = client.at(reveal - 1);
      expect(before.commandVisible).toBe(false);
      expect(client.runtime.handleDirection(describeSharedTurn(manifest, finish).command[0].requiredDirection)).toBe(false);
      expect(client.runtime.handleSpace()).toBeNull();
      expect(client.events.some(event => event.absoluteTurn === preRest)).toBe(false);
      const now = client.at(reveal);
      expect(now).toMatchObject({ activeCommandTurn: finish, activeCommandIsFinish: true,
        commandVisible: true, revealAtSongTimeMs: reveal, activeTargetSpaceMs: target(finish) });
      expect(now.activeCommandHash).toBe(describeSharedTurn(manifest, finish).commandHash);
    }
    expect(host.hit(finish)).toBe("perfect");
    expect(host.runtime.isAudioEnded).toBe(false);
    expect(host.runtime.isStarted).toBe(true);
    for (let t = finish + 1; t <= finish + 4; t++) {
      expect(host.at(target(t) + 1).globalRoomRest).toBe(true);
    }
    expect(host.at(target(finish + 5) + 1)).toMatchObject({ globalRoomRest: false, activeCommandTurn: finish + 5 });
    expect(host.events.filter(event => event.absoluteTurn > finish && event.absoluteTurn <= finish + 4)).toEqual([]);
    expect(describeSharedTurn(manifest, finish).command.filter(token => token.reverse)).toHaveLength(1);
  });

  test(`L9 F${finish}: dropped frames and a late F−2 MISS cannot create a rest judgement`, () => {
    const preRest = finish - 1, lastDance = finish - 2, reveal = target(preRest);
    for (const alternate of [false, true]) {
      const client = actor("human-host");
      playEarlier(client, lastDance, alternate);
      const before = client.at(target(lastDance) - 1);
      if (alternate) expect(before).toMatchObject({ activeCommandTurn: lastDance, commandVisible: true });
      const caughtUp = client.at(expiry(preRest) + 1);
      expect(caughtUp).toMatchObject({ activeCommandTurn: finish, activeCommandIsFinish: true,
        commandVisible: true, revealAtSongTimeMs: reveal, activeTargetSpaceMs: target(finish) });
      expect(client.events.filter(event => event.absoluteTurn >= lastDance)).toMatchObject(alternate
        ? [{ absoluteTurn: lastDance, judgement: "miss", isFinish: false }]
        : []);
      expect(client.runtime.isAudioEnded).toBe(false);
    }
  });

  test(`L9 F${finish}: short Audio End stops without a rest or Finish judgement`, () => {
    const preRest = finish - 1, reveal = target(preRest);
    const client = actor("human-host");
    playEarlier(client, preRest);
    expect(client.at(reveal - 5).commandVisible).toBe(false);
    client.runtime.markAudioEnded();
    expect(client.runtime.snapshot()).toMatchObject({ audioEnded: true, started: false, commandVisible: false });
    expect(client.events.some(event => event.absoluteTurn >= preRest)).toBe(false);
    expect(client.runtime.handleSpace()).toBeNull();
  });
}

test("Finish label and red treatment wait for actual command visibility", () => {
  const source = readFileSync("components/multiplayer/LiveMultiplayerGameplay.tsx", "utf8");
  expect(/const finishCommandVisible\s*=\s*snapshot.commandVisible\s*&&\s*active.isFinish;/.test(source)).toBe(true);
  expect(/finishCommandVisible\s*&&\s*<strong data-testid="finish-label"/.test(source)).toBe(true);
  expect(/finishCommandVisible\s*\?\s*"finish"\s*:\s*"normal"/.test(source)).toBe(true);
});

test('Q-G6 multiplayer early incomplete SPACE and zone entry incomplete SPACE are local MISS without shifting peer timing', () => {
  const host = actor('human-host'), peer = actor('bot-1');
  const early = zoneEntryMs(target(0), bpm) - 1;
  expect(host.at(early)).toMatchObject({ activeCommandTurn: 0, commandVisible: true, awaitingSpace: false });
  expect(peer.at(early).activeTargetSpaceMs).toBe(target(0));
  expect(host.runtime.handleSpace()).toBe('miss');
  expect(host.runtime.handleSpace()).toBeNull();
  expect(host.events).toMatchObject([{ absoluteTurn: 0, judgement: 'miss', atSongTimeMs: early }]);
  const entry = zoneEntryMs(target(0), bpm);
  expect(peer.at(entry).activeTargetSpaceMs).toBe(target(0));
  expect(peer.runtime.handleSpace()).toBe('miss');
  expect(peer.runtime.handleSpace()).toBeNull();
  expect(peer.events).toMatchObject([{ absoluteTurn: 0, judgement: 'miss', atSongTimeMs: entry }]);
  const complete = actor('bot-1');
  expect(complete.hit(0)).toBe('perfect');
  expect(host.at(target(0)).globalAbsoluteTurn).toBe(peer.at(target(0)).globalAbsoluteTurn);
});

test('Q-G6 Gameplay never binds the visual gauge to pointer input', () => {
  for (const path of ['components/GameShell.tsx', 'components/multiplayer/LiveMultiplayerGameplay.tsx']) {
    const source = readFileSync(path, 'utf8');
    const gauge = source.match(/<AuditionGauge\b[\s\S]*?\/>/u)?.[0];
    expect(gauge).toBeDefined();
    expect(gauge).not.toContain('onPointerDown');
  }
});

test('Q-G13 closing score-zone edge: partial arrow entry yields a single MISS, completed command still scores', () => {
  const partial = actor('human-host'), complete = actor('bot-1');
  expect(partial.hit(0)).toBe('perfect');
  expect(complete.hit(0)).toBe('perfect');
  const tokens = describeSharedTurn(manifest, 1).command;
  expect(tokens.length).toBeGreaterThan(1);
  partial.at(expiry(1));
  expect(partial.runtime.handleDirection(tokens[0].requiredDirection)).toBe(true);
  expect(partial.runtime.snapshot()).toMatchObject({ completedDirections: 1, awaitingSpace: false });
  expect(partial.runtime.handleSpace()).toBe('miss');
  expect(partial.runtime.handleSpace()).toBeNull();
  expect(partial.events.filter(event => event.absoluteTurn === 1)).toMatchObject([
    { absoluteTurn: 1, judgement: 'miss', atSongTimeMs: expiry(1) },
  ]);
  expect(complete.hit(1, expiry(1) - 1)).toBe('bad');
  expect(partial.runtime.stats.score).toBe(1000);
  expect(complete.runtime.stats.score).toBe(1400);
});
