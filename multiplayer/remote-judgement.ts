import { afterFixedGridJudgement, describeSharedTurn, isSharedPreFinishRestTurn } from "./determinism";
import { isGoldenFixedTurnCadence, turnDurationMs, zoneEntryMs, zoneExitMs } from "../game/solo-easy";
import { isRoomTransportEnvelope, type RoomTransportEnvelope } from "./transport";
import { P42_QA_DRIFT_WARNING_MS } from "./shared-clock";
import type { MatchManifest } from "./types";
import type { MultiplayerGameplayJudgementEvent } from "./gameplay-runtime";
import type { Judgement } from "../game/types";

/** Same bounded visual lifetime as the local judgement label, not action admission. */
export const REMOTE_JUDGEMENT_WINDOW_MS = 950;
/** Conservative next authored command-entry admission bound, not predicted peer state. */
export function remoteActionUntilMs(targetSpaceMs:number,bpm:number,durationMs:number,restTurns=0):number {
  return Math.min(durationMs,zoneEntryMs(targetSpaceMs+(1+restTurns)*turnDurationMs(bpm),bpm));
}
const MAX_ABSOLUTE_TURN = 10_000;
export type RemoteJudgementTraceReason = "invalid-input" | "invalid-event" | "ahead" | "cursor" |
  "invalid-judgement" | "invalid-turn" | "authored-mismatch" | "outside-zone" | "action-expired" |
  "exception" | "envelope-scope" | "payload-scope" | "accepted-fresh" | "accepted-label-expired" |
  "queued-ahead" | "queue-expired" | "queue-cleared";
type RemoteJudgementTrace = (reason: RemoteJudgementTraceReason) => void;
function emitTrace(trace: RemoteJudgementTrace | undefined, reason: RemoteJudgementTraceReason) {
  try { trace?.(reason); } catch { /* Read-only diagnostic must never affect judgement validation. */ }
}
export type RemoteJudgementCursor = Readonly<{ absoluteTurn: number; atSongTimeMs: number; observedLocalSongTimeMs: number;
  judgement?: Judgement; perfectStreak?: number;
  /** Plausibility interval only. Neither bound is a value to render. */
  perfectStreakUpperBound?: number; perfectStreakLowerBound?: number }>;

/** Carry a known reset/exact upper bound through legacy or malformed
 * multiplier packets. Missing display evidence must not erase prior facts. */
function previousStreakUpperBound(previous:RemoteJudgementCursor):number|undefined {
  if(!Number.isSafeInteger(previous.absoluteTurn)||previous.absoluteTurn<0||
    previous.absoluteTurn>=Number.MAX_SAFE_INTEGER)return undefined;
  if(previous.judgement&&previous.judgement!=="perfect")return 0;
  let upper=previous.absoluteTurn+1;
  const bound=previous.perfectStreakUpperBound, exact=previous.perfectStreak;
  if(typeof bound==="number"&&Number.isSafeInteger(bound)&&bound>=0&&bound<=upper)upper=bound;
  if(previous.judgement==="perfect"&&typeof exact==="number"&&Number.isSafeInteger(exact)&&exact>=1)
    upper=Math.min(upper,exact);
  return upper;
}

/** Adjacent observed Perfect events imply a lower bound even when their
 * multipliers are absent. A skipped global turn may contain a hidden reset,
 * so the lower bound after a gap is conservative, never an inference. */
function previousStreakLowerBound(previous:RemoteJudgementCursor):number|undefined {
  if(previous.judgement!=="perfect"||!Number.isSafeInteger(previous.absoluteTurn)||previous.absoluteTurn<0||
    previous.absoluteTurn>=Number.MAX_SAFE_INTEGER)return undefined;
  let lower=1;
  const bound=previous.perfectStreakLowerBound,exact=previous.perfectStreak;
  if(typeof bound==="number"&&Number.isSafeInteger(bound)&&bound>=1&&bound<=previous.absoluteTurn+1)lower=bound;
  if(typeof exact==="number"&&Number.isSafeInteger(exact)&&exact>=1&&exact<=previous.absoluteTurn+1)lower=Math.max(lower,exact);
  return lower;
}

/** Called only after exact scoped admission. Retain interval evidence, not
 * an inferred streak; the event's own validated multiplier alone is rendered. */
export function advanceRemoteJudgementCursor(event:MultiplayerGameplayJudgementEvent,now:number,
  previous?:RemoteJudgementCursor):RemoteJudgementCursor {
  let upper=event.absoluteTurn+1,lower=0;
  if(event.judgement!=="perfect")upper=0;
  else{
    lower=1;
    if(previous){
      const gap=event.absoluteTurn-previous.absoluteTurn,priorUpper=previousStreakUpperBound(previous),
        priorLower=previousStreakLowerBound(previous);
      if(Number.isSafeInteger(gap)&&gap>0&&priorUpper!==undefined)upper=Math.min(upper,priorUpper+gap);
      if(gap===1&&priorLower!==undefined)lower=Math.max(lower,priorLower+1);
    }
    if(typeof event.perfectStreak==="number"&&Number.isSafeInteger(event.perfectStreak)&&
      event.perfectStreak>=1){upper=Math.min(upper,event.perfectStreak);lower=Math.max(lower,event.perfectStreak);}
  }
  return {absoluteTurn:event.absoluteTurn,atSongTimeMs:event.atSongTimeMs,observedLocalSongTimeMs:now,
    judgement:event.judgement,perfectStreak:event.perfectStreak,perfectStreakUpperBound:upper,perfectStreakLowerBound:lower};
}

/** A peer value is presentation telemetry, not terminal score authority.
 * Reject impossible/contradictory multipliers; legacy/missing data renders the
 * underlying actual judgement without xN. Never predict from dropped packets. */
export function acceptedPresentationPerfectStreak(judgement:Judgement,value:unknown,turn:number,
  previous?:RemoteJudgementCursor):number|undefined {
  if(judgement!=="perfect")return value===0?0:undefined;
  if(typeof value!=="number"||!Number.isSafeInteger(value)||value<1||!Number.isSafeInteger(turn)||turn<0||value>turn+1)return undefined;
  if(previous){
    const gap=turn-previous.absoluteTurn;
    if(!Number.isSafeInteger(gap)||gap<=0)return undefined;
    const upper=previousStreakUpperBound(previous),lower=previousStreakLowerBound(previous);
    if(upper!==undefined&&value>upper+gap)return undefined;
    if(gap===1&&lower!==undefined&&value<lower+1)return undefined;
    // Across a gap, either some intervening resolved non-Perfect reset the
    // chain (at most gap-1 consecutive successes remain), or it did not
    // (at least the prior lower bound plus this actual Perfect). The middle
    // interval is impossible even if the prior exact multiplier was absent.
    if(gap>1&&lower!==undefined&&value>gap-1&&value<lower+1)return undefined;
    const prior=previous.perfectStreak;
    if(previous.judgement==="perfect"&&typeof prior==="number"&&Number.isSafeInteger(prior)&&prior>=1){
      if(value>prior+gap||(gap===1&&value!==prior+1)||(gap>1&&value>gap-1&&value<prior+1))return undefined;
    }
  }
  return value;
}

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
    let earliest = judgement === "miss"
      ? Math.max(0, turn === 0 ? shared.targetSpaceMs-turnMs : zoneEntryMs(shared.targetSpaceMs-turnMs,bpmExact))
      : zoneEntryMs(shared.targetSpaceMs,bpmExact);
    if (isGoldenFixedTurnCadence(manifest.gameplay)) {
      // On a fixed chart, a command following any shared rest cannot be
      // revealed before that rest's center. A known prior judgement also
      // proves the player's next permitted cursor even if packets were lost.
      if (turn>0) {
        const previousShared=describeSharedTurn(manifest,turn-1);
        if(previousShared.roomRest)earliest=Math.max(earliest,previousShared.targetSpaceMs);
      }
      if (previous?.judgement) {
        const next=afterFixedGridJudgement(manifest,{absoluteTurn:previous.absoluteTurn,
          judgement:previous.judgement,atSongTimeMs:previous.atSongTimeMs});
        if(turn<next.turn)return reject("authored-mismatch");
        if(turn===next.turn)earliest=Math.max(earliest,next.reveal);
      }
    }
    if (at < earliest || at > zoneExitMs(shared.targetSpaceMs,bpmExact)) return reject("outside-zone");
    const actionUntil=remoteActionUntilMs(shared.targetSpaceMs,bpmExact,durationMs,shared.isFinish ? manifest.gameplay.finishRestTurns : 0);
    if (!Number.isFinite(actionUntil) || now >= actionUntil) return reject("action-expired");
    emitTrace(trace, now-at >= REMOTE_JUDGEMENT_WINDOW_MS ? "accepted-label-expired" : "accepted-fresh");
    const perfectStreak=acceptedPresentationPerfectStreak(judgement,event.perfectStreak,turn,previous);
    return { matchId: manifest.matchId, roomId: manifest.roomId, participantId, absoluteTurn: turn,
      judgement, ...(perfectStreak===undefined?{}:{perfectStreak}), atSongTimeMs: at, targetSpaceMs: shared.targetSpaceMs, level: shared.level,
      isFinish: shared.isFinish, commandHash: shared.commandHash };
  } catch { return reject("exception"); }
}

export type RemoteJudgementReceiveInput = {
  manifest: MatchManifest; localParticipantId: string; startRevision: number; envelope: unknown;
  nowSongTimeMs: number; durationMs: number; previous?: RemoteJudgementCursor; trace?: RemoteJudgementTrace;
};
export function acceptRemoteJudgement(input: RemoteJudgementReceiveInput): MultiplayerGameplayJudgementEvent | null {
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

/** A small transport/presentation grace, not a change to the authored action/label windows. */
export const REMOTE_JUDGEMENT_EARLY_HOLD_MS = 250;
export type RemotePresentationClockHealth = "clock-unavailable" | "clock-aligned" |
  "audio-behind-small" | "audio-behind-1s" | "audio-behind-3s" | "audio-behind-over-3s" | "audio-ahead";
/** Observation only: signed scheduled plan's LOCAL monotonic epoch, never Date.now or a replacement clock.
 * Healthy local phase is the existing P4.2 warning band (50ms), not evidence of peer synchronization. */
export function observeRemotePresentationClock(nowSongTimeMs: number, observedMonotonicMs: number,
  localStartMonotonicMs: number | undefined): RemotePresentationClockHealth {
  if (localStartMonotonicMs === undefined || !Number.isFinite(localStartMonotonicMs) || localStartMonotonicMs < 0 ||
      !Number.isFinite(observedMonotonicMs) || observedMonotonicMs < localStartMonotonicMs ||
      !Number.isFinite(nowSongTimeMs) || nowSongTimeMs < 0) return "clock-unavailable";
  const drift = nowSongTimeMs - (observedMonotonicMs - localStartMonotonicMs);
  if (Math.abs(drift) <= P42_QA_DRIFT_WARNING_MS) return "clock-aligned";
  if (drift > 0) return "audio-ahead";
  if (drift >= -REMOTE_JUDGEMENT_EARLY_HOLD_MS) return "audio-behind-small";
  if (drift >= -1000) return "audio-behind-1s";
  if (drift >= -3000) return "audio-behind-3s";
  return "audio-behind-over-3s";
}

export type HeldRemoteJudgement = Readonly<{
  event: MultiplayerGameplayJudgementEvent;
  envelope: RoomTransportEnvelope;
  observedLocalSongTimeMs: number;
  expiresMonotonicMs: number;
  receivedMonotonicMs: number;
}>;
type RemoteJudgementObservation = {
  observedMonotonicMs: number;
  localStartMonotonicMs: number | undefined;
  visible: boolean;
};
type RemoteJudgementAdmission = { kind: "ready"; event: MultiplayerGameplayJudgementEvent } |
  { kind: "held"; pending: HeldRemoteJudgement };

/** STRICT admission first, then bounded holding of a fully validated, slightly early event.
 * The held event is NOT accepted, rendered, scored or entered in the accepted cursor yet.
 * At its original authored timestamp the existing validator is run again with actual local WebAudio. */
export function admitOrHoldRemoteJudgement(input: RemoteJudgementReceiveInput,
  observation: RemoteJudgementObservation, held?: HeldRemoteJudgement): RemoteJudgementAdmission | null {
  const { envelope, nowSongTimeMs: now, previous, trace } = input;
  const reject = (reason: RemoteJudgementTraceReason): null => { emitTrace(trace, reason); return null; };
  if (!isRoomTransportEnvelope(envelope) || envelope.payload.kind !== "player-judgement") {
    // Preserve the existing validator's exact scope/error semantics.
    acceptRemoteJudgement(input);
    return null;
  }
  const at = envelope.payload.event?.atSongTimeMs;
  const turn = envelope.payload.event?.absoluteTurn;
  // A pending event is not an accepted cursor. It nevertheless prevents a delayed duplicate
  // or old turn from jumping ahead of that peer's newer already-received cue.
  if (held && (typeof turn === "number" && turn <= held.event.absoluteTurn ||
      typeof at === "number" && at < held.event.atSongTimeMs)) return reject("cursor");
  if (typeof at === "number" && Number.isFinite(at) && at > now &&
      at-now <= REMOTE_JUDGEMENT_EARLY_HOLD_MS && observation.visible &&
      observeRemotePresentationClock(now, observation.observedMonotonicMs,
        observation.localStartMonotonicMs) === "clock-aligned") {
    // A projected timestamp is used ONLY to validate the event shape/authored zone for holding,
    // never for cursor or rendering. Prior cursor monotonicity must be true at actual receipt.
    if (previous && now < previous.observedLocalSongTimeMs) return reject("cursor");
    const event = acceptRemoteJudgement({ ...input, nowSongTimeMs: at,
      trace: reason => { if (reason !== "accepted-fresh" && reason !== "accepted-label-expired") emitTrace(trace, reason); } });
    if (!event) return null;
    // Retain a copied envelope containing only strictly validated immutable scope and event metadata.
    const copy: RoomTransportEnvelope = { transportVersion: envelope.transportVersion, roomId: envelope.roomId,
      senderParticipantId: envelope.senderParticipantId, messageId: envelope.messageId,
      payload: { kind: "player-judgement", roomRevision: envelope.payload.roomRevision,
        matchId: envelope.payload.matchId, startRevision: envelope.payload.startRevision, event } };
    emitTrace(trace, "queued-ahead");
    return { kind: "held", pending: { event, envelope: copy, observedLocalSongTimeMs: now,
      receivedMonotonicMs: observation.observedMonotonicMs,
      expiresMonotonicMs: observation.observedMonotonicMs + REMOTE_JUDGEMENT_EARLY_HOLD_MS } };
  }
  const event = acceptRemoteJudgement(input);
  return event ? { kind: "ready", event } : null;
}

export type HeldRemoteJudgementResolution = { kind: "waiting" } | { kind: "drop" } |
  { kind: "ready"; event: MultiplayerGameplayJudgementEvent };
/** No replay, re-time, or deadline extension. A peer slot is evaluated only while scope,
 * visibility, clock health and the original wall-monotonic holding deadline stay valid. */
export function resolveHeldRemoteJudgement(pending: HeldRemoteJudgement,
  input: Omit<RemoteJudgementReceiveInput, "envelope">,
  observation: RemoteJudgementObservation): HeldRemoteJudgementResolution {
  const { nowSongTimeMs: now, previous, trace } = input;
  const drop = (reason: RemoteJudgementTraceReason): HeldRemoteJudgementResolution => {
    emitTrace(trace, reason); return { kind: "drop" };
  };
  if (!observation.visible || observation.observedMonotonicMs < pending.receivedMonotonicMs ||
      !Number.isFinite(observation.observedMonotonicMs) ||
      observeRemotePresentationClock(now, observation.observedMonotonicMs,
        observation.localStartMonotonicMs) !== "clock-aligned") return drop("queue-cleared");
  if (observation.observedMonotonicMs > pending.expiresMonotonicMs) return drop("queue-expired");
  if (now < pending.observedLocalSongTimeMs || (previous &&
    (pending.event.absoluteTurn <= previous.absoluteTurn || pending.event.atSongTimeMs < previous.atSongTimeMs ||
      now < previous.observedLocalSongTimeMs))) return drop("cursor");
  if (now < pending.event.atSongTimeMs) return { kind: "waiting" };
  const event = acceptRemoteJudgement({ ...input, envelope: pending.envelope });
  return event ? { kind: "ready", event } : { kind: "drop" };
}
