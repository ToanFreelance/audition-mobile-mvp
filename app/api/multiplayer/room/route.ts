import { NextRequest, NextResponse } from "next/server";
import { WAITING_REVIEWED_AUDIO_TEST_PREVIEW, parseWaitingReviewedAudioRead, waitingReviewedAudioRpcArgs, parseWaitingReviewedAudioResponse } from "../../../../multiplayer/waiting-reviewed-audio-contract";
import {assertUnmarkedScoringStartDraft} from "../../../../multiplayer/scoring-pin";
import {SCORING_V2_SERVER_IMPLEMENTATION_RELEASED,stampReviewedScoringAtStart,scoringLoadedFence,readExactReviewedScoringMetadata} from "./scoring-server-policy";
import { activeBindingDraftEnabled, parseActiveBindingQuery, parseOwnActiveBindingServerProjection } from "../../../../multiplayer/active-binding-draft";
import { verifiedWaitingSession } from "../../../../lib/verified-waiting-session";
import {P2_ELIGIBILITY_HEARTBEAT_RELEASED,parseEligibilityHeartbeat,eligibilityHeartbeatRPC,parseHeartbeatDisposition} from "../../../../multiplayer/eligibility-heartbeat";
import { isSameOrigin, propagateSession, supabaseRequest, resolveCurrentAccountSession } from "../../../../lib/account-auth";
import { claimedRoomActor, resolveRoomActor, type RoomActor } from "../../../../lib/room-actor-session";
import { getServerStorageConfig, serverStorageRequest, storageHeaders } from "../../../../lib/server-storage";
import {parseRoomEntryMode} from "../../../../multiplayer/room-entry-mode";
import { enrichFrozenAccountLevels, hasSubmittedAccountLevel } from "../../../../multiplayer/progression-frozen";
import {parseOwnProgression} from "../../../../multiplayer/progression-contract";
import { admitCanonicalWaiting, deterministicAdmissionRoom, admissionEnabled, verifiedAdmissionSession, type AdmissionCommand } from "../../../../lib/waiting-admission-server";
import type { CharacterCreationProfileV1 } from "../../../../components/character/character-profile";
import {
  addParticipant,
  createRoomState,
  createOfficialBossRoomState,
  changeMode,
  changeSong,
  changeStage,
  closeSlot,
  openSlot,
  removeParticipant,
  setGuestReady,
} from "../../../../multiplayer/room-state";
import {
  applyLobbyLoadedAck,
  beginLobbyCountdown,
  beginLobbyPlaying,
  beginCanonicalLobbyPreload,
  beginReviewedLobbyPreload,
  cancelLobbyPreloadBeforeEpoch,
  markLobbyParticipantLoadFailed,
  markLobbyParticipantLoading,
} from "../../../../multiplayer/lobby-start-handoff";
import {BOSS_ROOM_MODE,BOSS_ROOM_PROTOCOL,bossRoomRosterValid,type BossRoomMode,type BossRoomProtocol} from "../../../../multiplayer/boss-room-contract";
import type { MatchLoadedAck } from "../../../../multiplayer/match-start-protocol";
import { isCanonicalRoomSnapshot } from "../../../../multiplayer/room-sync";
import type { HumanGuestParticipant, MatchManifest, RoomSlotIndex, RoomState } from "../../../../multiplayer/types";
import { getCharacterCatalogEntry, isCharacterAssetId } from "../../../../components/character/character-catalog";
import { DEFAULT_STAGE_ID } from "../../../../components/stage/stage-catalog";
import { getRoomStagePresentation } from "../../../../components/multiplayer/stage-picker-thumbnails";
import { parseM3LobbyAppearance } from "../../../../components/character/m3-lobby-appearance";
import { assertM3Stage3dServerStartGate } from "../../../../components/character/m3-stage3d-qa-gate";
import { WAITING_ROOM_MAX_PLAYERS, isReviewedAudioIdentity, type HumanHostParticipant, type ReviewedAudioIdentity } from "../../../../multiplayer/types";
import {
  isResultsReturnAction, parsePublicRoomSnapshot, parseResultsReturnRequest, parseResultsReturnResponse, parseUnmarkedStartManifestDraft,
  type ResultsReturnRequest,
} from "../../../../multiplayer/results-return-contract";

import {MOUNTED_ACTIVE_CONTROL_RELEASED,parseActiveControlOriginal,dispatchKind,type ActiveWire} from "../../../../multiplayer/mounted-active-control-contract";

export const dynamic = "force-dynamic";
// Default off; gated independently of client and never production.
const bossOnlineServerEnabled=()=>process.env.VERCEL_ENV==="preview"&&
  process.env.VERCEL_GIT_COMMIT_REF==="pc1-preview/dm37-qa-b920bc8"&&
  process.env.VERCEL_GIT_REPO_ID==="1346275720"&&process.env.DANCEUP_BOSS_ONLINE_ENABLED==="1";

type StoredRoomRow = {
  room_id: string;
  revision: number;
  snapshot: RoomState;
};

type CompareAndSwapRow = StoredRoomRow & {
  applied: boolean;
};

type LegacyRoomMutationBody =
  | { action: "close"; roomId: string; expectedRevision: number; actorParticipantId: string }
  | { action: "host-leave"; roomId: string; expectedRevision: number; actorParticipantId: string }
  | { action: "recover-host"; roomId: string; expectedRevision: number; actorParticipantId: string }
  | { action: "transfer-host"; roomId: string; expectedRevision: number; actorParticipantId: string; targetParticipantId: string }
  | { action: "heartbeat"; roomId: string; actorParticipantId: string }
  | {
      action: "create";
      roomName: string;
      participantId: string;
      displayName: string;
      characterAssetId: string;
      m3Appearance?: unknown;
      modeId?: string;
    }
  | { action: "bootstrap"; roomId: string }
  | {
      action: "join";
      roomId: string;
      expectedRevision: number;
      participantId: string;
      displayName: string;
      slotIndex: RoomSlotIndex;
      characterId: string;
      characterAssetId?: string;
      m3Appearance?: unknown;
    }
  | { action: "ready"; roomId: string; expectedRevision: number; participantId: string; ready: boolean }
  | { action: "leave"; roomId: string; expectedRevision: number; participantId: string }
  | { action: "song"; roomId: string; expectedRevision: number; actorParticipantId: string; songId: string }
  | { action: "stage"; roomId: string; expectedRevision: number; actorParticipantId: string; stageId: string }
  | { action: "mode"; roomId: string; expectedRevision: number; actorParticipantId: string; modeId: string }
  | { action: "open-slot"; roomId: string; expectedRevision: number; actorParticipantId: string; slotIndex: RoomSlotIndex }
  | { action: "close-slot"; roomId: string; expectedRevision: number; actorParticipantId: string; slotIndex: RoomSlotIndex }
  | { action: "kick"; roomId: string; expectedRevision: number; actorParticipantId: string; participantId: string }
  | {
      action: "start-preload";
      roomId: string;
      expectedRevision: number;
      actorParticipantId: string;
      startRevision: number;
      manifest: MatchManifest;
    }
  | {
      action: "cancel-preload" | "leave-preload";
      roomId: string;
      expectedRevision: number;
      actorParticipantId: string;
      matchId: string;
      roomRevision: number;
      startRevision: number;
    }
  | {
      action: "preload-loading";
      roomId: string;
      expectedRevision: number;
      actorParticipantId: string;
      matchId: string;
      roomRevision: number;
      startRevision: number;
    }
  | {
      action: "preload-failed";
      roomId: string;
      expectedRevision: number;
      actorParticipantId: string;
      matchId: string;
      roomRevision: number;
      startRevision: number;
    }
  | {
      action: "loaded";
      roomId: string;
      expectedRevision: number;
      actorParticipantId: string;
      ack: MatchLoadedAck;
    }
  | {
      action: "issue-countdown";
      roomId: string;
      expectedRevision: number;
      actorParticipantId: string;
      matchId: string;
      roomRevision: number;
      startRevision: number;
    }
  | {
      action: "enter-playing";
      roomId: string;
      expectedRevision: number;
      actorParticipantId: string;
      matchId: string;
      roomRevision: number;
      startRevision: number;
    };

type RoomMutationBody = LegacyRoomMutationBody | ResultsReturnRequest;

function isResultsReturnRequest(body: RoomMutationBody): body is ResultsReturnRequest {
  return isResultsReturnAction(body.action);
}

function jsonError(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error: message, ...extra }, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}

function jsonConflict(snapshot: RoomState) {
  return NextResponse.json({
    ok: true,
    conflict: true,
    snapshot,
  }, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}

function roomIdIsSafe(roomId: string) {
  return /^[a-zA-Z0-9_-]{1,64}$/.test(roomId);
}

// Only explicit read RPCs may use the existing public key. No write
// function may use it, even while the shared database grants await cutover.
function getSupabaseServerConfig(readOnly = false) {
  const server = getServerStorageConfig();
  if (server || !readOnly) return server;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  return url && key ? { url: url.replace(/\/$/, ""), key } : null;
}
const READ_RPC = new Set(["get_lobby_room", "list_mvp_lobby_rooms"]);
const WRITE_RPC = new Set(["bootstrap_lobby_room", "compare_and_swap_lobby_room",
  "handoff_mvp_room_host", "transfer_mvp_room_host"]);

class RoomStorageUnavailable extends Error {}

// Q-G36 is dormant unless an explicitly authorized exact protected QA
// deployment enables this server-only gate after the independent TEST migration.
// No request hostname/URL/body flag enables enrollment. Legacy SQL write
// boundaries must also refuse enrolled rows even if an older deployment is used.
function qg36Enabled(): boolean {
  return process.env.DANCEUP_QG36_RETURN_V1 === "1"
    && process.env.VERCEL_ENV === "preview"
    && process.env.VERCEL_GIT_REPO_OWNER === "ToanFreelance"
    && process.env.VERCEL_GIT_REPO_SLUG === "audition-mobile-mvp"
    && process.env.VERCEL_GIT_COMMIT_REF === "pc1-preview/dm37-qa-b920bc8";
}

const QG36_ERROR_CODES = [
  "invalid-request", "not-found", "not-enrolled", "stale-match", "membership-required",
  "match-locked", "request-conflict", "revision-conflict", "too-early", "report-required",
  "missing-reviewed-media", "invalid-transition", "forbidden", "already-exists", "storage-unavailable",
] as const;
type Qg36ErrorCode = typeof QG36_ERROR_CODES[number];
class Qg36DomainError extends Error {
  readonly code: Qg36ErrorCode;
  constructor(code: Qg36ErrorCode) { super("Room return unavailable."); this.code = code; }
}
function safeQg36Code(value: unknown): Qg36ErrorCode {
  return typeof value === "string" && QG36_ERROR_CODES.includes(value as Qg36ErrorCode)
    ? value as Qg36ErrorCode : "storage-unavailable";
}
function qg36Failure(code: Qg36ErrorCode, extra?: Record<string, unknown>) {
  const status = code === "storage-unavailable" ? 503
    : code === "not-found" ? 404
    : ["membership-required", "forbidden"].includes(code) ? 403
    : code === "invalid-request" ? 400 : 409;
  return jsonError("Room return unavailable.", status, { code, ...extra });
}
type Qg36Rpc = "qg36_room_entry_mode_v1" | "qg36_room_state_v1" | "qg36_room_apply_v1" | "qg36_results_state_v1" | "qg36_active_binding_session_v1" | "qg36_scoring_v2_policy_v1";
const QG36_RPC = new Set<Qg36Rpc>(["qg36_room_entry_mode_v1", "qg36_room_state_v1", "qg36_room_apply_v1", "qg36_results_state_v1", "qg36_active_binding_session_v1", "qg36_scoring_v2_policy_v1"]);
type Qg36Envelope = Record<string, unknown> & { ok: boolean };

async function callQg36Rpc(functionName: Qg36Rpc, body: Record<string, unknown>): Promise<Qg36Envelope> {
  // Even the private reads require server storage credentials. No fallback
  // to the public key and no raw provider error returned or logged.
  if (!QG36_RPC.has(functionName) || !qg36Enabled()) throw new Qg36DomainError("storage-unavailable");
  const config = getSupabaseServerConfig();
  if (!config) throw new Qg36DomainError("storage-unavailable");
  try {
    const response = await fetch(`${config.url}/rest/v1/rpc/${functionName}`, {
      method: "POST", cache: "no-store", headers: storageHeaders(config.key), body: JSON.stringify(body),
    });
    if (!response.ok) throw new Qg36DomainError("storage-unavailable");
    const value: unknown = await response.json();
    // These routines return scalar JSONB envelopes, not arbitrary row arrays.
    if (!value || typeof value !== "object" || Array.isArray(value)
      || typeof (value as Qg36Envelope).ok !== "boolean") throw new Qg36DomainError("storage-unavailable");
    return value as Qg36Envelope;
  } catch {
    // A write may already have committed; caller must read canonical scope,
    // never blindly repeat or silently fall back to the legacy writer.
    throw new Qg36DomainError("storage-unavailable");
  }
}

type Qg36RoomGate = { enrolled: boolean; nextStartRevision?: number; reviewedAudio?: ReviewedAudioIdentity };
async function readQg36Gate(roomId: string, actorParticipantId: string): Promise<Qg36RoomGate> {
  const result = await callQg36Rpc("qg36_room_state_v1", { p_room_id: roomId, p_actor_id: actorParticipantId });
  if (!result.ok) throw new Qg36DomainError(safeQg36Code(result.code));
  if (typeof result.enrolled !== "boolean" || !Object.keys(result).every(k =>
    ["ok", "enrolled", "nextStartRevision", "reviewedAudio"].includes(k))
    || (result.nextStartRevision != null && (!Number.isSafeInteger(result.nextStartRevision)
      || (result.nextStartRevision as number) < 1))
    || (result.reviewedAudio != null && !isReviewedAudioIdentity(result.reviewedAudio))) {
    throw new Qg36DomainError("storage-unavailable");
  }
  return {
    enrolled: result.enrolled,
    ...(typeof result.nextStartRevision === "number" ? { nextStartRevision: result.nextStartRevision } : {}),
    ...(isReviewedAudioIdentity(result.reviewedAudio) ? { reviewedAudio: result.reviewedAudio } : {}),
  };
}

async function readDm44ScoringPolicy(roomId:string,actorParticipantId:string,expectedRevision:number):Promise<unknown>{
  const result=await callQg36Rpc("qg36_scoring_v2_policy_v1",{p_room:roomId,p_actor:actorParticipantId,p_expected_revision:expectedRevision});
  if(!result.ok||Object.keys(result).length!==2||!Object.prototype.hasOwnProperty.call(result,"policy"))throw new Qg36DomainError("storage-unavailable");
  return result.policy;
}

// PostgREST JSONB may reorder object keys. Canonical equality checks all
// public fields without relying on property-order or undefined optional keys.
function exactPublicSnapshot(expected: RoomState, actual: RoomState): boolean {
  const stable = (value: RoomState) => JSON.stringify(value, (_key, nested: unknown) =>
    nested && typeof nested === "object" && !Array.isArray(nested)
      ? Object.fromEntries(Object.entries(nested).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : nested);
  return stable(expected) === stable(actual);
}

async function applyQg36Room(roomId: string, actorParticipantId: string, action: string, expectedRevision: number, snapshot: RoomState, progressionFreeze = false, scoringAck?:Record<string,unknown>) {
  return callQg36Rpc("qg36_room_apply_v1", {
    p_room_id: roomId, p_actor_id: actorParticipantId, p_action: action,
    p_expected_revision: expectedRevision, p_payload: { snapshot, ...(progressionFreeze ? { progressionFreeze: true } : {}), ...(scoringAck===undefined?{}:{scoringAck}) },
  });
}

const DM22_FREEZE_IMPLEMENTATION_RELEASED = true; // Explicit hard stop until coordinated TEST activation.
async function readDm22AccountLevel(userId: string): Promise<unknown> {
  try {
    const response = await serverStorageRequest("/rest/v1/rpc/dm22_account_level_v1", {
      method: "POST", body: JSON.stringify({ p_user_id: userId }),
    });
    if (!response.ok) throw new Qg36DomainError("storage-unavailable");
    return await response.json();
  } catch { throw new Qg36DomainError("storage-unavailable"); }
}

async function performResultsReturn(body: ResultsReturnRequest, actor: RoomActor) {
  if (!qg36Enabled()) return qg36Failure("storage-unavailable");
  // Outer POST has already verified same origin, signed actor and claimed
  // identity. This check also confines the private helper itself.
  if (actor.participantId !== body.actorParticipantId) return qg36Failure("forbidden");
  const common = { p_room_id: body.roomId, p_actor_id: actor.participantId };
  const result = body.action === "results-state"
    ? await callQg36Rpc("qg36_results_state_v1", {
        ...common, p_match_id: body.matchId, p_start_revision: body.startRevision, p_epoch_ms: body.epochMs,
      })
    : await callQg36Rpc("qg36_room_apply_v1", {
        ...common, p_action: body.action, p_expected_revision: body.expectedRevision,
        p_payload: { matchId: body.matchId, startRevision: body.startRevision, epochMs: body.epochMs,
          incarnation: body.incarnation, requestId: body.requestId },
      });
  // Never return the RPC envelope verbatim. The strict projection permits
  // own data only and binds it to the canonical snapshot and exact match.
  const projection = parseResultsReturnResponse({ ok: true, snapshot: result.snapshot, state: result.state }, body);
  const exactOwn = projection && (body.action === "results-state" || projection.state.incarnation === body.incarnation);
  if (!result.ok) {
    const code = safeQg36Code(result.code);
    return qg36Failure(code, code === "revision-conflict" && projection && exactOwn
      ? { snapshot: projection.snapshot, state: projection.state } : undefined);
  }
  if (!projection || !exactOwn) return qg36Failure("storage-unavailable");
  return NextResponse.json({ ok: true, snapshot: projection.snapshot, state: projection.state }, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}

async function callRoomRpc<T>(functionName: string, body: Record<string, unknown>, options?: { signal: AbortSignal; projection?: "listed-stage" }): Promise<T[]> {
  if (!READ_RPC.has(functionName) && !WRITE_RPC.has(functionName)) throw new Error("Unexpected room RPC.");
  const config = getSupabaseServerConfig(READ_RPC.has(functionName));
  if (!config) throw new RoomStorageUnavailable("Supabase room storage configuration is unavailable.");

  // Fixed PostgREST selection for the existing public known-ID read only.
  // No table access, dynamic column names, participant data or full snapshot.
  const select = options?.projection === "listed-stage" && functionName === "get_lobby_room"
    ? "?select=room_id,id:snapshot->>roomId,status:snapshot->>status,stage:snapshot->>selectedStageId" : "";
  let response: Response;
  try {
    response = await fetch(`${config.url}/rest/v1/rpc/${functionName}${select}`, {
      method: "POST", cache: "no-store", headers: storageHeaders(config.key),
      body: JSON.stringify(body), signal: options?.signal,
    });
  } catch {
    // SQL may already have committed; this is not a domain rejection.
    throw new RoomStorageUnavailable("Room storage connection failed. Refresh canonical state.");
  }
  if (response.status >= 500 || response.status === 408 || response.status === 429) {
    throw new RoomStorageUnavailable(`Room storage temporarily unavailable (${response.status}).`);
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Room storage RPC ${functionName} failed (${response.status})${detail ? `: ${detail.slice(0, 180)}` : ""}.`);
  }

  try { return await response.json() as T[]; }
  catch { throw new RoomStorageUnavailable("Room storage response lost. Refresh canonical state."); }
}

// Unlike the existing row-returning RPCs, PostgREST returns a scalar JSON
// boolean for touch_mvp_lobby_room(). Never index the result as an array.
async function touchMvpRoom(roomId: string, participantId: string): Promise<boolean> {
  const config = getSupabaseServerConfig();
  if (!config) throw new Error("Supabase room storage configuration is unavailable.");
  const response = await fetch(`${config.url}/rest/v1/rpc/touch_mvp_room_member`, {
    method: "POST", cache: "no-store",
    headers: storageHeaders(config.key),
    body: JSON.stringify({ p_room_id: roomId, p_participant_id: participantId }),
  });
  if (!response.ok) throw new Error(`Room heartbeat RPC failed (${response.status}).`);
  return await response.json() === true;
}

async function readRoom(roomId: string): Promise<StoredRoomRow | null> {
  const rows = await callRoomRpc<StoredRoomRow>("get_lobby_room", {
    p_room_id: roomId,
  });
  return rows[0] ?? null;
}

async function insertInitialRoom(room: RoomState): Promise<StoredRoomRow> {
  const rows = await callRoomRpc<StoredRoomRow>("bootstrap_lobby_room", {
    p_room_id: room.roomId,
    p_snapshot: room,
  });
  const row = rows[0];
  if (!row) throw new Error("Room bootstrap returned no row.");
  return row;
}

async function compareAndSwapRoom(
  current: StoredRoomRow,
  next: RoomState,
): Promise<{ applied: boolean; row: StoredRoomRow | null }> {
  const rows = await callRoomRpc<CompareAndSwapRow>("compare_and_swap_lobby_room", {
    p_room_id: current.room_id,
    p_expected_revision: current.revision,
    p_snapshot: next,
  });
  const result = rows[0];
  if (!result) return { applied: false, row: null };
  return {
    applied: Boolean(result.applied),
    row: {
      room_id: result.room_id,
      revision: result.revision,
      snapshot: result.snapshot,
    },
  };
}

function assertExpectedRevision(row: StoredRoomRow, expectedRevision: number) {
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
    throw new Error("Invalid expected room revision.");
  }
  if (row.revision !== expectedRevision) {
    const conflict = new Error("ROOM_REVISION_CONFLICT");
    (conflict as Error & { current?: RoomState }).current = row.snapshot;
    throw conflict;
  }
}

function requireHost(room: RoomState, actorParticipantId: string) {
  if (actorParticipantId !== room.hostParticipantId) {
    throw new Error("Only the room host can perform this mutation.");
  }
}

function joinHumanGuest(
  room: RoomState,
  body: Extract<RoomMutationBody, { action: "join" }>,
): RoomState {
  if (room.status !== "waiting") throw new Error("Participants can only join a waiting room.");
  if (!body.participantId.trim() || body.participantId === room.hostParticipantId) {
    throw new Error("Invalid guest participant id.");
  }
  if (!body.displayName.trim()) throw new Error("Guest display name is required.");
  if (!Number.isInteger(body.slotIndex) || body.slotIndex < 0 || body.slotIndex > 5) {
    throw new Error("Invalid guest slot.");
  }

  const existing = room.participants.find(item => item.participantId === body.participantId);
  if (existing) {
    if (existing.kind === "human" && existing.role === "guest" && existing.slotIndex === body.slotIndex) {
      return room;
    }
    throw new Error("Participant id is already used by another room member.");
  }

  const entry = getCharacterCatalogEntry(body.characterAssetId?.trim() || "");
  if (entry?.m3RigFamily && (!entry.lobbyReady || !parseM3LobbyAppearance(entry.id, body.m3Appearance))) {
    throw new Error("M3 guest appearance is invalid or lobby preview unavailable.");
  }
  const m3Appearance = entry?.m3RigFamily
    ? parseM3LobbyAppearance(entry.id, body.m3Appearance)!
    : undefined;
  const participant: HumanGuestParticipant = {
    participantId: body.participantId,
    displayName: body.displayName.trim().slice(0, 32),
    kind: "human",
    role: "guest",
    slotIndex: body.slotIndex,
    readyState: "not-ready",
    loadState: "idle",
    connectionState: "connected",
    avatar: {
      characterId: body.characterId.trim() || "default-female",
      characterAssetId: body.characterAssetId?.trim() || undefined,
      m3Appearance,
      outfit: {},
      accessoryIds: [],
      petId: null,
      titleId: null,
    },
  };

  return addParticipant(room, participant);
}

function leaveHumanGuest(
  room: RoomState,
  body: Extract<RoomMutationBody, { action: "leave" }>,
): RoomState {
  if (room.status !== "waiting") throw new Error("Participants can only leave a waiting room.");
  const participant = room.participants.find(item => item.participantId === body.participantId);
  if (!participant) return room;
  if (participant.kind !== "human" || participant.role !== "guest") {
    throw new Error("Only a human guest can leave through this action.");
  }
  return removeParticipant(room, participant.participantId);
}

function mutateRoom(row: StoredRoomRow, body: Exclude<LegacyRoomMutationBody, { action: "bootstrap" | "create" | "close" | "host-leave" | "recover-host" | "transfer-host" | "heartbeat" }>, requestHostname: string, reviewedGate?: Qg36RoomGate) {
  assertExpectedRevision(row, body.expectedRevision);
  const room = row.snapshot;
  if (!isCanonicalRoomSnapshot(room)||!bossRoomRosterValid(room)) throw new Error("Stored room snapshot is invalid.");

  switch (body.action) {
    case "join":
      return joinHumanGuest(room, body);
    case "ready":
      return setGuestReady(room, body.participantId, body.ready);
    case "leave":
      return leaveHumanGuest(room, body);
    case "song":
      return changeSong(room, body.actorParticipantId, body.songId);
    case "stage":
      return changeStage(room, body.actorParticipantId, body.stageId);
    case "mode":
      return changeMode(room, body.actorParticipantId, body.modeId);
    case "open-slot":
      return openSlot(room, body.actorParticipantId, body.slotIndex);
    case "close-slot":
      return closeSlot(room, body.actorParticipantId, body.slotIndex);
    case "kick":
      requireHost(room, body.actorParticipantId);
      if (room.status !== "waiting" || room.matchStart != null) {
        throw new Error("Participants can only be kicked from an unfrozen waiting room.");
      }
      return removeParticipant(room, body.participantId);
    case "start-preload":
      assertUnmarkedScoringStartDraft(body.manifest);
      // Validate frozen runtime version and canonical wardrobe, independent
      // of room-page URL flags. Ordinary START/CAS remains authoritative.
      assertM3Stage3dServerStartGate(requestHostname, room, body.manifest);
      if (reviewedGate?.enrolled) {
        if (!reviewedGate.nextStartRevision || !reviewedGate.reviewedAudio) {
          throw new Qg36DomainError("missing-reviewed-media");
        }
        // This proposal is not canonical until the SQL allocator validates
        // next generation, unique match/seed, reviewed catalog and revision.
        return beginReviewedLobbyPreload(room, body.actorParticipantId, body.manifest, {
          matchId: crypto.randomUUID(), startRevision: reviewedGate.nextStartRevision,
          reviewedAudio: reviewedGate.reviewedAudio,
        });
      }
      return beginCanonicalLobbyPreload(
        room,
        body.actorParticipantId,
        body.manifest,
        body.startRevision,
      );
    case "cancel-preload":
    case "leave-preload":
      return cancelLobbyPreloadBeforeEpoch(room, body.actorParticipantId, body, body.action);
    case "preload-loading":
      return markLobbyParticipantLoading(
        room,
        body.actorParticipantId,
        {
          matchId: body.matchId,
          roomRevision: body.roomRevision,
          startRevision: body.startRevision,
        },
      ).room;
    case "preload-failed":
      return markLobbyParticipantLoadFailed(
        room,
        body.actorParticipantId,
        {
          matchId: body.matchId,
          roomRevision: body.roomRevision,
          startRevision: body.startRevision,
        },
      ).room;
    case "loaded": {
      const result = applyLobbyLoadedAck(room, body.actorParticipantId, body.ack);
      if (!result.accepted) throw new Error(`LOADED_ACK_REJECTED:${result.reason}`);
      return result.room;
    }
    case "issue-countdown":
      return beginLobbyCountdown(
        room,
        body.actorParticipantId,
        {
          matchId: body.matchId,
          roomRevision: body.roomRevision,
          startRevision: body.startRevision,
        },
        Date.now(),
      ).room;
    case "enter-playing":
      return beginLobbyPlaying(
        room,
        body.actorParticipantId,
        {
          matchId: body.matchId,
          roomRevision: body.roomRevision,
          startRevision: body.startRevision,
        },
        Date.now(),
      ).room;
  }
}



// Room Browser exposes ONLY summaries of newly created MVP rooms. Never send
// arbitrary historical QA snapshots, roster identities, or service credentials.
async function listEntryRooms(signal?: AbortSignal) {
  // The publishable key must NEVER get table-level read access. This
  // narrowly scoped SECURITY DEFINER RPC returns public room summaries only.
  const rows = await callRoomRpc<{
    room_id: string;
    room_name: string;
    mode_id: string;
    player_count: number;
    max_players: number;
    open_slots: number;
  }>("list_mvp_lobby_rooms", {}, signal ? { signal } : undefined);
  return rows.map(row => ({
    roomId: row.room_id,
    roomName: row.room_name,
    modeId: row.mode_id,
    playerCount: row.player_count,
    maxPlayers: row.max_players,
    openSlots: row.open_slots,
  }));
}

// Independent from the six-field directory response: a slow or unavailable
// thumbnail must not delay listing, joining, or creating a room.
async function listVisibleRoomStages(rawIds: string | null) {
  const ids = rawIds?.split(",") ?? [];
  if (!ids.length || ids.length > 8 || ids.some(id => !/^mvp-[a-zA-Z0-9_-]{1,60}$/.test(id))) {
    return jsonError("Invalid room preview selection.", 400);
  }
  try {
    // One deadline for the membership check AND all batches, never for normal room actions.
    const signal = AbortSignal.timeout(3500);
    const listed = new Set((await listEntryRooms(signal)).map(room => room.roomId));
    const visible = [...new Set(ids)].filter(id => listed.has(id));
    const stages = [];
    for (let i = 0; i < visible.length; i += 3) {
      if (signal.aborted) break;
      stages.push(...await Promise.all(visible.slice(i, i + 3).map(async roomId => {
        try {
          const [row] = await callRoomRpc<{room_id: string; id: string; status: string; stage?: string}>(
            "get_lobby_room", { p_room_id: roomId }, { signal, projection: "listed-stage" },
          );
          if (row?.room_id === roomId && row.id === roomId && row.status === "waiting" && getRoomStagePresentation(row.stage)) {
            return { roomId, selectedStageId: row.stage };
          }
        } catch { /* Best-effort decoration, not a room-read or admission decision. */ }
        return { roomId, selectedStageId: null };
      })));
    }
    return NextResponse.json({ ok: true, stages }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch {
    return jsonError("Room previews unavailable.", 503);
  }
}

// Atomic bootstrap_lobby_room inserts only if absent, returning the saved row.
// Random server-side ids avoid creating/replacing an existing user's room.
function buildEntryRoom(body: Extract<RoomMutationBody, { action: "create" }>, roomId: string, allowOfficialBoss=false): RoomState {
  const participantId = body.participantId.trim();
  const name = body.displayName.trim();
  const title = body.roomName.trim();
  // The browser may preview future modes, but a canonical MVP room must never
  // advertise unsupported gameplay or freeze an experimental MatchManifest.
  const modeId = body.modeId ?? "solo-easy-battle";
  if (modeId !== "solo-easy-battle" && !(allowOfficialBoss&&modeId===BOSS_ROOM_MODE&&bossOnlineServerEnabled())) {
    throw new Error("Mode chưa hỗ trợ tạo phòng. Hãy chọn Pop tự do.");
  }
  if (!/^(player|guest)-[0-9a-f-]{36}$/.test(participantId)
    || !name || name.length > 14 || !title || title.length > 32
    || !isCharacterAssetId(body.characterAssetId)) {
    throw new Error("Invalid character or room details.");
  }
  const character = getCharacterCatalogEntry(body.characterAssetId);
  if (!character || !(character.runtimeReady || character.lobbyReady)) {
    throw new Error("Character not ready for Waiting Room.");
  }
  const m3Appearance = character.m3RigFamily
    ? parseM3LobbyAppearance(character.id, body.m3Appearance)
    : undefined;
  if (character.m3RigFamily && !m3Appearance) {
    throw new Error("Invalid M3 appearance: hair/skin/outfit must match Character Catalog.");
  }
  const host: HumanHostParticipant = {
    participantId, displayName: name, kind: "human", role: "host",
    slotIndex: 0, readyState: "not-applicable",
    loadState: "idle", connectionState: "connected",
    avatar: {
      characterId: character.id,
      characterAssetId: character.id,
      m3Appearance: m3Appearance ?? undefined,
      outfit: {}, accessoryIds: [], petId: null, titleId: null,
    },
  };
  const createState=modeId===BOSS_ROOM_MODE?createOfficialBossRoomState:createRoomState;
  const room = createState({
      roomId, roomName: title, host,
      maxPlayers: WAITING_ROOM_MAX_PLAYERS,
      modeId, selectedSongId: modeId===BOSS_ROOM_MODE?"flying-temple":"aloha",
      // Entry Create offers no stage field. Persist the catalog default once;
      // subsequent selections remain the Host's revision-checked action.
      selectedStageId: DEFAULT_STAGE_ID,
    });
  if (!isCanonicalRoomSnapshot(room)) throw new Error("Invalid entry room state.");
  return room;
}

async function createEntryRoom(body: Extract<RoomMutationBody, { action: "create" }>) {
  const participantId = body.participantId.trim();
  for (let attempt = 0; attempt < 3; attempt++) {
    const roomId = "mvp-" + crypto.randomUUID().slice(0, 12);
    const room = buildEntryRoom(body, roomId);
    if (qg36Enabled()) {
      const result = await applyQg36Room(roomId, participantId, "create", 0, room);
      if (!result.ok) {
        const code = safeQg36Code(result.code);
        // Only explicit lock-checked collision allows a fresh random room ID.
        if (code === "already-exists") continue;
        throw new Qg36DomainError(code);
      }
      const saved = parsePublicRoomSnapshot(result.snapshot);
      if (!saved || saved.roomId !== roomId || saved.hostParticipantId !== participantId
        || saved.status !== "waiting" || saved.revision !== 1 || saved.participants.length !== 1
        || !exactPublicSnapshot(room, saved)) {
        throw new Qg36DomainError("storage-unavailable");
      }
      return saved;
    }
    const row = await insertInitialRoom(room);
    if (row.snapshot.hostParticipantId === participantId && row.snapshot.roomId === roomId) {
      return row.snapshot;
    }
  }
  throw new Error("Could not allocate a unique room ID.");
}

function parseBody(value: unknown): RoomMutationBody | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (typeof body.action !== "string") return null;
  if (body.action === "start-preload" && (Object.prototype.hasOwnProperty.call(body, "progressionFreeze")
    || hasSubmittedAccountLevel(body.manifest))) return null;
  if (isResultsReturnAction(body.action)) return parseResultsReturnRequest(body);
  if (body.action === "create") return body as RoomMutationBody;
  if (typeof body.roomId !== "string") return null;
  if (!roomIdIsSafe(body.roomId)) return null;
  if (body.action === "cancel-preload" || body.action === "leave-preload") {
    if (typeof body.actorParticipantId !== "string" || !body.actorParticipantId
      || typeof body.matchId !== "string" || !body.matchId
      || !Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 1
      || !Number.isSafeInteger(body.roomRevision) || (body.roomRevision as number) < 1
      || !Number.isSafeInteger(body.startRevision) || (body.startRevision as number) < 1
      || "participantId" in body || "targetParticipantId" in body) return null;
  }
  return body as RoomMutationBody;
}

// LOCAL DRAFT ONLY: paired private RPC and DM43 visibility gate not deployed.
async function readActiveBindingDraft(request: NextRequest) {
  const response = (ok: boolean, status: number, binding?: NonNullable<ReturnType<typeof parseOwnActiveBindingServerProjection>>) =>
    NextResponse.json(ok && binding ? {ok:true,binding} : {ok:false,error:"Active room binding unavailable."},
      {status,headers:{"Cache-Control":"private, no-store, max-age=0","Vary":"Cookie"}});
  if (!activeBindingDraftEnabled() || !qg36Enabled()) return response(false,503);
  const origin=request.headers.get("origin"), site=request.headers.get("sec-fetch-site");
  if ((origin && origin!==request.nextUrl.origin) || (site && site!=="same-origin")) return response(false,403);
  const query=parseActiveBindingQuery(request.nextUrl.searchParams);
  if (!query) return response(false,400);
  let actor: RoomActor | null;
  try { actor=await resolveRoomActor(request); } catch { return response(false,503); }
  if (!actor?.account) return response(false,401);
  const respond=(result:NextResponse)=>propagateSession(result,actor.account);
  try {
    const verified=verifiedWaitingSession(actor);
    if(!verified)return respond(response(false,401));
    const raw=await callQg36Rpc("qg36_active_binding_session_v1",{
      p_room_id:query.roomId,p_actor_id:actor.participantId,p_user:verified.userId,p_session:verified.sessionId,p_match_id:query.matchId,
      p_start_revision:query.startRevision,p_epoch_ms:query.epochMs,
    });
    // Failures expose no domain distinction or private data; opaque scope from
    // the same existing signed session helper, never from the request body.
    const binding=parseOwnActiveBindingServerProjection(raw,query,actor.participantId,verified.sessionScope);
    return respond(binding?response(true,200,binding):response(false,409));
  } catch { return respond(response(false,503)); }
}

/** Classifier is read-only and service-role-only; SQL acquires the exact
 * room SHARE lock and hides pending/closed rooms before returning mode. */
async function readRoomEntryMode(request:NextRequest){
 const q=request.nextUrl.searchParams,roomId=q.get("roomId")??"";
 if(q.get("entryMode")!=="1"||q.getAll("entryMode").length!==1||q.getAll("roomId").length!==1
   ||[...q.keys()].some(k=>k!=="entryMode"&&k!=="roomId")||!roomIdIsSafe(roomId))return jsonError("Room entry unavailable.",400);
 try{
   const raw=await callQg36Rpc("qg36_room_entry_mode_v1",{p_room:roomId});
   const mode=parseRoomEntryMode(raw,roomId);
   if(!mode)return jsonError("Room entry unavailable.",raw.ok===false&&raw.code==="not-found"?404:503);
   return NextResponse.json(mode,{headers:{"Cache-Control":"no-store, max-age=0"}});
 }catch{return jsonError("Room entry unavailable.",503);}
}
export async function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.has("entryMode")) return readRoomEntryMode(request);
  if (request.nextUrl.searchParams.has("activeBinding")) return readActiveBindingDraft(request);
  if (request.nextUrl.searchParams.get("browse") === "stages") {
    return listVisibleRoomStages(request.nextUrl.searchParams.get("ids"));
  }
  if (request.nextUrl.searchParams.get("browse") === "1") {
    if (!getSupabaseServerConfig(true)) return jsonError("Room storage configuration is unavailable.", 503);
    try {
      return NextResponse.json({ ok: true, rooms: await listEntryRooms() }, {
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Room list failed.", 503);
    }
  }
  const roomId = request.nextUrl.searchParams.get("roomId")?.trim() ?? "";
  if (!roomIdIsSafe(roomId)) return jsonError("Invalid roomId.", 400);
  if (!getSupabaseServerConfig(true)) return jsonError("Supabase room storage configuration is unavailable.", 503);

  try {
    const row = await readRoom(roomId);
    if (!row) return jsonError("Room not found.", 404);
    return NextResponse.json({ ok: true, snapshot: row.snapshot }, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Room read failed.", 500);
  }
}

async function verifyEntryAccountProfile(body: Extract<LegacyRoomMutationBody,{action:"create"|"join"}>,actor:RoomActor):Promise<NextResponse|null> {
  if(!actor.account)return jsonError("Account session required.",403);
  try {
    const response = await supabaseRequest("/rest/v1/player_characters?select=profile&user_id=eq."
      + encodeURIComponent(actor.account.user.id) + "&limit=1", { method: "GET" }, actor.account.accessToken);
    if (!response.ok) return jsonError("Account profile unavailable.", 503);
    const rows = await response.json() as { profile: CharacterCreationProfileV1 }[];
    const profile = rows[0]?.profile;
    if (!profile) return jsonError("Account character required.", 403);
    const look = parseM3LobbyAppearance(profile.characterAssetId, profile);
    if (!look || body.characterAssetId !== profile.characterAssetId || body.displayName !== profile.name
        || JSON.stringify(parseM3LobbyAppearance(profile.characterAssetId, body.m3Appearance)) !== JSON.stringify(look)) {
      return jsonError("Room character does not match saved account profile.", 403);
    }
    if (body.action === "join") body.characterId = profile.characterAssetId;
    return null;
  } catch { return jsonError("Account profile unavailable.", 503); }
}

type AdmissionIntent = {displayName:string;characterAssetId:string;m3Appearance:unknown;roomName?:string;modeId?:"solo-easy-battle"|BossRoomMode;slotIndex?:RoomSlotIndex;bossProtocol?:BossRoomProtocol};
type AdmissionWire = {action:"waiting-admission";operation:"create"|"join";mode:"mutate"|"reconcile";roomId:string|null;expectedRevision:number;requestId:string;sessionScope:string;intent:AdmissionIntent};
const admissionObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const admissionKeys=(v:Record<string,unknown>,ks:string[])=>Object.keys(v).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(v,k));
function parseAdmissionWire(raw:unknown):AdmissionWire|null {
 if(!admissionObject(raw)||!admissionKeys(raw,["action","operation","mode","roomId","expectedRevision","requestId","sessionScope","intent"])||typeof raw.sessionScope!=="string"||!/^[a-f0-9]{64}$/.test(raw.sessionScope)||raw.action!=="waiting-admission"||(raw.operation!=="create"&&raw.operation!=="join")||(raw.mode!=="mutate"&&raw.mode!=="reconcile")||typeof raw.requestId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(raw.requestId)||typeof raw.expectedRevision!=="number"||!Number.isSafeInteger(raw.expectedRevision)||raw.expectedRevision>2147483647||!admissionObject(raw.intent))return null;
 const i=raw.intent;
 const hasBossMarker=Object.prototype.hasOwnProperty.call(i,"bossProtocol"),isBossCreate=raw.operation==="create"&&i.modeId===BOSS_ROOM_MODE;
 const ks=(raw.operation==="create"?["displayName","characterAssetId","m3Appearance","roomName","modeId"]:["displayName","characterAssetId","m3Appearance","slotIndex"]).concat(hasBossMarker?["bossProtocol"]:[]);
 if((hasBossMarker&&i.bossProtocol!==BOSS_ROOM_PROTOCOL)||(raw.operation==="create"&&hasBossMarker!==isBossCreate))return null;
 if(!admissionKeys(i,ks)||typeof i.displayName!=="string"||i.displayName.trim()!==i.displayName||!i.displayName||i.displayName.length>14||typeof i.characterAssetId!=="string"||!isCharacterAssetId(i.characterAssetId)||!admissionObject(i.m3Appearance)||!admissionKeys(i.m3Appearance,["hairStyle","hairColor","skinTone","m3Outfit"])||!admissionObject(i.m3Appearance.m3Outfit)||!admissionKeys(i.m3Appearance.m3Outfit,["top","bottom"]))return null;
 const appearance=parseM3LobbyAppearance(i.characterAssetId,i.m3Appearance);if(!appearance)return null;
 const common={displayName:i.displayName,characterAssetId:i.characterAssetId,m3Appearance:appearance,...(hasBossMarker?{bossProtocol:BOSS_ROOM_PROTOCOL}:{})};
 if(raw.operation==="create"){
  if(raw.roomId!==null||raw.expectedRevision!==0||typeof i.roomName!=="string"||!i.roomName||i.roomName!==i.roomName.trim()||i.roomName.length>32||(i.modeId!=="solo-easy-battle"&&i.modeId!==BOSS_ROOM_MODE))return null;
  return {action:"waiting-admission",operation:"create",mode:raw.mode,roomId:null,expectedRevision:0,requestId:raw.requestId,sessionScope:raw.sessionScope,intent:{...common,roomName:i.roomName,modeId:i.modeId}};
 }
 if(typeof raw.roomId!=="string"||!/^mvp-[a-zA-Z0-9_-]{1,60}$/.test(raw.roomId)||raw.expectedRevision<1||typeof i.slotIndex!=="number"||!Number.isInteger(i.slotIndex)||i.slotIndex<1||i.slotIndex>5||(hasBossMarker&&(i.slotIndex<2||i.slotIndex>4)))return null;
 return {action:"waiting-admission",operation:"join",mode:raw.mode,roomId:raw.roomId,expectedRevision:raw.expectedRevision,requestId:raw.requestId,sessionScope:raw.sessionScope,intent:{...common,slotIndex:i.slotIndex as RoomSlotIndex}};
}
// Fresh mounted action only: an explicit read-only challenge binds the exact
// original to the current authenticated actor/session before any own init.
async function performWaitingAdmissionScope(request:NextRequest,raw:unknown){
 if(!admissionEnabled())return jsonError("Waiting admission unavailable.",404,{code:"disabled"});
 if(!admissionObject(raw)||!admissionKeys(raw,["action"])||raw.action!=="waiting-admission-scope")return jsonError("Invalid admission scope.",400,{code:"invalid-request"});
 let actor:RoomActor|null;try{actor=await resolveRoomActor(request)}catch{return jsonError("Room identity unavailable.",503,{code:"storage-unavailable"})}
 if(!actor?.account)return jsonError("Verified account session required.",403,{code:"forbidden"});
 const scope=verifiedWaitingSession(actor);
 if(!scope)return propagateSession(jsonError("Mounted scope unavailable.",403,{code:"forbidden"}),actor.account);
 return propagateSession(NextResponse.json({ok:true,actorParticipantId:actor.participantId,sessionScope:scope.sessionScope},{headers:{"Cache-Control":"no-store, max-age=0"}}),actor.account);
}
const DM22_MOUNTED_OWN_INIT_RELEASED=true; // Separate from dormant standalone account POST; both TEST flags must align.
function mountedOwnInitMode():"off"|"on"|"mismatch"{
 const freeze=DM22_FREEZE_IMPLEMENTATION_RELEASED&&process.env.DM22_PROGRESSION_FREEZE_ENABLED==="1";
 const ownInit=DM22_MOUNTED_OWN_INIT_RELEASED&&process.env.DM22_PROGRESSION_OWN_INIT_ENABLED==="1";
 return freeze===ownInit?(freeze?"on":"off"):"mismatch";
}
/** No user input or raw session in browser. Reverify the same eligible account
 * and session before own init and after authoritative own readback. SQL
 * checks live session plus policy under SHARE locks; admission independently
 * rechecks the same signed identity under its own room lock. */
async function ensureMountedOwnProgression(request:NextRequest,expected:NonNullable<ReturnType<typeof verifiedWaitingSession>>,actorId:string):Promise<RoomActor|null>{
 const sameScope=(candidate:RoomActor|null)=>{
  const s=candidate&&verifiedWaitingSession(candidate);
  return candidate?.account&&candidate.participantId===actorId&&s?.userId===expected.userId&&s.sessionId===expected.sessionId&&s.sessionScope===expected.sessionScope?candidate:null;
 };
 try{
  const before=sameScope(await resolveRoomActor(request));if(!before)return null;
  const response=await serverStorageRequest("/rest/v1/rpc/dm22_mounted_own_progression_init_v1",{method:"POST",body:JSON.stringify({p_user_id:expected.userId,p_session_id:expected.sessionId})});
  if(!response.ok||!parseOwnProgression(await response.json()))return null;
  return sameScope(await resolveRoomActor(request));
 }catch{return null;}
}
async function performWaitingAdmission(request:NextRequest, raw:unknown) {
 // Literal disabled gate BEFORE identity/storage/room read. Existing legacy route unaffected.
 if(!admissionEnabled())return jsonError("Waiting admission unavailable.",404,{code:"disabled"});
 const wire=parseAdmissionWire(raw);if(!wire)return jsonError("Invalid admission.",400,{code:"invalid-request"});
 let actor:RoomActor|null;try{actor=await resolveRoomActor(request)}catch{return jsonError("Room identity unavailable.",503,{code:"storage-unavailable"})}
 if(!actor?.account||!verifiedAdmissionSession(actor))return jsonError("Verified account session required.",403,{code:"forbidden"});
 const entryScope=verifiedWaitingSession(actor);
 if(!entryScope||entryScope.sessionScope!==wire.sessionScope)return propagateSession(jsonError("Mounted scope unavailable.",403,{code:"forbidden"}),actor.account);
 let admissionActor=actor;
 const respond=(r:NextResponse)=>propagateSession(r,admissionActor.account);
 const roomId=wire.operation==="create"?deterministicAdmissionRoom(actor.participantId,wire.requestId):wire.roomId;
 if(!roomId)return respond(jsonError("Invalid admission room.",400,{code:"invalid-request"}));
 const cmd:AdmissionCommand={action:wire.operation,mode:wire.mode,requestId:wire.requestId,roomId,expectedRevision:wire.expectedRevision,intent:{...wire.intent}};
 let canonical:RoomState|null=null;
 try{
  // Explicit read-only reconcile does NOT read profile, GET room, build mutation or use legacy.
  if(wire.mode==="mutate"){
   const i=wire.intent;
   if(i.bossProtocol&&!bossOnlineServerEnabled())return respond(jsonError("Boss mode unavailable.",409,{code:"invalid-transition"}));
   if(wire.operation==="create"){
    const b:Extract<LegacyRoomMutationBody,{action:"create"}>={action:"create",participantId:actor.participantId,displayName:i.displayName,characterAssetId:i.characterAssetId,m3Appearance:i.m3Appearance,roomName:i.roomName!,modeId:i.modeId};
    const profileError=await verifyEntryAccountProfile(b,actor);if(profileError)return respond(profileError);
    canonical=buildEntryRoom(b,roomId,i.bossProtocol===BOSS_ROOM_PROTOCOL);
   }else{
    const b:Extract<LegacyRoomMutationBody,{action:"join"}>={action:"join",roomId,expectedRevision:wire.expectedRevision,participantId:actor.participantId,displayName:i.displayName,characterId:i.characterAssetId,characterAssetId:i.characterAssetId,m3Appearance:i.m3Appearance,slotIndex:i.slotIndex!};
    const profileError=await verifyEntryAccountProfile(b,actor);if(profileError)return respond(profileError);
    const gate=await readQg36Gate(roomId,actor.participantId);
    if(!gate.enrolled)return respond(jsonError("Room not enrolled.",409,{code:"not-enrolled"}));
    const row=await readRoom(roomId);
    if(!row||!parsePublicRoomSnapshot(row.snapshot)||row.room_id!==roomId||row.snapshot.revision!==row.revision)return respond(jsonError("Room unavailable.",409,{code:"match-locked"}));
    const wantsBoss=row.snapshot.modeId===BOSS_ROOM_MODE;
    if(wantsBoss!==(i.bossProtocol===BOSS_ROOM_PROTOCOL)||(wantsBoss&&(!bossOnlineServerEnabled()||!bossRoomRosterValid(row.snapshot))))
      return respond(jsonError("Boss protocol mismatch.",409,{code:"invalid-transition"}));
    canonical=mutateRoom(row,b,request.nextUrl.hostname,gate);
    if(canonical===row.snapshot||canonical.revision!==wire.expectedRevision+1||!parsePublicRoomSnapshot(canonical))return respond(jsonError("Admission unavailable.",409,{code:"invalid-transition"}));
   }
  }
  // Only the exact explicit fresh mutate path may initialize. Original
  // reconciliation is read-only even when P0 is ON; never initialize peers.
  if(wire.mode==="mutate"){
   const mode=mountedOwnInitMode();
   if(mode==="mismatch")return respond(jsonError("Admission progression unavailable.",503,{code:"storage-unavailable"}));
   if(mode==="on"){
    // A legacy/hidden/unknown room must not reach own progression init.
    // Exact mounted classification is read-only; final admission still
    // rechecks the marker and revision under its canonical room lock.
    if(wire.operation==="join"){
     const rawMode=await callQg36Rpc("qg36_room_entry_mode_v1",{p_room:roomId});
     const entryMode=parseRoomEntryMode(rawMode,roomId);
     if(!entryMode||entryMode.controlMode!=="mounted"||entryMode.revision!==wire.expectedRevision)
      return respond(jsonError("Admission unavailable.",409,{code:"match-locked"}));
    }else{
     // Public classifier/getter deliberately hide closed/pending rooms;
     // not-found there is NOT proof that a deterministic CREATE ID is free.
     // Exact private service read only, no public grant or raw row returned.
     const exists=await serverStorageRequest("/rest/v1/lobby_rooms?select=room_id&room_id=eq."+encodeURIComponent(roomId)+"&limit=1",{method:"GET"});
     if(!exists.ok)return respond(jsonError("Admission unavailable.",503,{code:"storage-unavailable"}));
     const rows:unknown=await exists.json();
     if(!Array.isArray(rows))return respond(jsonError("Admission unavailable.",503,{code:"storage-unavailable"}));
     if(rows.length!==0)return respond(jsonError("Admission unavailable.",409,{code:"match-locked"}));
    }
    const verified=await ensureMountedOwnProgression(request,entryScope,actor.participantId);
    if(!verified)return respond(jsonError("Admission progression unavailable.",503,{code:"storage-unavailable"}));
    admissionActor=verified;
   }
  }
  const finalScope=verifiedWaitingSession(admissionActor);
  if(!finalScope||finalScope.userId!==entryScope.userId||finalScope.sessionId!==entryScope.sessionId||finalScope.sessionScope!==wire.sessionScope)return respond(jsonError("Mounted scope unavailable.",403,{code:"forbidden"}));
  const result=await admitCanonicalWaiting(admissionActor,cmd,canonical);
  if(result.kind==="verified")return respond(NextResponse.json({ok:true,receipt:result.receipt},{headers:{"Cache-Control":"no-store, max-age=0"}}));
  if(result.kind==="closed-join"){
   if(wire.operation!=="join"||wire.mode!=="reconcile")return respond(jsonError("Admission outcome unknown.",503,{code:"storage-unavailable"}));
   return respond(NextResponse.json({ok:true,disposition:"closed-join-no-commit",actorParticipantId:admissionActor.participantId,sessionScope:finalScope.sessionScope,original:{roomId:wire.roomId,operation:wire.operation,requestId:wire.requestId,expectedRevision:wire.expectedRevision,intent:wire.intent},closure:{revision:result.proof.closedRevision,generation:result.proof.generation,version:result.proof.version}},{headers:{"Cache-Control":"no-store, max-age=0"}}));
  }
  if(result.kind==="unknown")return respond(jsonError("Admission outcome unknown.",503,{code:"storage-unavailable"}));
  return respond(jsonError("Admission refused.",result.code==="forbidden"||result.code==="membership-required"?403:result.code==="invalid-request"?400:409,{code:result.code}));
 }catch(e){
  // An API or SQL write may have committed; no fresh ID or legacy fallback.
  return respond(jsonError("Admission outcome unknown.",503,{code:"storage-unavailable"}));
 }
}

// Mounted WAITING control candidate; literal hard stop until scoped migration and complete active/preload contract.
const MOUNTED_CONTROL_RELEASED=true;
const mountedControlEnabled=()=>MOUNTED_CONTROL_RELEASED&&admissionEnabled();
type MountedOperation="ready"|"song"|"stage"|"mode"|"open-slot"|"close-slot"|"kick";
type MountedControlWire={bossProtocol?:BossRoomProtocol;action:"mounted-control";mode:"mutate"|"reconcile";roomId:string;incarnation:string;entryOperationId:string;sessionScope:string;revision:number;generation:number;version:number;role:"host"|"guest";requestId:string;operation:MountedOperation;intent:Record<string,unknown>};
const mountedUuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const mountedInt=(v:unknown,min:number,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const mountedId=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
function parseMountedControl(raw:unknown):MountedControlWire|null{
 if(!admissionObject(raw)||!admissionKeys(raw,["action","mode","roomId","incarnation","entryOperationId","sessionScope","revision","generation","version","role","requestId","operation","intent",...(Object.prototype.hasOwnProperty.call(raw,"bossProtocol")?["bossProtocol"]:[])])||(Object.prototype.hasOwnProperty.call(raw,"bossProtocol")&&raw.bossProtocol!==BOSS_ROOM_PROTOCOL)||raw.action!=="mounted-control"||(raw.mode!=="mutate"&&raw.mode!=="reconcile")||typeof raw.roomId!=="string"||!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(raw.roomId)||!mountedUuid(raw.incarnation)||!mountedUuid(raw.entryOperationId)||!mountedUuid(raw.requestId)||typeof raw.sessionScope!=="string"||!/^[a-f0-9]{64}$/.test(raw.sessionScope)||!mountedInt(raw.revision,1,2147483647)||!mountedInt(raw.generation,0,2147483647)||!mountedInt(raw.version,0)||(raw.role!=="host"&&raw.role!=="guest")||!admissionObject(raw.intent))return null;
 const i=raw.intent;
 if(raw.bossProtocol===BOSS_ROOM_PROTOCOL&&raw.operation==="mode")return null;
 const valid=raw.operation==="ready"?admissionKeys(i,["ready"])&&typeof i.ready==="boolean":raw.operation==="song"?admissionKeys(i,["songId"])&&mountedId(i.songId):raw.operation==="stage"?admissionKeys(i,["stageId"])&&mountedId(i.stageId):raw.operation==="mode"?admissionKeys(i,["modeId"])&&i.modeId==="solo-easy-battle":raw.operation==="open-slot"||raw.operation==="close-slot"?admissionKeys(i,["slotIndex"])&&mountedInt(i.slotIndex,1,5):raw.operation==="kick"?admissionKeys(i,["participantId"])&&mountedId(i.participantId):false;
 return valid?raw as MountedControlWire:null;
}
function buildMountedControlBody(w:MountedControlWire,actor:RoomActor):Extract<LegacyRoomMutationBody,{action:MountedOperation}>{
 const common={roomId:w.roomId,expectedRevision:w.revision},i=w.intent;
 switch(w.operation){
 case "ready":return {...common,action:"ready",participantId:actor.participantId,ready:i.ready as boolean};
 case "song":return {...common,action:"song",actorParticipantId:actor.participantId,songId:i.songId as string};
 case "stage":return {...common,action:"stage",actorParticipantId:actor.participantId,stageId:i.stageId as string};
 case "mode":return {...common,action:"mode",actorParticipantId:actor.participantId,modeId:i.modeId as string};
 case "open-slot":case "close-slot":return {...common,action:w.operation,actorParticipantId:actor.participantId,slotIndex:i.slotIndex as RoomSlotIndex};
 case "kick":return {...common,action:"kick",actorParticipantId:actor.participantId,participantId:i.participantId as string};
 }
}
function parseMountedControlReply(raw:unknown,w:MountedControlWire){
 if(!admissionObject(raw)||!admissionKeys(raw,["ok","disposition","receipt"])||raw.ok!==true||(raw.disposition!=="active"&&raw.disposition!=="historical")||!admissionObject(raw.receipt))return null;
 const r=raw.receipt;
 if(!admissionKeys(r,["operation","requestId","revision","generation","version","role","incarnation"])||r.operation!==w.operation||r.requestId!==w.requestId||(r.revision!==w.revision&&r.revision!==w.revision+1)||r.generation!==w.generation||r.version!==w.version||r.role!==w.role||r.incarnation!==w.incarnation)return null;
 if(w.mode==="mutate"&&raw.disposition!=="active")return null;
 return {ok:true,disposition:raw.disposition,receipt:r};
}
async function performMountedControl(request:NextRequest,raw:unknown){
 if(!mountedControlEnabled())return jsonError("Mounted controls unavailable.",404,{code:"disabled"});
 // Explicitly unsupported controls (including START) never enter the legacy POST path.
 if(admissionObject(raw)&&typeof raw.operation==="string"&&!["ready","song","stage","mode","open-slot","close-slot","kick"].includes(raw.operation))return jsonError("Mounted control unsupported.",409,{code:"unsupported-operation"});
 const w=parseMountedControl(raw);if(!w)return jsonError("Invalid mounted control.",400,{code:"invalid-request"});
 if(w.bossProtocol===BOSS_ROOM_PROTOCOL&&w.mode==="mutate"&&!bossOnlineServerEnabled())return jsonError("Boss controls unavailable.",409,{code:"unsupported-operation"});
 let actor:RoomActor|null;try{actor=await resolveRoomActor(request)}catch{return jsonError("Room identity unavailable.",503,{code:"storage-unavailable"})}
 if(!actor?.account)return jsonError("Verified account required.",403,{code:"forbidden"});
 const respond=(r:NextResponse)=>propagateSession(r,actor.account);
 const scope=verifiedWaitingSession(actor);if(!scope||scope.sessionScope!==w.sessionScope)return respond(jsonError("Mounted scope unavailable.",403,{code:"forbidden"}));
 const config=getServerStorageConfig();if(!config)return respond(jsonError("Mounted outcome unknown.",503,{code:"storage-unavailable"}));
 try{
 let snapshot:RoomState|null=null;
 if(w.mode==="mutate"){
  const row=await readRoom(w.roomId);
  if(!row||row.room_id!==w.roomId||row.revision!==w.revision||!parsePublicRoomSnapshot(row.snapshot)||row.snapshot.status!=="waiting"||row.snapshot.matchStart!==null||(row.snapshot.modeId===BOSS_ROOM_MODE)!==(w.bossProtocol===BOSS_ROOM_PROTOCOL)||!row.snapshot.participants.some(p=>p.participantId===actor.participantId&&p.kind==="human"&&p.role===w.role))return respond(jsonError("Mounted fence unavailable.",409,{code:"match-locked"}));
  snapshot=mutateRoom(row,buildMountedControlBody(w,actor),request.nextUrl.hostname);
  if(!parsePublicRoomSnapshot(snapshot)||(snapshot.revision!==w.revision&&snapshot.revision!==w.revision+1))return respond(jsonError("Mounted control unavailable.",409,{code:"invalid-transition"}));
 }
 // Reconcile sends no snapshot and does not read room or invoke the canonical mutator.
 const response=await fetch(config.url+"/rest/v1/rpc/"+(w.bossProtocol===BOSS_ROOM_PROTOCOL?"qg36_boss_mounted_control_v1":"qg36_mounted_control_v1"),{method:"POST",cache:"no-store",headers:storageHeaders(config.key),body:JSON.stringify({p_room:w.roomId,p_actor:actor.participantId,p_user:scope.userId,p_session:scope.sessionId,p_inc:w.incarnation,p_entry:w.entryOperationId,p_role:w.role,p_request:w.requestId,p_operation:w.operation,p_mode:w.mode,p_revision:w.revision,p_generation:w.generation,p_version:w.version,p_intent:w.intent,p_snapshot:snapshot})});
 if(!response.ok)return respond(jsonError("Mounted outcome unknown.",503,{code:"storage-unavailable"}));
 const result:unknown=await response.json();
 if(admissionObject(result)&&result.ok===false&&admissionKeys(result,["ok","code"])){
  const code=typeof result.code==="string"&&["invalid-request","not-found","not-enrolled","membership-required","forbidden","match-locked","invalid-transition","conflict","unsupported-operation"].includes(result.code)?result.code:"storage-unavailable";
  return respond(jsonError("Mounted outcome unavailable.",code==="not-found"?404:code==="membership-required"||code==="forbidden"?403:code==="invalid-request"?400:code==="storage-unavailable"?503:409,{code}));
 }
 const parsed=parseMountedControlReply(result,w);
 return parsed?respond(NextResponse.json({...parsed,sessionScope:scope.sessionScope,...(w.bossProtocol?{bossProtocol:w.bossProtocol}:{})},{headers:{"Cache-Control":"no-store, max-age=0"}})):respond(jsonError("Mounted outcome unknown.",503,{code:"storage-unavailable"}));
 }catch{return respond(jsonError("Mounted outcome unknown.",503,{code:"storage-unavailable"}))}
}

// Actual mounted active transition adapter; one canonical room algorithm; no activation yet.
const MOUNTED_ACTIVE_ROUTE_RELEASED=true;
function isMountedActiveOperation(v:unknown):boolean{
 return typeof v==="string"&&["start-preload","preload-loading","loaded","preload-failed","cancel-preload","leave-preload","issue-countdown","enter-playing","results-report","results-return","results-reconcile"].includes(v);
}
function buildMountedActiveBody(w:ActiveWire,actor:RoomActor):Exclude<LegacyRoomMutationBody,{action:"bootstrap"|"create"|"close"|"host-leave"|"recover-host"|"transfer-host"|"heartbeat"}>|null{
 const common={roomId:w.roomId,expectedRevision:w.revision,actorParticipantId:actor.participantId};
 if(w.operation==="start-preload")return {...common,action:"start-preload",startRevision:w.intent.startRevision as number,manifest:w.intent.manifest as MatchManifest};
 const m=w.match;if(!m)return null;
 const id={matchId:m.matchId,roomRevision:m.roomRevision,startRevision:m.startRevision};
 switch(w.operation){
 case "cancel-preload":case "leave-preload":case "preload-loading":case "preload-failed":case "issue-countdown":case "enter-playing":return {...common,...id,action:w.operation};
 case "loaded":return {...common,action:"loaded",ack:{protocolVersion:1,roomId:w.roomId,...id,participantId:actor.participantId,content:w.intent.content as MatchLoadedAck["content"]}};
 default:return null;
 }
}
const activeUuid=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const activeInt=(v:unknown,min:number,max=2147483647):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
function parseMountedActiveReply(raw:unknown,w:ActiveWire,actor:RoomActor){
 if(!admissionObject(raw)||raw.ok!==true||(raw.disposition!=="active"&&raw.disposition!=="historical")||!admissionObject(raw.receipt))return null;
 const isNatural=w.operation==="results-report"||w.operation==="results-return"||w.operation==="results-reconcile";
 const needsResults=isNatural&&w.mode==="mutate";
 if(!admissionKeys(raw,needsResults?["ok","disposition","receipt","results"]:["ok","disposition","receipt"])||(w.mode==="mutate"&&raw.disposition!=="active"))return null;
 const r=raw.receipt,m=r.match;
 if(!admissionKeys(r,["operation","requestId","revision","generation","version","role","incarnation","phase","match"])||r.operation!==w.operation||r.requestId!==w.requestId||!activeInt(r.revision,1)||(r.revision!==w.revision&&r.revision!==w.revision+1)||r.generation!==(w.operation==="start-preload"?w.generation+1:w.generation)||!activeInt(r.generation,0)||r.version!==w.version||r.role!==w.role||r.incarnation!==w.incarnation)return null;
 if(r.phase==="waiting"){
  if(m!==null||r.revision!==w.revision+1||w.operation==="results-report"||!(isNatural||w.operation==="cancel-preload"||w.operation==="leave-preload"))return null;
 }else{
  if(w.operation==="cancel-preload"||w.operation==="leave-preload")return null;
  if(r.phase!=="preloading"&&r.phase!=="countdown"&&r.phase!=="playing"||!admissionObject(m)||!admissionKeys(m,["matchId","roomRevision","startRevision","epochMs"])||!activeUuid(m.matchId)||!activeInt(m.roomRevision,1)||m.startRevision!==r.generation||(r.phase==="preloading"?m.epochMs!==null:!activeInt(m.epochMs,1,Number.MAX_SAFE_INTEGER)))return null;
  if(w.operation==="start-preload"){
   if(r.phase!=="preloading"||m.roomRevision!==w.revision||r.revision!==w.revision+1)return null;
  }else{
   if(!w.match||m.matchId!==w.match.matchId||m.roomRevision!==w.match.roomRevision||m.startRevision!==w.match.startRevision)return null;
   if(w.operation==="issue-countdown"){if(r.phase!=="countdown"||w.match.epochMs!==null||r.revision!==w.revision+1)return null;}
   else if(m.epochMs!==w.match.epochMs)return null;
   if(w.operation==="enter-playing"&&r.phase!=="playing"||isNatural&&r.phase!=="playing"||["loaded","preload-loading","preload-failed"].includes(w.operation)&&r.phase!=="preloading")return null;
  }
 }
 if(!needsResults)return {ok:true,disposition:raw.disposition,receipt:r};
 if(!w.match||w.match.epochMs===null)return null;
 const parsed=parseResultsReturnResponse(raw.results,{roomId:w.roomId,actorParticipantId:actor.participantId,matchId:w.match.matchId,startRevision:w.match.startRevision,epochMs:w.match.epochMs});
 if(!parsed||parsed.state.incarnation!==w.incarnation||parsed.state.snapshotRevision!==r.revision||parsed.snapshot.status!==r.phase)return null;
 // Fallback reconciliation is a poll: canonical own state may remain pending/reported.
 if(w.operation==="results-report"&&parsed.state.phase!=="reported"&&parsed.state.phase!=="returned"||w.operation==="results-return"&&parsed.state.phase!=="returned")return null;
 return {ok:true,disposition:raw.disposition,receipt:r,results:{ok:true,...parsed}};
}
async function performMountedActiveControl(request:NextRequest,raw:unknown){
 if(!MOUNTED_ACTIVE_ROUTE_RELEASED||!mountedControlEnabled()||!MOUNTED_ACTIVE_CONTROL_RELEASED)return jsonError("Mounted activity unavailable.",404,{code:"disabled"});
 const w=parseActiveControlOriginal(raw,parseUnmarkedStartManifestDraft);
 if(!w||!activeInt(w.revision,1)||!activeInt(w.generation,0)||!activeInt(w.version,0))return jsonError("Invalid mounted active control.",400,{code:"invalid-request"});
 if(w.bossProtocol===BOSS_ROOM_PROTOCOL&&w.mode==="mutate"&&w.operation==="start-preload"&&!bossOnlineServerEnabled())return jsonError("Boss START unavailable.",409,{code:"unsupported-operation"});
 let actor:RoomActor|null;try{actor=await resolveRoomActor(request)}catch{return jsonError("Room identity unavailable.",503,{code:"storage-unavailable"})}
 if(!actor?.account)return jsonError("Verified account required.",403,{code:"forbidden"});
 const respond=(r:NextResponse)=>propagateSession(r,actor.account);
 const scope=verifiedWaitingSession(actor);
 if(!scope||scope.sessionScope!==w.sessionScope)return respond(jsonError("Mounted scope unavailable.",403,{code:"forbidden"}));
 const config=getServerStorageConfig();if(!config)return respond(jsonError("Mounted outcome unknown.",503,{code:"storage-unavailable"}));
 try{
 let payload:Record<string,unknown>|null=null;
 const kind=dispatchKind(w);
 if(kind==="existing-room-transition"){
  const row=await readRoom(w.roomId);
  if(!row||row.room_id!==w.roomId||row.revision!==w.revision||!parsePublicRoomSnapshot(row.snapshot)||(row.snapshot.modeId===BOSS_ROOM_MODE)!==(w.bossProtocol===BOSS_ROOM_PROTOCOL)||!row.snapshot.participants.some(p=>p.participantId===actor.participantId&&p.kind==="human"&&p.role===w.role))return respond(jsonError("Mounted fence unavailable.",409,{code:"match-locked"}));
  const body=buildMountedActiveBody(w,actor);if(!body)return respond(jsonError("Mounted control unavailable.",409,{code:"invalid-transition"}));
  let gate:Qg36RoomGate|undefined;
  if(w.operation==="start-preload"){gate=await readQg36Gate(w.roomId,actor.participantId);if(!gate.enrolled)return respond(jsonError("Room not enrolled.",409,{code:"not-enrolled"}));}
  let next=mutateRoom(row,body,request.nextUrl.hostname,gate);
  // Same reviewed server-only policy and metadata adapter as canonical START; both release gates remain false.
  if(SCORING_V2_SERVER_IMPLEMENTATION_RELEASED&&body.action==="start-preload"&&gate?.enrolled===true){
   const policy=await readDm44ScoringPolicy(row.room_id,actor.participantId,row.revision);
   const metadata=policy===null?null:await readExactReviewedScoringMetadata(policy);
   next=stampReviewedScoringAtStart(next,policy,metadata);
  }
  // Same LOADED capability fence; V1 marker absent, canonical V2 exact actual client marker only.
  const scoringAck=body.action==="loaded"&&row.snapshot.matchStart
    ? scoringLoadedFence(row.snapshot.matchStart,actor.participantId,body.ack.content.scoringVersion)??undefined:undefined;
  const progressionFreeze=DM22_FREEZE_IMPLEMENTATION_RELEASED&&body.action==="start-preload"&&gate?.enrolled===true&&process.env.DM22_PROGRESSION_FREEZE_ENABLED==="1";
  if(progressionFreeze){try{next=await enrichFrozenAccountLevels(next,readDm22AccountLevel);}catch{return respond(jsonError("Mounted outcome unknown.",503,{code:"storage-unavailable"}));}}
  if(!parsePublicRoomSnapshot(next)||(next.revision!==w.revision&&next.revision!==w.revision+1))return respond(jsonError("Mounted transition unavailable.",409,{code:"invalid-transition"}));
  payload={snapshot:next,...(progressionFreeze?{progressionFreeze:true}:{}),...(scoringAck===undefined?{}:{scoringAck})};
 }
 // Existing natural QG36 result operation is built internally by SQL; no
 // client score/END payload. Unknown reconcile is always read-only same original.
 const response=await fetch(config.url+"/rest/v1/rpc/"+(w.bossProtocol===BOSS_ROOM_PROTOCOL?"qg36_boss_mounted_active_v1":"qg36_mounted_active_v1"),{method:"POST",cache:"no-store",headers:storageHeaders(config.key),body:JSON.stringify({p_room:w.roomId,p_actor:actor.participantId,p_user:scope.userId,p_session:scope.sessionId,p_inc:w.incarnation,p_entry:w.entryOperationId,p_role:w.role,p_request:w.requestId,p_operation:w.operation,p_mode:w.mode,p_revision:w.revision,p_generation:w.generation,p_version:w.version,p_match:w.match,p_intent:w.intent,p_payload:payload})});
 if(!response.ok)return respond(jsonError("Mounted outcome unknown.",503,{code:"storage-unavailable"}));
 const result:unknown=await response.json();
 // Only exact own LOADED or obsolete issue-countdown lookup may request a separate read-only P2 witness.
 // Phase reads bind session/frozen membership but do NOT attest lease expiry.
 if(w.mode==="reconcile"&&(w.operation==="loaded"||w.operation==="issue-countdown")&&w.match){
  const absent=admissionObject(result)&&admissionKeys(result,["ok","code"])&&result.ok===false&&result.code==="receipt-unknown";
  const receipt=absent?null:parseMountedActiveReply(result,w,actor);
  if(!absent&&!receipt)return respond(jsonError("Mounted outcome unknown.",503,{code:"storage-unavailable"}));
  const phaseResponse=await fetch(config.url+"/rest/v1/rpc/qg36_mounted_phase_v1",{method:"POST",cache:"no-store",headers:storageHeaders(config.key),body:JSON.stringify({p_room:w.roomId,p_actor:actor.participantId,p_user:scope.userId,p_session:scope.sessionId,p_inc:w.incarnation,p_entry:w.entryOperationId})});
  if(!phaseResponse.ok)return respond(jsonError("Mounted outcome unknown.",503,{code:"storage-unavailable"}));
  const phase:unknown=await phaseResponse.json();
  if(!admissionObject(phase)||!admissionKeys(phase,["ok","proof"])||phase.ok!==true||!admissionObject(phase.proof))return respond(jsonError("Mounted recovery unavailable.",409,{code:"match-locked"}));
  const p=phase.proof,m=p.match;
  if(p.roomId!==w.roomId||p.incarnation!==w.incarnation||p.entryOperationId!==w.entryOperationId||p.role!==w.role||p.generation!==w.generation||p.version!==w.version
    ||!activeInt(p.revision,1)||!(absent?p.revision>w.revision:p.revision>=Number(receipt?.receipt.revision))
    ||!admissionObject(m)||!admissionKeys(m,["matchId","roomRevision","startRevision","epochMs"])||m.matchId!==w.match.matchId||m.roomRevision!==w.match.roomRevision||m.startRevision!==w.match.startRevision||w.match.epochMs!==null)
    return respond(jsonError("Mounted recovery unavailable.",409,{code:"match-locked"}));
   // Countdown is a single immutable CAS. A losing original cannot commit
   // after the same frozen match advanced. This is convergence, not a receipt.
   const advanced=p.phase==="countdown"||p.phase==="playing";
   if(w.operation==="issue-countdown"){
    const committed=receipt?.receipt;
    if(!advanced||p.allLoaded!==true||!activeInt(m.epochMs,1,Number.MAX_SAFE_INTEGER)
      ||p.revision<w.revision+(p.phase==="playing"?2:1)
      ||!admissionObject(p.loadedContent)||!admissionKeys(w.intent,[])
      ||(committed&&(!admissionObject(committed.match)||committed.match.epochMs!==m.epochMs
        ||committed.phase!=="countdown"||p.revision<Number(committed.revision)+(p.phase==="playing"?1:0))))
      return respond(jsonError("Mounted recovery unavailable.",409,{code:"match-locked"}));
   // The missing-original LOADED branch remains preloading-only.
   }else if(advanced){
   const c=w.intent.content,f=p.loadedContent;
   const keys=["manifestVersion","audioVersion","audioHash","chartVersion","chartHash","gameplayConfigVersion","gameplayConfigHash","characterRuntimeVersion","animationReleaseVersion","animationReleaseHash","scoringVersion"];
   if(absent||!receipt||p.allLoaded!==true||!activeInt(m.epochMs,1,Number.MAX_SAFE_INTEGER)
     ||p.revision<Number(receipt.receipt.revision)+(p.phase==="playing"?2:1)
     ||!admissionObject(c)||!admissionObject(f)||!keys.every(k=>c[k]===f[k]))
    return respond(jsonError("Mounted recovery unavailable.",409,{code:"match-locked"}));
  }else if(p.phase!=="preloading"||m.epochMs!==null)
    return respond(jsonError("Mounted recovery unavailable.",409,{code:"match-locked"}));
  // Existing RPC mode read cannot refresh leases, abandon matches, or write.
  // Exact revision ties the live-eligibility witness to the subsequent client phase read.
  const eligibleResponse=await fetch(config.url+"/rest/v1/rpc/qg36_p2_eligibility_v1",{method:"POST",cache:"no-store",headers:storageHeaders(config.key),body:JSON.stringify({p_room:w.roomId,p_actor:actor.participantId,p_user:scope.userId,p_session:scope.sessionId,p_inc:w.incarnation,p_entry:w.entryOperationId,p_role:w.role,p_revision:p.revision,p_generation:w.generation,p_version:w.version,p_match:w.match.matchId,p_epoch:m.epochMs,p_mode:"read"})});
  if(!eligibleResponse.ok)return respond(jsonError("Mounted recovery unavailable.",409,{code:"match-locked"}));
  const eligibility:unknown=await eligibleResponse.json();
  if(parseHeartbeatDisposition(eligibility)!=="eligible")return respond(jsonError("Mounted recovery unavailable.",409,{code:"match-locked"}));
  const {roomId,incarnation,entryOperationId,revision,generation,version,role,requestId,operation,match,intent}=w;
  const bossFields=w.bossProtocol?{bossProtocol:w.bossProtocol}:{};
  const outcome=absent?{ok:false,code:"receipt-unknown",sessionScope:scope.sessionScope,original:{roomId,incarnation,entryOperationId,revision,generation,version,role,requestId,operation,match,intent,...bossFields}}:{...receipt,sessionScope:scope.sessionScope,...bossFields};
  return respond(NextResponse.json({outcome,eligibilityRevision:p.revision},{headers:{"Cache-Control":"no-store, max-age=0"}}));
 }
 if(admissionObject(result)&&result.ok===false&&admissionKeys(result,["ok","code"])){
  // Only the authenticated locked RPC's exact missing-original outcome for
  // a natural read-only reconciliation is definitive. This is not a receipt.
  if(result.code==="receipt-unknown"&&w.mode==="reconcile"&&w.operation.startsWith("results-")&&w.match){
   const {roomId,incarnation,entryOperationId,revision,generation,version,role,requestId,operation,match}=w;
   return respond(NextResponse.json({ok:false,code:"receipt-unknown",sessionScope:scope.sessionScope,original:{roomId,incarnation,entryOperationId,revision,generation,version,role,requestId,operation,match,...(w.bossProtocol?{bossProtocol:w.bossProtocol}:{})}},{headers:{"Cache-Control":"no-store, max-age=0"}}));
  }
  const code=typeof result.code==="string"&&["invalid-request","not-found","not-enrolled","membership-required","forbidden","match-locked","invalid-transition","conflict","unsupported-operation","stale-match","too-early","report-required","request-conflict","revision-conflict","missing-reviewed-media"].includes(result.code)?result.code:"storage-unavailable";
  return respond(jsonError("Mounted outcome unavailable.",code==="not-found"?404:code==="membership-required"||code==="forbidden"?403:code==="invalid-request"?400:code==="storage-unavailable"?503:409,{code}));
 }
 const parsed=parseMountedActiveReply(result,w,actor);
 return parsed?respond(NextResponse.json({...parsed,sessionScope:scope.sessionScope,...(w.bossProtocol?{bossProtocol:w.bossProtocol}:{})},{headers:{"Cache-Control":"no-store, max-age=0"}})):respond(jsonError("Mounted outcome unknown.",503,{code:"storage-unavailable"}));
 }catch{return respond(jsonError("Mounted outcome unknown.",503,{code:"storage-unavailable"}))}
}

// LOCAL P2 signed active heartbeat; sole exact mount lease, never Presence/ACK.
async function performMountedEligibilityHeartbeat(request:NextRequest,raw:unknown){
 if(!P2_ELIGIBILITY_HEARTBEAT_RELEASED||!MOUNTED_ACTIVE_ROUTE_RELEASED||!mountedControlEnabled()||!MOUNTED_ACTIVE_CONTROL_RELEASED)return jsonError("Eligibility heartbeat unavailable.",404,{code:"disabled"});
 const w=parseEligibilityHeartbeat(raw);if(!w)return jsonError("Invalid eligibility heartbeat.",400,{code:"invalid-request"});
 let actor:RoomActor|null;try{actor=await resolveRoomActor(request)}catch{return jsonError("Room identity unavailable.",503,{code:"storage-unavailable"})}
 if(!actor?.account)return jsonError("Verified account required.",403,{code:"forbidden"});
 const respond=(r:NextResponse)=>propagateSession(r,actor.account);
 const scope=verifiedWaitingSession(actor);const payload=scope&&eligibilityHeartbeatRPC(w,{participantId:actor.participantId,userId:scope.userId,sessionId:scope.sessionId,sessionScope:scope.sessionScope});
 if(!payload)return respond(jsonError("Mounted scope unavailable.",403,{code:"forbidden"}));
 const config=getServerStorageConfig();if(!config)return respond(jsonError("Eligibility outcome unknown.",503,{code:"storage-unavailable"}));
 try{
  const response=await fetch(config.url+"/rest/v1/rpc/qg36_p2_eligibility_v1",{method:"POST",cache:"no-store",headers:storageHeaders(config.key),body:JSON.stringify(payload)});
  if(!response.ok)return respond(jsonError("Eligibility outcome unknown.",503,{code:"storage-unavailable"}));
  const result:unknown=await response.json();
  const disposition=parseHeartbeatDisposition(result);
  if(disposition)return respond(NextResponse.json({ok:true,disposition},{headers:{"Cache-Control":"no-store, max-age=0"}}));
  if(admissionObject(result)&&result.ok===false&&admissionKeys(result,["ok","code"])){
   const code=typeof result.code==="string"&&["disabled","untracked","not-found","forbidden","membership-required","match-locked","unknown-eligibility","expired","invalid-request"].includes(result.code)?result.code:"storage-unavailable";
   return respond(jsonError("Eligibility unavailable.",code==="disabled"||code==="untracked"||code==="not-found"?404:code==="forbidden"||code==="membership-required"?403:code==="invalid-request"?400:code==="storage-unavailable"?503:409,{code}));
  }
  return respond(jsonError("Eligibility outcome unknown.",503,{code:"storage-unavailable"}));
 }catch{return respond(jsonError("Eligibility outcome unknown.",503,{code:"storage-unavailable"}))}
}

// P1b optional read, default OFF; no general authority or mutation fallback.
async function performWaitingReviewedAudio(request:NextRequest,raw:unknown){
 const unavailable=()=>jsonError("Waiting preparation unavailable.",404);
 if(!WAITING_REVIEWED_AUDIO_TEST_PREVIEW||process.env.DANCEUP_WAITING_REVIEWED_AUDIO_ENABLED!=="1"||!mountedControlEnabled())return unavailable();
 const w=parseWaitingReviewedAudioRead(raw);if(!w||request.signal.aborted)return unavailable();
 const controller=new AbortController();
 const cancel=()=>controller.abort();
 request.signal.addEventListener("abort",cancel,{once:true});
 const timer=setTimeout(cancel,750);
 try{
  // Access-only verification: optional preparation never refreshes tokens,
  // writes cookies, or falls back to an anonymous actor.
  const account=await resolveCurrentAccountSession(request,controller.signal);
  if(!account||controller.signal.aborted)return unavailable();
  const actor:RoomActor={participantId:"player-"+account.user.id,account};
  const scope=verifiedWaitingSession(actor);
  const payload=scope&&waitingReviewedAudioRpcArgs(w,{actorId:actor.participantId,...scope});
  const config=getServerStorageConfig();
  if(!payload||!scope||!config||controller.signal.aborted)return unavailable();
  const response=await fetch(config.url+"/rest/v1/rpc/qg36_waiting_reviewed_audio_v1",{method:"POST",cache:"no-store",
   headers:storageHeaders(config.key),body:JSON.stringify(payload),signal:controller.signal});
  if(!response.ok||controller.signal.aborted){if(response.body)try{await response.body.cancel();}catch{}return unavailable();}
  const parsed=parseWaitingReviewedAudioResponse(await response.json(),w,actor.participantId);
  if(!parsed||controller.signal.aborted)return unavailable();
  return NextResponse.json({...parsed,sessionScope:scope.sessionScope},{headers:{"Cache-Control":"no-store, max-age=0"}});
 }catch{return unavailable();}
 finally{clearTimeout(timer);request.signal.removeEventListener("abort",cancel);}
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return jsonError("Invalid request origin.", 403);

  let body: RoomMutationBody | null = null;
  try {
    const raw: unknown = await request.json();
    if (admissionObject(raw) && raw.action === "waiting-reviewed-audio") return performWaitingReviewedAudio(request,raw);
    if (admissionObject(raw) && raw.action === "mounted-eligibility-heartbeat") return performMountedEligibilityHeartbeat(request,raw);
    if (admissionObject(raw) && raw.action === "waiting-admission-scope") return performWaitingAdmissionScope(request,raw);
    if (admissionObject(raw) && raw.action === "waiting-admission") return performWaitingAdmission(request, raw);
    if (admissionObject(raw) && raw.action === "mounted-control" && isMountedActiveOperation(raw.operation)) return performMountedActiveControl(request,raw);
    if (admissionObject(raw) && raw.action === "mounted-control") return performMountedControl(request, raw);
    body = parseBody(raw);
  } catch {
    return jsonError("Invalid JSON body.", 400);
  }
  if (!body) return jsonError("Invalid room mutation payload.", 400);
  if (body.action === "bootstrap") return jsonError("Legacy public QA bootstrap is disabled.", 403);
  const claimed = claimedRoomActor(body);
  if (!claimed) return jsonError("Invalid room mutation actor.", 400);

  let actor: RoomActor | null;
  try { actor = await resolveRoomActor(request); }
  catch { return jsonError("Room identity unavailable.", 503); }
  if (!actor) return jsonError("Verified room session required.", 401);
  const respond = (response: NextResponse) => propagateSession(response, actor.account);
  if (actor.participantId !== claimed) return respond(jsonError("Room actor does not match session.", 403));
  if (!getSupabaseServerConfig()) return respond(jsonError("Server room storage configuration unavailable.", 503));
  // Entry account avatars come from the authenticated user's stored profile,
  // not a client-supplied rig/name/outfit. Guests remain catalog validated.
  if (actor.account && (body.action === "create" || body.action === "join")) {
    const error = await verifyEntryAccountProfile(body, actor);
    if (error) return respond(error);
  }
  return respond(await performAuthorizedMutation(request, body, actor));
}

async function performAuthorizedMutation(request: NextRequest, body: RoomMutationBody, actor: RoomActor) {
  try {
    if (isResultsReturnRequest(body)) {
      return await performResultsReturn(body, actor);
    }
    if (body.action === "create") {
      return NextResponse.json({ ok: true, snapshot: await createEntryRoom(body) }, {
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    }
    if (body.action === "bootstrap") return jsonError("Legacy public QA bootstrap is disabled.", 403);
    if (body.action === "heartbeat") {
      const active = await touchMvpRoom(body.roomId, body.actorParticipantId);
      return NextResponse.json({ ok: true, active }, {
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    }
    // Lease-only heartbeat remains the existing path. All other gated
    // writes query enrollment before touching legacy handoff/CAS. Unknown
    // storage is fail-closed, not interpreted as a legacy room.
    const gate = qg36Enabled() ? await readQg36Gate(body.roomId, actor.participantId) : undefined;
    if (gate?.enrolled && (body.action === "host-leave" || body.action === "recover-host"
      || body.action === "close" || body.action === "transfer-host")) {
      return qg36Failure("match-locked");
    }
    if (body.action === "host-leave"
      || body.action === "recover-host"
      || body.action === "close") {
      if (!Number.isInteger(body.expectedRevision) || body.expectedRevision < 1) {
        return jsonError("Invalid host transfer revision.", 400);
      }
      const results = await callRoomRpc<CompareAndSwapRow & {
        closed: boolean;
        reason: string;
      }>("handoff_mvp_room_host", {
        p_room_id: body.roomId,
        p_expected_revision: body.expectedRevision,
        p_actor_participant_id: body.actorParticipantId,
        p_disconnect: body.action === "recover-host",
      });
      const result = results[0];
      if (!result) return jsonError("Room not found.", 404);
      if (!result.applied && result.reason === "revision-conflict") {
        return jsonConflict(result.snapshot);
      }
      return NextResponse.json({
        ok: true,
        transferred: Boolean(result.applied && !result.closed),
        closed: Boolean(result.applied && result.closed),
        reason: result.reason,
        snapshot: result.applied && result.closed ? null : result.snapshot,
      }, {
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    }

    if (body.action === "transfer-host") {
      if (!Number.isInteger(body.expectedRevision) || body.expectedRevision < 1
        || !body.actorParticipantId?.trim() || !body.targetParticipantId?.trim()) {
        return jsonError("Invalid Host transfer details.", 400);
      }
      const rows = await callRoomRpc<CompareAndSwapRow & { reason: string }>(
        "transfer_mvp_room_host", {
          p_room_id: body.roomId,
          p_expected_revision: body.expectedRevision,
          p_actor_participant_id: body.actorParticipantId,
          p_target_participant_id: body.targetParticipantId,
        },
      );
      const result = rows[0];
      if (!result) return jsonError("Room not found.", 404);
      if (!result.applied) {
        if (result.reason === "revision-conflict") return jsonConflict(result.snapshot);
        return jsonError(`Host transfer refused: ${result.reason}.`, 409);
      }
      if (!isCanonicalRoomSnapshot(result.snapshot)
        || result.snapshot.revision !== body.expectedRevision + 1
        || result.snapshot.hostParticipantId !== body.targetParticipantId) {
        return jsonError("Host transfer returned an invalid snapshot.", 500);
      }
      return NextResponse.json({
        ok: true, transferred: true, snapshot: result.snapshot,
      }, { headers: { "Cache-Control": "no-store, max-age=0" } });
    }

    const current = await readRoom(body.roomId);
    if (!current) return jsonError("Room not found.", 404);
    if (body.action !== "join" && !current.snapshot.participants.some(member =>
      member.kind === "human" && member.participantId === actor.participantId)) {
      return jsonError("Room membership required.", 403);
    }

    if (gate?.enrolled && (!parsePublicRoomSnapshot(current.snapshot)
      || current.room_id !== body.roomId || current.snapshot.revision !== current.revision)) {
      throw new Qg36DomainError("storage-unavailable");
    }
    // Ordinary legacy route stays V1 even if mounted release policy is enabled.
    const next = mutateRoom(current, body, request.nextUrl.hostname, gate);
    // Enrolled duplicate/no-op join or Ready still goes through the
    // authoritative membership/incarnation check. No split private/public write.
    if (gate?.enrolled) {
      if (next.roomId !== current.room_id || (next.revision !== current.revision && next.revision !== current.revision + 1)
        || !parsePublicRoomSnapshot(next)) throw new Qg36DomainError("invalid-transition");
      const result = await applyQg36Room(current.room_id, actor.participantId, body.action, current.revision, next);
      const saved = parsePublicRoomSnapshot(result.snapshot);
      if (!result.ok) {
        const code = safeQg36Code(result.code);
        if (code === "revision-conflict" && saved?.roomId === current.room_id) return jsonConflict(saved);
        return qg36Failure(code);
      }
      if (!saved || saved.roomId !== current.room_id || saved.revision !== next.revision
        || saved.status !== next.status || saved.hostParticipantId !== next.hostParticipantId
        || !exactPublicSnapshot(next, saved)) throw new Qg36DomainError("storage-unavailable");
      return NextResponse.json({ ok: true, snapshot: saved }, { headers: { "Cache-Control": "no-store, max-age=0" } });
    }
    if (next === current.snapshot || next.revision === current.revision) {
      return NextResponse.json({ ok: true, snapshot: current.snapshot }, {
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    }

    if (next.roomId !== current.room_id || next.revision !== current.revision + 1 || !isCanonicalRoomSnapshot(next)) {
      throw new Error("Server mutation produced an invalid room snapshot.");
    }

    const result = await compareAndSwapRoom(current, next);
    if (!result.row) {
      return jsonError("Room disappeared during update.", 404);
    }
    if (!result.applied) {
      return jsonConflict(result.row.snapshot);
    }

    return NextResponse.json({ ok: true, snapshot: result.row.snapshot }, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    if (error instanceof Qg36DomainError) return qg36Failure(error.code);
    const current = (error as Error & { current?: RoomState }).current;
    if (error instanceof Error && error.message === "ROOM_REVISION_CONFLICT" && current) {
      return jsonConflict(current);
    }
    // For the enabled private path, never expose provider errors or scoped actor details.
    if (qg36Enabled()) return qg36Failure(error instanceof RoomStorageUnavailable ? "storage-unavailable" : "invalid-transition");
    return jsonError(error instanceof Error ? error.message : "Room mutation failed.", error instanceof RoomStorageUnavailable ? 503 : 400);
  }
}
