import {
  allClientsLoaded,
  applyLoadedAck,
  beginServerClockSampling,
  createLoadedAckForSession,
  createMatchStartSession,
  issueSharedStartEpoch,
  markParticipantLoadFailed,
  markParticipantLoading,
  MATCH_START_PROTOCOL_VERSION,
  restoreIssuedSharedStartEpoch,
  type LoadedAckRejectionReason,
  type MatchLoadedAck,
  type MatchStartSession,
} from "./match-start-protocol";
import { createMatchManifest } from "./match-manifest";
import { isReviewedAudioIdentity } from "./types";
import { generateLobbyMatchSeed, matchManifestMatchesRoom } from "./lobby-match-freeze";
import {
  beginRoomCountdown,
  beginRoomPlaying,
  beginRoomPreloading,
  setParticipantLoadState,
} from "./room-state";
import type {
  MatchManifest,
  RoomMatchStartBinding,
  RoomParticipant,
  RoomState,
  ReviewedAudioIdentity,
} from "./types";

export function createRoomMatchStartBinding(
  session: MatchStartSession,
): RoomMatchStartBinding {
  if (session.phase !== "preloading" && session.phase !== "countdown") {
    throw new Error("Lobby can persist only preloading or countdown start sessions.");
  }
  if (session.phase === "preloading" && session.startAtServerMs !== null) {
    throw new Error("Preloading cannot already own a shared start epoch.");
  }
  if (session.phase === "countdown" && session.startAtServerMs === null) {
    throw new Error("Countdown requires an immutable shared start epoch.");
  }
  const base = {
    protocolVersion: MATCH_START_PROTOCOL_VERSION,
    matchId: session.matchId,
    roomRevision: session.roomRevision,
    startRevision: session.startRevision,
    phase: session.phase,
    safeLeadTimeMs: session.safeLeadTimeMs,
    manifest: session.manifest,
  };
  return Object.freeze(session.phase === "countdown"
    ? { ...base, startAtServerMs: session.startAtServerMs }
    : base);
}

export function restoreRoomMatchStartSession(
  binding: RoomMatchStartBinding,
  participants?: readonly RoomParticipant[],
): MatchStartSession {
  if (binding.protocolVersion !== MATCH_START_PROTOCOL_VERSION
    || (binding.phase !== "preloading" && binding.phase !== "countdown")) {
    throw new Error("Unsupported lobby match-start binding.");
  }
  let session = createMatchStartSession({
    manifest: binding.manifest,
    startRevision: binding.startRevision,
    safeLeadTimeMs: binding.safeLeadTimeMs,
  });
  if (session.matchId !== binding.matchId
    || session.roomId !== binding.manifest.roomId
    || session.roomRevision !== binding.roomRevision) {
    throw new Error("Persisted match-start identity is inconsistent.");
  }

  if (participants) {
    if (participants.length !== session.participants.length) {
      throw new Error("Canonical preload participants do not match the frozen MatchManifest.");
    }

    for (const expected of session.participants) {
      const participant = participants.find(item => item.participantId === expected.participantId);
      if (!participant || participant.kind !== expected.kind || participant.role !== expected.role) {
        throw new Error(`Canonical preload participant ${expected.participantId} does not match the frozen MatchManifest.`);
      }

      if (participant.loadState === "loading") {
        session = markParticipantLoading(session, participant.participantId);
      } else if (participant.loadState === "loaded") {
        const result = applyLoadedAck(
          session,
          createLoadedAckForSession(session, participant.participantId),
        );
        if (!result.accepted) throw new Error(`Persisted Loaded state is invalid: ${result.reason}.`);
        session = result.session;
      } else if (participant.loadState === "failed") {
        session = markParticipantLoadFailed(
          session,
          participant.participantId,
          "Restored canonical preload failure.",
        );
      }
    }
  } else if (binding.phase === "countdown") {
    // Countdown is only legal after the all-loaded gate, so the binding itself
    // is sufficient to recover protocol state when participant rows are omitted.
    for (const participant of session.participants) {
      const result = applyLoadedAck(
        session,
        createLoadedAckForSession(session, participant.participantId),
      );
      if (!result.accepted) throw new Error(`Persisted Loaded state is invalid: ${result.reason}.`);
      session = result.session;
    }
  }

  if (binding.phase === "preloading") {
    if ((binding.startAtServerMs ?? null) !== null) {
      throw new Error("Preloading binding cannot contain a shared start epoch.");
    }
    return session;
  }

  if (!Number.isFinite(binding.startAtServerMs)) {
    throw new Error("Countdown binding is missing its immutable shared start epoch.");
  }
  session = beginServerClockSampling(session);
  return restoreIssuedSharedStartEpoch(session, binding.startAtServerMs as number);
}

export type LobbyPreloadIdentity = {
  matchId: string;
  roomRevision: number;
  startRevision: number;
};

function requireActivePreload(
  room: RoomState,
  identity: LobbyPreloadIdentity,
) {
  if (room.status !== "preloading" || !room.matchStart) {
    throw new Error("Room has no active preloading session.");
  }
  const binding = room.matchStart;
  if (binding.matchId !== identity.matchId
    || binding.roomRevision !== identity.roomRevision
    || binding.startRevision !== identity.startRevision) {
    throw new Error("Preload identity does not match the active match-start session.");
  }
  return restoreRoomMatchStartSession(binding, room.participants);
}

/** Pure transition. The room route commits it against the same revision as epoch issue. */
export function cancelLobbyPreloadBeforeEpoch(
  room: RoomState,
  actorParticipantId: string,
  identity: LobbyPreloadIdentity,
  action: "cancel-preload" | "leave-preload",
): RoomState {
  const session = requireActivePreload(room, identity);
  if (session.phase !== "preloading" || session.startAtServerMs !== null) {
    throw new Error("Preload cannot be cancelled after shared epoch issue.");
  }

  const actor = room.participants.find(participant => participant.participantId === actorParticipantId);
  const isCurrentHost = actor?.kind === "human" && actor.role === "host"
    && room.hostParticipantId === actorParticipantId;
  const isHumanGuest = actor?.kind === "human" && actor.role === "guest"
    && room.hostParticipantId !== actorParticipantId;
  if ((action === "cancel-preload" && !isCurrentHost)
    || (action === "leave-preload" && !isHumanGuest)) {
    throw new Error("Actor cannot perform this preload action.");
  }

  const departing = action === "leave-preload" ? actorParticipantId : null;
  const participants: RoomParticipant[] = room.participants
    .filter(participant => participant.participantId !== departing)
    .map(participant => {
      if (participant.kind === "bot") return participant;
      return participant.role === "guest"
        ? { ...participant, readyState: "not-ready", loadState: "idle" }
        : { ...participant, loadState: "idle" };
    });
  const slots = departing === null ? room.slots : room.slots.map(slot =>
    slot.state === "occupied" && slot.participantId === departing
      ? { slotIndex: slot.slotIndex, state: "open" as const }
      : slot);
  return {
    ...room, status: "waiting", matchStart: null, participants, slots, revision: room.revision + 1,
  };
}

export function markLobbyParticipantLoading(
  room: RoomState,
  actorParticipantId: string,
  identity: LobbyPreloadIdentity,
) {
  const session = requireActivePreload(room, identity);
  const participant = session.participants.find(item => item.participantId === actorParticipantId);
  if (!participant) throw new Error(`Unknown participant ${actorParticipantId}.`);
  if (participant.kind !== "human") throw new Error("Bot preload state is server-owned.");
  if (participant.state === "loaded" || participant.state === "loading") return { room, session };

  const nextSession = markParticipantLoading(session, actorParticipantId);
  const nextRoom = setParticipantLoadState(room, actorParticipantId, "loading");
  return { room: nextRoom, session: nextSession };
}

export function markLobbyParticipantLoadFailed(
  room: RoomState,
  actorParticipantId: string,
  identity: LobbyPreloadIdentity,
) {
  const session = requireActivePreload(room, identity);
  const participant = session.participants.find(item => item.participantId === actorParticipantId);
  if (!participant) throw new Error(`Unknown participant ${actorParticipantId}.`);
  if (participant.kind !== "human") throw new Error("Bot preload state is server-owned.");
  if (participant.state === "loaded") return { room, session };

  const nextSession = markParticipantLoadFailed(session, actorParticipantId, "Client preload failed.");
  const nextRoom = setParticipantLoadState(room, actorParticipantId, "failed");
  return { room: nextRoom, session: nextSession };
}

export type LobbyLoadedAckResult =
  | {
      accepted: true;
      duplicate: boolean;
      allLoaded: boolean;
      room: RoomState;
      session: MatchStartSession;
    }
  | {
      accepted: false;
      reason: LoadedAckRejectionReason | "sender-mismatch";
      room: RoomState;
      session: MatchStartSession;
    };

export function applyLobbyLoadedAck(
  room: RoomState,
  actorParticipantId: string,
  ack: MatchLoadedAck,
): LobbyLoadedAckResult {
  if (room.status !== "preloading" || !room.matchStart) {
    throw new Error("Room has no active preloading session.");
  }

  const session = restoreRoomMatchStartSession(room.matchStart, room.participants);
  if (actorParticipantId !== ack.participantId) {
    return { accepted: false, reason: "sender-mismatch", room, session };
  }

  const result = applyLoadedAck(session, ack);
  if (!result.accepted) {
    return { accepted: false, reason: result.reason, room, session: result.session };
  }

  const nextRoom = setParticipantLoadState(room, ack.participantId, "loaded");
  const nextSession = restoreRoomMatchStartSession(
    nextRoom.matchStart as RoomMatchStartBinding,
    nextRoom.participants,
  );
  return {
    accepted: true,
    duplicate: nextRoom === room,
    allLoaded: allClientsLoaded(nextSession),
    room: nextRoom,
    session: nextSession,
  };
}

export function beginLobbyCountdown(
  room: RoomState,
  actorParticipantId: string,
  identity: LobbyPreloadIdentity,
  serverNowMs: number,
) {
  const session = requireActivePreload(room, identity);
  const actor = session.participants.find(participant => participant.participantId === actorParticipantId);
  if (!actor || actor.kind !== "human") {
    throw new Error("Only a frozen human participant may request the shared start epoch.");
  }
  if (!allClientsLoaded(session)) {
    throw new Error("Shared countdown requires ALL CLIENTS LOADED.");
  }

  const countdownSession = issueSharedStartEpoch(
    beginServerClockSampling(session),
    serverNowMs,
  );
  const base = createRoomMatchStartBinding(countdownSession);
  const reviewedAudio = room.matchStart?.reviewedAudio;
  const binding = reviewedAudio === undefined ? base : Object.freeze({ ...base, reviewedAudio });
  const nextRoom = beginRoomCountdown(room, binding);
  return { room: nextRoom, session: countdownSession, binding };
}

export function beginLobbyPlaying(
  room: RoomState,
  actorParticipantId: string,
  identity: LobbyPreloadIdentity,
  serverNowMs: number,
) {
  if (room.status !== "countdown" && room.status !== "playing") {
    throw new Error("Room has no issued shared countdown.");
  }
  const binding = room.matchStart;
  if (!binding
    || binding.phase !== "countdown"
    || binding.matchId !== identity.matchId
    || binding.roomRevision !== identity.roomRevision
    || binding.startRevision !== identity.startRevision) {
    throw new Error("Countdown identity does not match the active match-start session.");
  }

  const session = restoreRoomMatchStartSession(binding, room.participants);
  const actor = session.participants.find(participant => participant.participantId === actorParticipantId);
  if (!actor || actor.kind !== "human") {
    throw new Error("Only a frozen human participant may enter gameplay.");
  }
  if (!allClientsLoaded(session)) {
    throw new Error("Gameplay requires every frozen participant to remain Loaded.");
  }
  if (session.startAtServerMs === null || serverNowMs < session.startAtServerMs) {
    throw new Error("Shared gameplay epoch has not been reached yet.");
  }
  if (room.status === "playing") return { room, session };

  const nextRoom = beginRoomPlaying(room);
  return { room: nextRoom, session };
}

export function beginLobbyPreload(
  room: RoomState,
  actorParticipantId: string,
  manifest: MatchManifest,
  startRevision: number,
) {
  if (actorParticipantId !== room.hostParticipantId) {
    throw new Error("Only the room host can create a start session.");
  }
  if (!matchManifestMatchesRoom(manifest, room)) {
    throw new Error("MatchManifest does not match the authoritative waiting room.");
  }

  const session = createMatchStartSession({ manifest, startRevision });
  const binding = createRoomMatchStartBinding(session);
  const nextRoom = beginRoomPreloading(room, actorParticipantId, binding);

  return { room: nextRoom, session, binding };
}

/** Only the canonical START mutation calls this, before its existing CAS. */
export function beginCanonicalLobbyPreload(
  room: RoomState,
  actorParticipantId: string,
  draft: MatchManifest,
  startRevision: number,
  drawSeed: () => number = generateLobbyMatchSeed,
): RoomState {
  // Preserve all existing host, readiness, revision and manifest validation.
  const transition = beginLobbyPreload(room, actorParticipantId, draft, startRevision);
  const gameplay = Object.freeze({ ...transition.binding.manifest.gameplay, seed: drawSeed() });
  const manifest = Object.freeze({ ...transition.binding.manifest, gameplay });
  const matchStart = Object.freeze({ ...transition.binding, manifest });
  // No seed is published until the existing room CAS commits this snapshot.
  return { ...transition.room, matchStart };
}


/**
 * Enrolled START only. The server supplies the proposed UUID, next generation
 * and independently reviewed media. SQL rechecks allocation under room lock.
 * Rebuild the roster from the canonical room, not a client-provided avatar list.
 */
export function beginReviewedLobbyPreload(
  room: RoomState,
  actorParticipantId: string,
  draft: MatchManifest,
  allocation: { matchId: string; startRevision: number; reviewedAudio: ReviewedAudioIdentity },
  drawSeed: () => number = generateLobbyMatchSeed,
): RoomState {
  if (actorParticipantId !== room.hostParticipantId || !matchManifestMatchesRoom(draft, room)
    || draft.manifestVersion !== 1 || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(allocation.matchId)
    || !Number.isSafeInteger(allocation.startRevision) || allocation.startRevision < 1
    || !isReviewedAudioIdentity(allocation.reviewedAudio)) {
    throw new Error("Invalid reviewed START allocation.");
  }
  const manifest = createMatchManifest(room, {
    matchId: allocation.matchId,
    audioVersion: draft.content.audioVersion,
    audioHash: draft.content.audioHash,
    chartVersion: draft.content.chartVersion,
    chartHash: draft.content.chartHash,
    characterRuntimeVersion: draft.content.characterRuntimeVersion,
    animationReleaseVersion: draft.content.animationReleaseVersion,
    animationReleaseHash: draft.content.animationReleaseHash,
    gameplayConfigVersion: draft.gameplay.configVersion,
    gameplayConfigHash: draft.gameplay.configHash,
    seed: 0, // replaced by the existing canonical server draw, never the client seed
    bpmExact: draft.gameplay.bpmExact,
    spaceStartMs: draft.gameplay.spaceStartMs,
    sequenceCounts: draft.gameplay.sequenceCounts,
    commandLengths: draft.gameplay.commandLengths,
    finishRestTurns: draft.gameplay.finishRestTurns,
  });
  const next = beginCanonicalLobbyPreload(room, actorParticipantId, manifest, allocation.startRevision, drawSeed);
  if (!next.matchStart) throw new Error("Reviewed START failed to bind.");
  return { ...next, matchStart: Object.freeze({ ...next.matchStart, reviewedAudio: { ...allocation.reviewedAudio } }) };
}
