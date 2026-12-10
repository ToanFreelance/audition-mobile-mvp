import { expect, test } from "@playwright/test";
import { describeSharedTurn } from "../multiplayer/determinism";
import { DEFAULT_SOLO_SETTINGS } from "../game/solo-easy";
import {
  beginCanonicalLobbyPreload,
  beginLobbyPreload,
  restoreRoomMatchStartSession,
} from "../multiplayer/lobby-start-handoff";
import {
  freezeLobbyMatch,
  type LobbyMatchFreezeInput,
} from "../multiplayer/lobby-match-freeze";
import {
  addParticipant,
  changeStage,
  setGuestReady,
} from "../multiplayer/room-state";
import {
  createP53QaGuestParticipant,
  createP53SyncedWaitingRoomBase,
} from "../multiplayer/waiting-room-qa";

function freezeInput(): LobbyMatchFreezeInput {
  return {
    matchId: "p52-match",
    audioVersion: "audio-v1",
    audioHash: "sha256:audio-v1",
    chartVersion: "chart-v1",
    chartHash: "sha256:chart-v1",
    characterRuntimeVersion: "character-v1",
    animationReleaseVersion: 3,
    animationReleaseHash: "sha256:animation-v3",
    gameplayConfigVersion: "solo-easy-locked-v1",
    gameplayConfigHash: "sha256:solo-easy-locked-v1",
    seed: 123,
    bpmExact: 101.0504,
    spaceStartMs: 10083,
    sequenceCounts: DEFAULT_SOLO_SETTINGS.sequenceCounts,
    commandLengths: DEFAULT_SOLO_SETTINGS.commandLengths,
    finishRestTurns: DEFAULT_SOLO_SETTINGS.finishRestTurns,
  };
}

function readyRoom(roomId: string) {
  let room = addParticipant(
    createP53SyncedWaitingRoomBase(roomId),
    createP53QaGuestParticipant(),
  );
  room = setGuestReady(room, "p51-guest", true);
  return room;
}

test("P5.2 host freezes one manifest and persists one P4.4 preloading session", () => {
  const waiting = readyRoom("p52-handoff");
  const manifest = freezeLobbyMatch(
    waiting,
    waiting.hostParticipantId,
    freezeInput(),
  );

  const transition = beginLobbyPreload(
    waiting,
    waiting.hostParticipantId,
    manifest,
    1,
  );

  expect(transition.room.status).toBe("preloading");
  expect(transition.room.revision).toBe(waiting.revision + 1);
  expect(transition.room.matchStart).toBeTruthy();
  expect(transition.room.matchStart?.matchId).toBe(manifest.matchId);
  expect(transition.room.matchStart?.roomRevision).toBe(waiting.revision);
  expect(transition.room.matchStart?.startRevision).toBe(1);
  expect(transition.session.phase).toBe("preloading");
  expect(transition.session.startAtServerMs).toBeNull();
  expect(transition.session.participants.every(item => item.state === "idle")).toBe(true);

  const restored = restoreRoomMatchStartSession(transition.room.matchStart!);
  expect(restored.matchId).toBe(transition.session.matchId);
  expect(restored.roomRevision).toBe(transition.session.roomRevision);
  expect(restored.startRevision).toBe(transition.session.startRevision);
  expect(restored.manifest).toBe(transition.room.matchStart!.manifest);
});

test("P5.2 guest cannot create the start session and double Start cannot replace it", () => {
  const waiting = readyRoom("p52-host-only");
  const manifest = freezeLobbyMatch(
    waiting,
    waiting.hostParticipantId,
    freezeInput(),
  );

  expect(() => beginLobbyPreload(waiting, "p51-guest", manifest, 1))
    .toThrow("Only the room host can create a start session");

  const first = beginLobbyPreload(
    waiting,
    waiting.hostParticipantId,
    manifest,
    1,
  );
  expect(() => beginLobbyPreload(
    first.room,
    first.room.hostParticipantId,
    manifest,
    2,
  )).toThrow();
});

test("P5.2 stale MatchManifest cannot hand off after room config changes", () => {
  const waiting = readyRoom("p52-stale");
  const manifest = freezeLobbyMatch(
    waiting,
    waiting.hostParticipantId,
    freezeInput(),
  );
  const changed = changeStage(waiting, waiting.hostParticipantId, "purple-hall");

  expect(() => beginLobbyPreload(
    changed,
    changed.hostParticipantId,
    manifest,
    1,
  )).toThrow("MatchManifest does not match the authoritative waiting room");
});

test("DM-29 canonical START samples one seed per fresh match, preserves shared commands and keeps explicit fixtures", () => {
  const waiting = readyRoom("dm29-fresh-first");
  const nextWaiting = readyRoom("dm29-fresh-second");
  const draft = freezeLobbyMatch(waiting, waiting.hostParticipantId, freezeInput());
  const nextDraft = freezeLobbyMatch(nextWaiting, nextWaiting.hostParticipantId, {
    ...freezeInput(), matchId: "dm29-second-match",
  });
  const chosen = [0xcd5e075d, 0x37101ef2];
  let draws = 0;
  const draw = () => chosen[draws++];
  const first = beginCanonicalLobbyPreload(waiting, waiting.hostParticipantId, draft, 1, draw);
  const second = beginCanonicalLobbyPreload(nextWaiting, nextWaiting.hostParticipantId, nextDraft, 1, draw);
  expect(draws).toBe(2);
  const primary = first.matchStart!;
  const following = second.matchStart!;
  expect(primary.manifest.gameplay.seed).toBe(chosen[0]);
  expect(following.manifest.gameplay.seed).toBe(chosen[1]);
  expect(primary.manifest).toEqual({ ...draft, gameplay: { ...draft.gameplay, seed: chosen[0] } });
  expect(following.manifest).toEqual({ ...nextDraft, gameplay: { ...nextDraft.gameplay, seed: chosen[1] } });
  expect(Object.isFrozen(primary)).toBe(true);
  expect(Object.isFrozen(primary.manifest)).toBe(true);
  expect(Object.isFrozen(primary.manifest.gameplay)).toBe(true);
  expect(first.revision).toBe(waiting.revision + 1);
  expect(second.revision).toBe(nextWaiting.revision + 1);
  expect(restoreRoomMatchStartSession(primary).startAtServerMs).toBeNull();
  expect(draft.gameplay.seed).toBe(123);
  const fixture = beginLobbyPreload(waiting, waiting.hostParticipantId, draft, 1);
  expect(fixture.binding.manifest.gameplay.seed).toBe(123);
  expect(draws).toBe(2);

  const host = restoreRoomMatchStartSession(primary).manifest;
  const guest = restoreRoomMatchStartSession(JSON.parse(JSON.stringify(primary))).manifest;
  const reconnect = restoreRoomMatchStartSession(JSON.parse(JSON.stringify(primary)), first.participants).manifest;
  expect(reconnect.gameplay.seed).toBe(chosen[0]);
  const turnShape = (turn: ReturnType<typeof describeSharedTurn>) => ({
    target: turn.targetSpaceMs,
    level: turn.level,
    finish: turn.isFinish,
    length: turn.command.length,
    reverseCount: turn.command.filter(token => token.reverse).length,
  });
  let differences = 0;
  for (let absoluteTurn = 0; absoluteTurn < 64; absoluteTurn += 1) {
    const a = describeSharedTurn(host, absoluteTurn);
    const b = describeSharedTurn(following.manifest, absoluteTurn);
    expect(describeSharedTurn(guest, absoluteTurn).commandHash).toBe(a.commandHash);
    expect(describeSharedTurn(reconnect, absoluteTurn).commandHash).toBe(a.commandHash);
    expect(turnShape(b)).toEqual(turnShape(a));
    if (a.commandHash !== b.commandHash) differences++;
  }
  expect(differences).toBeGreaterThan(0);
  expect(draws).toBe(2);
});

test("DM-29 rejects unauthorized or stale preloads without selecting a seed", () => {
  const waiting = readyRoom("dm29-rejection");
  const draft = freezeLobbyMatch(waiting, waiting.hostParticipantId, freezeInput());
  let draws = 0;
  const draw = () => { draws++; return 42; };
  expect(() => beginCanonicalLobbyPreload(waiting, "p51-guest", draft, 1, draw))
    .toThrow("Only the room host can create a start session");
  expect(() => beginCanonicalLobbyPreload(waiting, waiting.hostParticipantId, draft, 0, draw))
    .toThrow("startRevision must be a positive integer");
  const stale = setGuestReady(waiting, "p51-guest", false);
  expect(() => beginCanonicalLobbyPreload(stale, stale.hostParticipantId, draft, 1, draw))
    .toThrow("MatchManifest does not match the authoritative waiting room");
  expect(() => beginCanonicalLobbyPreload(stale, stale.hostParticipantId, { ...draft, roomRevision: stale.revision }, 1, draw))
    .toThrow("Room cannot start preloading");
  const existing = beginLobbyPreload(waiting, waiting.hostParticipantId, draft, 1).room;
  expect(() => beginCanonicalLobbyPreload(existing, existing.hostParticipantId, { ...draft, roomRevision: existing.revision }, 2, draw))
    .toThrow("Room cannot start preloading");
  expect(draws).toBe(0);
});
