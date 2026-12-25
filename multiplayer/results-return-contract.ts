import { isStrictCanonicalRoomSnapshot } from "./room-sync";
import { isReviewedAudioIdentity, type ReviewedAudioIdentity, type RoomState } from "./types";
import { parseAccountLevel } from "./progression-contract";
import { accountIdFromParticipant } from "./progression-frozen";
export type { ReviewedAudioIdentity } from "./types";

export type ResultsReturnTuple = { matchId: string; startRevision: number; epochMs: number };
export type ResultsReturnScope = ResultsReturnTuple & { roomId: string; actorParticipantId: string };
// Local natural journey only. Never serialized in a result request.
export type NaturalResultReadScope = ResultsReturnScope & { reviewedAudio: ReviewedAudioIdentity; recovery?: { incarnation:string; reportId:string; returnId:string; reconcileId:string|null } };
// Internal dispatcher-to-journey metadata after definitive compare-clear only.
// Not part of parseResultsReturnResponse or any HTTP request/response wire.
export type NaturalResultReadResponse = {snapshot:RoomState;state:ResultsReturnState;recoveredOriginal?:{operation:"results-report"|"results-return"|"results-reconcile";requestId:string;disposition:"receipt"|"absent"}};
export type ResultsReturnState = ResultsReturnScope & {
  reviewedAudio: ReviewedAudioIdentity;
  incarnation: string;
  phase: "pending" | "reported" | "returned";
  acceptedAtMs: number | null;
  fallbackDeadlineMs: number | null;
  returnedCurrentParticipantIds: string[];
  snapshotRevision: number;
  roomStatus: "playing" | "waiting";
};
export type ResultsReturnProjection = ResultsReturnState;
export type ResultsReturnMutationAction = "results-report" | "results-return" | "results-reconcile";
export type ResultsReturnRequest =
  | (ResultsReturnScope & { action: "results-state" })
  | (ResultsReturnScope & { action: ResultsReturnMutationAction; incarnation: string; requestId: string; expectedRevision: number });
export const RESULTS_RETURN_FALLBACK_MS = 34_000;

type JsonObject = Record<string, unknown>;
const record = (v: unknown): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);
const only = (v: unknown, keys: readonly string[]): v is JsonObject =>
  record(v) && Object.keys(v).every(k => keys.includes(k));
const exact = (v: unknown, keys: readonly string[]): v is JsonObject =>
  only(v, keys) && Object.keys(v).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(v, k));
const nullableString = (v: unknown): boolean => v == null || typeof v === "string";
const allStrings = (v: JsonObject, keys: readonly string[]): boolean => keys.every(k => typeof v[k] === "string");
const allFinite = (v: JsonObject, keys: readonly string[]): boolean => keys.every(k => typeof v[k] === "number" && Number.isFinite(v[k]));
const positiveInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const roomKey = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(v);
const actorKey = (v: unknown): v is string => typeof v === "string" && /^(player|guest)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const scopeKeys = ["roomId", "actorParticipantId", "matchId", "startRevision", "epochMs"] as const;

function hasScope(v: JsonObject): boolean {
  return roomKey(v.roomId) && actorKey(v.actorParticipantId) && uuid(v.matchId)
    && positiveInt(v.startRevision) && positiveInt(v.epochMs);
}

export function isResultsReturnAction(action: unknown): action is ResultsReturnRequest["action"] {
  return action === "results-state" || action === "results-report" || action === "results-return" || action === "results-reconcile";
}

/** Only these fields cross the results boundary. There is no client terminal, score or media authority. */
export function parseResultsReturnRequest(raw: unknown): ResultsReturnRequest | null {
  if (!record(raw) || !isResultsReturnAction(raw.action) || !hasScope(raw)) return null;
  if (raw.action === "results-state") {
    return exact(raw, ["action", ...scopeKeys]) ? raw as unknown as ResultsReturnRequest : null;
  }
  if (!exact(raw, ["action", ...scopeKeys, "incarnation", "requestId", "expectedRevision"])
    || !uuid(raw.incarnation) || !uuid(raw.requestId) || !positiveInt(raw.expectedRevision)) return null;
  return raw as unknown as ResultsReturnRequest;
}

const stateKeys = [...scopeKeys, "reviewedAudio", "incarnation", "phase", "acceptedAtMs", "fallbackDeadlineMs",
  "returnedCurrentParticipantIds", "snapshotRevision", "roomStatus"] as const;

export function parseResultsReturnState(raw: unknown, scope: ResultsReturnScope): ResultsReturnState | null {
  if (!exact(raw, stateKeys) || !hasScope(raw) || !scopeKeys.every(k => raw[k] === scope[k])
    || !isReviewedAudioIdentity(raw.reviewedAudio) || !uuid(raw.incarnation)
    || !positiveInt(raw.snapshotRevision) || !["playing", "waiting"].includes(raw.roomStatus as string)
    || (raw.phase !== "pending" && raw.phase !== "reported" && raw.phase !== "returned")
    || !Array.isArray(raw.returnedCurrentParticipantIds) || raw.returnedCurrentParticipantIds.length > 6
    || !raw.returnedCurrentParticipantIds.every(actorKey)
    || new Set(raw.returnedCurrentParticipantIds).size !== raw.returnedCurrentParticipantIds.length
    || (raw.returnedCurrentParticipantIds.includes(scope.actorParticipantId) !== (raw.phase === "returned"))) return null;

  const earliest = scope.epochMs + raw.reviewedAudio.durationMs;
  if (!Number.isSafeInteger(earliest)) return null;
  if (raw.phase === "pending") {
    if (raw.acceptedAtMs !== null || raw.fallbackDeadlineMs !== null || raw.roomStatus === "waiting") return null;
  } else if (!positiveInt(raw.acceptedAtMs) || raw.acceptedAtMs < earliest
    || !positiveInt(raw.fallbackDeadlineMs) || raw.fallbackDeadlineMs !== raw.acceptedAtMs + RESULTS_RETURN_FALLBACK_MS
    || (raw.roomStatus === "waiting" && raw.phase !== "returned")) return null;

  return raw as unknown as ResultsReturnState;
}

// The RPC returns a known canonical public snapshot, not arbitrary private SQL
// rows. Reject extra properties at every data-object boundary; no private
// receipt/incarnation/peer timestamps can be echoed even on malformed response.
const avatarKeys = ["characterAssetId", "characterId", "outfit", "accessoryIds", "m3Appearance", "petId", "titleId"];
function publicAvatar(value: unknown): boolean {
  return only(value, avatarKeys)
    && typeof value.characterId === "string" && [value.characterAssetId, value.petId, value.titleId].every(nullableString)
    && only(value.outfit, ["hairId", "topId", "bottomId", "shoesId"]) && Object.values(value.outfit).every(nullableString)
    && Array.isArray(value.accessoryIds) && value.accessoryIds.every(v => typeof v === "string")
    && (value.m3Appearance === undefined || (only(value.m3Appearance, ["hairStyle", "hairColor", "skinTone", "m3Outfit"])
      && allStrings(value.m3Appearance, ["hairStyle", "hairColor", "skinTone"])
      && only(value.m3Appearance.m3Outfit, ["top", "bottom"]) && allStrings(value.m3Appearance.m3Outfit, ["top", "bottom"])));
}
function publicParticipant(value: unknown, frozen: boolean): boolean {
  const keys = ["participantId", "displayName", "slotIndex", "kind", "role", "avatar", "botProfile",
    ...(frozen ? ["accountLevel"] : ["readyState", "loadState", "connectionState"])];
  return only(value, keys) && allStrings(value, ["participantId", "displayName", "kind", "role"])
    && (!Object.prototype.hasOwnProperty.call(value, "accountLevel") || (frozen && value.kind === "human"
      && accountIdFromParticipant(value.participantId) !== null && parseAccountLevel(value.accountLevel) !== null))
    && Number.isSafeInteger(value.slotIndex) && nullableString(value.botProfile)
    && (frozen || allStrings(value, ["readyState", "loadState", "connectionState"])) && publicAvatar(value.avatar);
}
function validPublicMatchManifest(manifest: unknown, reviewedAudioValue: unknown):boolean {
  if (!only(manifest, ["manifestVersion","matchId","roomId","roomRevision","participants","content","gameplay"]) || !allStrings(manifest, ["matchId", "roomId"]) || !allFinite(manifest, ["manifestVersion", "roomRevision"])
      || !Array.isArray(manifest.participants) || !manifest.participants.every(p => publicParticipant(p, true))
      || !only(manifest.content, ["songId", "audioVersion", "audioHash", "chartVersion", "chartHash",
        "characterRuntimeVersion", "animationReleaseVersion", "animationReleaseHash"])
      || !allStrings(manifest.content, ["songId", "audioVersion", "audioHash", "chartVersion", "chartHash", "characterRuntimeVersion", "animationReleaseHash"])
      || !allFinite(manifest.content, ["animationReleaseVersion"])
      || !only(manifest.gameplay, ["configVersion", "configHash", "modeId", "seed", "bpmExact", "spaceStartMs",
        "sequenceCounts", "commandLengths", "finishRestTurns", "scoringVersion"])
      || ("scoringVersion" in manifest.gameplay && (!Object.prototype.hasOwnProperty.call(manifest.gameplay,"scoringVersion")||manifest.gameplay.scoringVersion!=="danceup-scoring-v2"||!isReviewedAudioIdentity(reviewedAudioValue)))
      || !allStrings(manifest.gameplay, ["configVersion", "configHash", "modeId"])
      || !allFinite(manifest.gameplay, ["seed", "bpmExact", "spaceStartMs", "finishRestTurns"])
      || !Array.isArray(manifest.gameplay.sequenceCounts) || !manifest.gameplay.sequenceCounts.every(v => typeof v === "number" && Number.isFinite(v))
      || !Array.isArray(manifest.gameplay.commandLengths) || !manifest.gameplay.commandLengths.every(v => typeof v === "number" && Number.isFinite(v))) return false;
  return true;
}
export function parseUnmarkedStartManifestDraft(raw:unknown):boolean {
  return validPublicMatchManifest(raw,undefined)&&record(raw)&&raw.manifestVersion===1&&record(raw.gameplay)&&!("scoringVersion" in raw.gameplay)&&Array.isArray(raw.participants)&&raw.participants.every(p=>record(p)&&!("accountLevel" in p));
}
export function parsePublicRoomSnapshot(raw: unknown): RoomState | null {
  if (!only(raw, ["roomId", "roomName", "status", "hostParticipantId", "maxPlayers", "modeId",
    "selectedSongId", "selectedStageId", "slots", "participants", "matchStart", "revision"])
    || !allStrings(raw, ["roomId", "roomName", "status", "hostParticipantId", "modeId", "selectedStageId"])
    || !nullableString(raw.selectedSongId) || !Number.isSafeInteger(raw.revision) || !Number.isSafeInteger(raw.maxPlayers)
    || !Array.isArray(raw.slots) || !raw.slots.every(s => only(s, ["slotIndex", "state", "participantId"])
      && Number.isSafeInteger(s.slotIndex) && typeof s.state === "string" && nullableString(s.participantId))
    || !Array.isArray(raw.participants) || !raw.participants.every(p => publicParticipant(p, false))) return null;
  if (raw.matchStart != null) {
    if (!only(raw.matchStart, ["protocolVersion", "matchId", "roomRevision", "startRevision", "phase", "safeLeadTimeMs",
      "startAtServerMs", "manifest", "reviewedAudio"])
      || !allStrings(raw.matchStart, ["matchId", "phase"]) || !allFinite(raw.matchStart, ["protocolVersion", "roomRevision", "startRevision", "safeLeadTimeMs"])
      || (raw.matchStart.startAtServerMs != null && !Number.isSafeInteger(raw.matchStart.startAtServerMs))
      || (raw.matchStart.reviewedAudio !== undefined && !isReviewedAudioIdentity(raw.matchStart.reviewedAudio))
      || !only(raw.matchStart.manifest,
      ["manifestVersion", "matchId", "roomId", "roomRevision", "participants", "content", "gameplay"])) return null;
    if (!validPublicMatchManifest(raw.matchStart.manifest, raw.matchStart.reviewedAudio)) return null;
  }
  try {
    const snapshot = raw as unknown as RoomState;
    return isStrictCanonicalRoomSnapshot(snapshot) ? snapshot : null;
  } catch { return null; }
}

export function parseResultsReturnResponse(raw: unknown, scope: ResultsReturnScope): { snapshot: RoomState; state: ResultsReturnState } | null {
  if (!exact(raw, ["ok", "snapshot", "state"]) || raw.ok !== true) return null;
  const snapshot = parsePublicRoomSnapshot(raw.snapshot);
  const state = parseResultsReturnState(raw.state, scope);
  if (!snapshot || !state || snapshot.roomId !== scope.roomId || snapshot.revision !== state.snapshotRevision
    || snapshot.status !== state.roomStatus
    || !snapshot.participants.some(p => p.kind === "human" && p.participantId === scope.actorParticipantId)
    || !state.returnedCurrentParticipantIds.every(id => snapshot.participants.some(p => p.kind === "human" && p.participantId === id))) return null;
  const binding = snapshot.matchStart;
  if (!binding) {
    if (snapshot.status !== "waiting" || state.phase !== "returned") return null;
  } else if (binding.matchId !== scope.matchId || binding.startRevision !== scope.startRevision
    || binding.startAtServerMs !== scope.epochMs || binding.reviewedAudio?.sha256 !== state.reviewedAudio.sha256
    || binding.reviewedAudio?.durationMs !== state.reviewedAudio.durationMs) return null;
  return { snapshot, state };
}
