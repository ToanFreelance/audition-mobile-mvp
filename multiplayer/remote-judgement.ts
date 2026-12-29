import { describeSharedTurn, isSharedPreFinishRestTurn } from "./determinism";
import { turnDurationMs, zoneEntryMs, zoneExitMs } from "../game/solo-easy";
import { isRoomTransportEnvelope } from "./transport";
import type { MatchManifest } from "./types";
import type { MultiplayerGameplayJudgementEvent } from "./gameplay-runtime";

/** Same bounded visual lifetime as the local judgement label, not action admission. */
export const REMOTE_JUDGEMENT_WINDOW_MS = 950;
/** Conservative next authored command-entry admission bound, not predicted peer state. */
export function remoteActionUntilMs(targetSpaceMs:number,bpm:number,durationMs:number,restTurns=0):number {
  return Math.min(durationMs,zoneEntryMs(targetSpaceMs+(1+restTurns)*turnDurationMs(bpm),bpm));
}
const MAX_ABSOLUTE_TURN = 10_000;
export type RemoteJudgementTraceReason = "invalid-input" | "invalid-event" | "ahead" | "cursor" |
  "invalid-judgement" | "invalid-turn" | "authored-mismatch" | "outside-zone" | "action-expired" |
  "exception" | "envelope-scope" | "payload-scope" | "accepted-fresh" | "accepted-label-expired";
type RemoteJudgementTrace = (reason: RemoteJudgementTraceReason) => void;
function emitTrace(trace: RemoteJudgementTrace | undefined, reason: RemoteJudgementTraceReason) {
  try { trace?.(reason); } catch { /* Read-only diagnostic must never affect judgement validation. */ }
}
export type RemoteJudgementCursor = Readonly<{ absoluteTurn: number; atSongTimeMs: number; observedLocalSongTimeMs: number }>;

type JudgementValidation = {
  manifest: MatchManifest; participantId: string; candidate: unknown;
  nowSongTimeMs: number; durationMs: number; previous?: RemoteJudgementCursor; trace?: RemoteJudgementTrace;
};
/** Provisional presentation metadata only. The shared turn and WebAudio remain authoritative. */
export function validatePresentationJudgement(input: JudgementValidation): MultiplayerGameplayJudgementEvent | null {
  const { manifest, participantId, nowSongTimeMs: now, durationMs, previous, trace } = input;
  const reject = (reason: RemoteJudgementTraceReason): null => { emitTrace(trace, reason); return null; };
  if (!manifest.participants.some(p => p.kind === "human" && p.participantId === participantId) ||
      !Number.isFinite(now) || now < 0 || !Number.isFinite(durationMs) || durationMs <= 0 || now > durationMs ||
      !input.candidate || typeof input.candidate !== "object" || Array.isArray(input.candidate)) return reject("invalid-input");
  const event = input.candidate as Partial<MultiplayerGameplayJudgementEvent>;
  const turn = event.absoluteTurn, at = event.atSongTimeMs;
  if (event.matchId !== manifest.matchId || event.roomId !== manifest.roomId || event.participantId !== participantId ||
      typeof turn !== "number" || !Number.isSafeInteger(turn) || turn < 0 || turn > MAX_ABSOLUTE_TURN ||
      typeof at !== "number" || !Number.isFinite(at) || at < 0 || at > durationMs) return reject("invalid-event");
  if (at > now) return reject("ahead");
  if (previous && (now < previous.observedLocalSongTimeMs || turn <= previous.absoluteTurn || at < previous.atSongTimeMs)) return reject("cursor");
  const judgement = event.judgement;
  if (judgement !== "perfect" && judgement !== "great" && judgement !== "cool" && judgement !== "bad" && judgement !== "miss") return reject("invalid-judgement");
  const { bpmExact, spaceStartMs } = manifest.gameplay;
  const turnMs = turnDurationMs(bpmExact);
  if (!Number.isFinite(turnMs) || turnMs <= 0 || !Number.isFinite(spaceStartMs) || spaceStartMs < 0 ||
      turn > Math.max(0, Math.ceil((durationMs-spaceStartMs)/turnMs)+1)) return reject("invalid-turn");
  try {
    const shared = describeSharedTurn(manifest, turn);
    if (shared.roomRest || isSharedPreFinishRestTurn(manifest, turn) ||
        !Number.isFinite(shared.targetSpaceMs) || event.targetSpaceMs !== shared.targetSpaceMs ||
        event.level !== shared.level || event.isFinish !== shared.isFinish || event.commandHash !== shared.commandHash) return reject("authored-mismatch");
    // MISS can be a visible early SPACE or authored expiry. Previous success can
    // reveal this turn as early as the preceding zone entry; hidden/rest only delays it.
    const earliest = judgement === "miss"
      ? Math.max(0, turn === 0 ? shared.targetSpaceMs-turnMs : zoneEntryMs(shared.targetSpaceMs-turnMs,bpmExact))
      : zoneEntryMs(shared.targetSpaceMs,bpmExact);
    if (at < earliest || at > zoneExitMs(shared.targetSpaceMs,bpmExact)) return reject("outside-zone");
    const actionUntil=remoteActionUntilMs(shared.targetSpaceMs,bpmExact,durationMs,shared.isFinish ? manifest.gameplay.finishRestTurns : 0);
    if (!Number.isFinite(actionUntil) || now >= actionUntil) return reject("action-expired");
    emitTrace(trace, now-at >= REMOTE_JUDGEMENT_WINDOW_MS ? "accepted-label-expired" : "accepted-fresh");
    return { matchId: manifest.matchId, roomId: manifest.roomId, participantId, absoluteTurn: turn,
      judgement, atSongTimeMs: at, targetSpaceMs: shared.targetSpaceMs, level: shared.level,
      isFinish: shared.isFinish, commandHash: shared.commandHash };
  } catch { return reject("exception"); }
}

export function acceptRemoteJudgement(input: {
  manifest: MatchManifest; localParticipantId: string; startRevision: number; envelope: unknown;
  nowSongTimeMs: number; durationMs: number; previous?: RemoteJudgementCursor; trace?: RemoteJudgementTrace;
}): MultiplayerGameplayJudgementEvent | null {
  const { manifest, localParticipantId, startRevision, envelope, trace } = input;
  const reject = (reason: RemoteJudgementTraceReason): null => { emitTrace(trace, reason); return null; };
  if (!isRoomTransportEnvelope(envelope) || !Number.isSafeInteger(startRevision) || startRevision < 1 ||
      envelope.roomId !== manifest.roomId || envelope.senderParticipantId === localParticipantId ||
      !manifest.participants.some(p => p.kind === "human" && p.participantId === localParticipantId)) return reject("envelope-scope");
  const payload = envelope.payload;
  if (payload.kind !== "player-judgement" || payload.roomRevision !== manifest.roomRevision ||
      payload.matchId !== manifest.matchId || payload.startRevision !== startRevision) return reject("payload-scope");
  return validatePresentationJudgement({ manifest, participantId: envelope.senderParticipantId,
    candidate: payload.event, nowSongTimeMs: input.nowSongTimeMs, durationMs: input.durationMs, previous: input.previous, trace });
}
