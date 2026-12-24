import { NextRequest, NextResponse } from "next/server";
import { isSameOrigin, propagateSession, supabaseRequest } from "../../../../lib/account-auth";
import { claimedRoomActor, resolveRoomActor, type RoomActor } from "../../../../lib/room-actor-session";
import { getServerStorageConfig, storageHeaders } from "../../../../lib/server-storage";
import type { CharacterCreationProfileV1 } from "../../../../components/character/character-profile";
import {
  addParticipant,
  createRoomState,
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
  cancelLobbyPreloadBeforeEpoch,
  markLobbyParticipantLoadFailed,
  markLobbyParticipantLoading,
} from "../../../../multiplayer/lobby-start-handoff";
import type { MatchLoadedAck } from "../../../../multiplayer/match-start-protocol";
import { isCanonicalRoomSnapshot } from "../../../../multiplayer/room-sync";
import type { HumanGuestParticipant, MatchManifest, RoomSlotIndex, RoomState } from "../../../../multiplayer/types";
import { getCharacterCatalogEntry, isCharacterAssetId } from "../../../../components/character/character-catalog";
import { DEFAULT_STAGE_ID } from "../../../../components/stage/stage-catalog";
import { getRoomStagePresentation } from "../../../../components/multiplayer/stage-picker-thumbnails";
import { parseM3LobbyAppearance } from "../../../../components/character/m3-lobby-appearance";
import { assertM3Stage3dServerStartGate } from "../../../../components/character/m3-stage3d-qa-gate";
import { WAITING_ROOM_MAX_PLAYERS, type HumanHostParticipant } from "../../../../multiplayer/types";

export const dynamic = "force-dynamic";

type StoredRoomRow = {
  room_id: string;
  revision: number;
  snapshot: RoomState;
};

type CompareAndSwapRow = StoredRoomRow & {
  applied: boolean;
};

type RoomMutationBody =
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

function mutateRoom(row: StoredRoomRow, body: Exclude<RoomMutationBody, { action: "bootstrap" | "create" | "close" | "host-leave" | "recover-host" | "transfer-host" | "heartbeat" }>, requestHostname: string) {
  assertExpectedRevision(row, body.expectedRevision);
  const room = row.snapshot;
  if (!isCanonicalRoomSnapshot(room)) throw new Error("Stored room snapshot is invalid.");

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
      // Validate frozen runtime version and canonical wardrobe, independent
      // of room-page URL flags. Ordinary START/CAS remains authoritative.
      assertM3Stage3dServerStartGate(requestHostname, room, body.manifest);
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
async function createEntryRoom(body: Extract<RoomMutationBody, { action: "create" }>) {
  const participantId = body.participantId.trim();
  const name = body.displayName.trim();
  const title = body.roomName.trim();
  // The browser may preview future modes, but a canonical MVP room must never
  // advertise unsupported gameplay or freeze an experimental MatchManifest.
  const modeId = body.modeId ?? "solo-easy-battle";
  if (modeId !== "solo-easy-battle") {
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
  for (let attempt = 0; attempt < 3; attempt++) {
    const roomId = "mvp-" + crypto.randomUUID().slice(0, 12);
    const room = createRoomState({
      roomId, roomName: title, host,
      maxPlayers: WAITING_ROOM_MAX_PLAYERS,
      modeId, selectedSongId: "aloha",
      // Entry Create offers no stage field. Persist the catalog default once;
      // subsequent selections remain the Host's revision-checked action.
      selectedStageId: DEFAULT_STAGE_ID,
    });
    if (!isCanonicalRoomSnapshot(room)) throw new Error("Invalid entry room state.");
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

export async function GET(request: NextRequest) {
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

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return jsonError("Invalid request origin.", 403);

  let body: RoomMutationBody | null = null;
  try {
    body = parseBody(await request.json());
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
    try {
      const response = await supabaseRequest("/rest/v1/player_characters?select=profile&user_id=eq."
        + encodeURIComponent(actor.account.user.id) + "&limit=1", { method: "GET" }, actor.account.accessToken);
      if (!response.ok) return respond(jsonError("Account profile unavailable.", 503));
      const rows = await response.json() as { profile: CharacterCreationProfileV1 }[];
      const profile = rows[0]?.profile;
      if (!profile) return respond(jsonError("Account character required.", 403));
      const look = parseM3LobbyAppearance(profile.characterAssetId, profile);
      if (!look || body.characterAssetId !== profile.characterAssetId || body.displayName !== profile.name
        || JSON.stringify(parseM3LobbyAppearance(profile.characterAssetId, body.m3Appearance)) !== JSON.stringify(look)) {
        return respond(jsonError("Room character does not match saved account profile.", 403));
      }
      if (body.action === "join") body.characterId = profile.characterAssetId;
    } catch { return respond(jsonError("Account profile unavailable.", 503)); }
  }
  return respond(await performAuthorizedMutation(request, body, actor));
}

async function performAuthorizedMutation(request: NextRequest, body: RoomMutationBody, actor: RoomActor) {
  try {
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

    const next = mutateRoom(current, body, request.nextUrl.hostname);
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
    const current = (error as Error & { current?: RoomState }).current;
    if (error instanceof Error && error.message === "ROOM_REVISION_CONFLICT" && current) {
      return jsonConflict(current);
    }
    return jsonError(error instanceof Error ? error.message : "Room mutation failed.", error instanceof RoomStorageUnavailable ? 503 : 400);
  }
}
