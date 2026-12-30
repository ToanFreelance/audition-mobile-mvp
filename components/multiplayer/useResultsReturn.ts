"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  parseResultsReturnResponse, RESULTS_RETURN_FALLBACK_MS,
  type ReviewedAudioIdentity, type ResultsReturnScope, type ResultsReturnState, type NaturalResultReadScope, type NaturalResultReadResponse,
} from "../../multiplayer/results-return-contract";
import type { RoomState } from "../../multiplayer/types";

type Witness = ResultsReturnScope & { reviewedAudio: ReviewedAudioIdentity };
type Journey = {
  witness: Witness;
  incarnation: string | null;
  reportId: string;
  returnId: string;
  absentReportId?: string;
  absentReturnId?: string;
  reconcile: { revision: number; id: string } | null;
  intent: boolean;
  lastManualRecheckMs?: number;
  fallbackNotBeforeMs?: number;
};
type View = { witness: Witness; state: ResultsReturnState | null; intent: boolean };

const sameTuple = (a: ResultsReturnScope, b: ResultsReturnScope) =>
  a.roomId === b.roomId && a.actorParticipantId === b.actorParticipantId
    && a.matchId === b.matchId && a.startRevision === b.startRevision && a.epochMs === b.epochMs;
const sameMedia = (a: ReviewedAudioIdentity, b: ReviewedAudioIdentity) =>
  a.sha256 === b.sha256 && a.durationMs === b.durationMs;
const activeBinding = (room: RoomState, witness: Witness) =>
  room.roomId === witness.roomId && room.matchStart?.matchId === witness.matchId
    && room.matchStart.startRevision === witness.startRevision
    && room.matchStart.startAtServerMs === witness.epochMs
    && Boolean(room.matchStart.reviewedAudio && sameMedia(room.matchStart.reviewedAudio, witness.reviewedAudio))
    && room.participants.some(member => member.kind === "human" && member.participantId === witness.actorParticipantId)
    && (room.status === "playing" || room.status === "countdown");
// A waiting snapshot may precede our own authenticated receipt (e.g. lost reply).
// It permits historical readback ONLY, never an old-match mutation.
const retiredReadback = (room: RoomState, witness: Witness) =>
  room.roomId === witness.roomId && room.status === "waiting" && !room.matchStart
    && room.participants.some(member => member.kind === "human" && member.participantId === witness.actorParticipantId);

async function requestState(journey: Journey, action: "results-state" | "results-report" | "results-return" | "results-reconcile",
  signal: AbortSignal, state?: ResultsReturnState) {
  const { reviewedAudio: _, ...scope } = journey.witness;
  void _;
  const txn = action === "results-state" ? {} : {
    incarnation: journey.incarnation,
    expectedRevision: state?.snapshotRevision,
    requestId: action === "results-report" ? journey.reportId : action === "results-return"
      ? journey.returnId : journey.reconcile?.id,
  };
  const response = await fetch("/api/multiplayer/room", {
    method: "POST", cache: "no-store", credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    signal, body: JSON.stringify({ action, ...scope, ...txn }),
  });
  if (!response.ok) return null; // conflicts/errors require scoped read-back; never infer success
  return parseResultsReturnResponse(await response.json(), scope);
}

/**
 * A single in-memory, exact-epoch journey is born ONLY from the gameplay
 * natural-end callback. Read before every mutation; lost responses retain
 * the same requestId and incarnation. No automatic abandonment, no raw
 * browser timestamps, no economic authority.
 */
export function useResultsReturn(roomRef: RefObject<RoomState>, room: RoomState,
  actorId: string | undefined, adopt: (snapshot: RoomState) => void,
  mounted?: { readNaturalResult:(scope:NaturalResultReadScope,signal:AbortSignal)=>Promise<NaturalResultReadResponse|null>;
  mutateNaturalResult:(scope:ResultsReturnScope,action:"results-report"|"results-return"|"results-reconcile",incarnation:string,expectedRevision:number,requestId:string,signal:AbortSignal)=>Promise<ReturnType<typeof parseResultsReturnResponse>> }) {
  const journeyRef = useRef<Journey | null>(null);
  const adoptRef = useRef(adopt);
  adoptRef.current = adopt;
  const [view, setView] = useState<View | null>(null);
  const [generation, setGeneration] = useState(0);
  const wakeRef = useRef<(() => void) | null>(null);
  const statusReadRef = useRef<(() => void) | null>(null);
  const acceptsActor = useRef(actorId);
  acceptsActor.current = actorId;

  const observeNaturalEnd = useCallback((witness: Witness) => {
    if (!activeBinding(roomRef.current, witness)
      || acceptsActor.current !== witness.actorParticipantId) return;
    const old = journeyRef.current;
    if (old && sameTuple(old.witness, witness)) return;
    if (typeof crypto.randomUUID !== "function") return;
    const journey: Journey = {
      witness, incarnation: null, reportId: crypto.randomUUID(), returnId: crypto.randomUUID(),
      reconcile: null, intent: false,
    };
    journeyRef.current = journey;
    setView({ witness, state: null, intent: false });
    setGeneration(value => value + 1);
  }, [roomRef]);

  const requestReturn = useCallback((witness: Witness) => {
    const journey = journeyRef.current;
    if (!journey || !sameTuple(journey.witness, witness) || journey.intent) return;
    if (!activeBinding(roomRef.current, witness) && !retiredReadback(roomRef.current, witness)) return;
    journey.intent = true;
    setView(current => current && sameTuple(current.witness, witness)
      ? { ...current, intent: true } : current);
    wakeRef.current?.();
  }, [roomRef]);

  const recheckReturn = useCallback((witness: Witness) => {
    const journey = journeyRef.current;
    if (!journey?.intent || !sameTuple(journey.witness, witness)
      || acceptsActor.current !== witness.actorParticipantId
      || (!activeBinding(roomRef.current, witness) && !retiredReadback(roomRef.current, witness))) return;
    // Same existing journey. Wake performs an authenticated read first and
    // serializes against an in-flight cycle. Never mint an intent or request ID.
    // Bound rapid repeated taps without extending the local/server deadline.
    const now = performance.now();
    if (journey.lastManualRecheckMs !== undefined && now - journey.lastManualRecheckMs < 2_000) return;
    journey.lastManualRecheckMs = now;
    wakeRef.current?.();
  }, [roomRef]);

  const recheckWaitingStatus = useCallback((witness: Witness) => {
    const journey = journeyRef.current;
    if (!journey || !sameTuple(journey.witness,witness) || acceptsActor.current !== witness.actorParticipantId
      || (!activeBinding(roomRef.current,witness) && !retiredReadback(roomRef.current,witness))) return;
    const now=performance.now();
    if (journey.lastManualRecheckMs !== undefined && now - journey.lastManualRecheckMs < 2_000) return;
    journey.lastManualRecheckMs=now;
    // Existing journey only: signed projection and original-receipt readback.
    // Do not create a return/report/reconcile mutation from this button.
    statusReadRef.current?.();
  }, [roomRef]);

  useEffect(() => {
    const journey = journeyRef.current;
    if (!journey) return;
    const { witness } = journey;
    // Mounted owner is sole result reader and writer; existing actual
    // natural-end journey IDs retained, no raw legacy route fallback.
    const request = (action: Parameters<typeof requestState>[1], signal:AbortSignal, state?:ResultsReturnState):Promise<NaturalResultReadResponse|null> =>
      mounted ? action==="results-state" ? mounted.readNaturalResult({...witness,...(journey.incarnation?{recovery:{incarnation:journey.incarnation,reportId:journey.reportId,returnId:journey.returnId,reconcileId:journey.reconcile?.id??null}}:{})},signal)
        : journey.incarnation&&state ? mounted.mutateNaturalResult(witness,action,journey.incarnation,state.snapshotRevision,
          action==="results-report"?journey.reportId:action==="results-return"?journey.returnId:journey.reconcile?.id??"",signal) : Promise.resolve(null)
      : requestState(journey,action,signal,state);
    let disposed = false;
    let busy = false;
    let finished = false;
    let timer: number | undefined;
    let controller: AbortController | null = null;
    let lastPhase: ResultsReturnState["phase"] | null = null;
    const valid = () => !disposed && journeyRef.current === journey
      && acceptsActor.current === witness.actorParticipantId
      && (activeBinding(roomRef.current, witness) || retiredReadback(roomRef.current, witness));
    const eligible = () => navigator.onLine !== false && document.visibilityState === "visible";
    const apply = (response: Awaited<ReturnType<typeof requestState>>) => {
      if (!valid() || !response || !sameMedia(response.state.reviewedAudio, witness.reviewedAudio)
        || response.snapshot.revision !== response.state.snapshotRevision
        || response.snapshot.revision < roomRef.current.revision
        || !response.snapshot.participants.some(p => p.kind === "human" && p.participantId === witness.actorParticipantId)
        || (!activeBinding(response.snapshot, witness) && !retiredReadback(response.snapshot, witness))
        || (retiredReadback(response.snapshot, witness) && response.state.phase !== "returned")) return null;
      const state = response.state;
      // Never upgrade a stale intent to a different per-join incarnation.
      if (journey.incarnation !== null && journey.incarnation !== state.incarnation) {
        finished = true;
        return null;
      }
      if ((lastPhase === "reported" && state.phase === "pending")
        || (lastPhase === "returned" && state.phase !== "returned")) return null;
      // Do not advance the local phase latch if the mounted owner rejects
      // adoption (e.g. another verified revision arrived while reading).
      adoptRef.current(response.snapshot);
      // A void adopter may decline (removed owner or stale revision).
      // Only the exact authenticated snapshot actually installed in the
      // live owner may advance this journey or mark it finished.
      if (!valid() || roomRef.current !== response.snapshot) return null;
      journey.incarnation = state.incarnation;
      lastPhase = state.phase;
      // Local elapsed time only defers the sole-human fallback poll.
      // The exact server-owned deadline still decides every mutation.
      if (state.phase !== "pending" && journey.fallbackNotBeforeMs === undefined)
        journey.fallbackNotBeforeMs = performance.now() + RESULTS_RETURN_FALLBACK_MS;
      setView({ witness, state, intent: journey.intent });
      if (retiredReadback(response.snapshot, witness) && state.phase === "returned") finished = true;
      return state;
    };
    const schedule = (delay: number) => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (!finished && valid()) timer = window.setTimeout(() => { void cycle(); }, delay);
    };
    // Keep the signed read and each subsequent mutation separately bounded.
    // A slow read cannot consume the mutation's transport budget. Cleanup
    // always aborts the exact in-flight operation; never apply its late reply.
    const requestBounded = async (action: Parameters<typeof requestState>[1], state?: ResultsReturnState) => {
      if (!valid() || !eligible()) return null;
      const operation = new AbortController();
      controller = operation;
      const signal = operation.signal;
      const timeout = window.setTimeout(() => operation.abort(), 12_000);
      try {
        const response = await request(action, signal, state);
        return valid() && !signal.aborted ? response : null;
      } finally {
        window.clearTimeout(timeout);
        if (controller === operation) controller = null;
      }
    };
    const cycle = async (readOnly = false) => {
      if (busy || finished || !valid() || !eligible()) return;
      if (timer !== undefined) window.clearTimeout(timer);
      busy = true;
      let healthy = false;
      try {
        // Every uncertain receipt, poll, foreground event or CAS race reads
        // authenticated scope before deciding whether any mutation is needed.
        const response = await requestBounded("results-state");
        // The exact read-only recovery already compare-cleared this
        // original. Consume metadata even if a newer realtime hint now makes
        // its projection stale. No replacement write in this cycle.
        if(valid()&&response?.recoveredOriginal){
          const recovered=response.recoveredOriginal;
          if(recovered.operation==="results-reconcile"&&journey.reconcile?.id===recovered.requestId)journey.reconcile=null;
          else if(recovered.disposition==="absent"&&recovered.operation==="results-report"&&journey.reportId===recovered.requestId)journey.absentReportId=recovered.requestId;
          else if(recovered.disposition==="absent"&&recovered.operation==="results-return"&&journey.returnId===recovered.requestId)journey.absentReturnId=recovered.requestId;
          healthy=Boolean(apply(response));
          return;
        }
        let state = apply(response);
        if (!state || !valid()) return;
        healthy = true;
        if (readOnly) return;
        if (finished || !activeBinding(roomRef.current, witness) || roomRef.current.status !== "playing"
          || state.snapshotRevision !== roomRef.current.revision || !eligible()) return;
        if (state.phase === "pending") {
          if(journey.absentReportId===journey.reportId){journey.reportId=crypto.randomUUID();journey.absentReportId=undefined;}
          state = apply(await requestBounded("results-report", state));
          if (!state || !valid()) return;
        }
        if (finished || !activeBinding(roomRef.current, witness)
          || state.snapshotRevision !== roomRef.current.revision || !eligible()) return;
        if (state.phase === "reported" && journey.intent) {
          if(journey.absentReturnId===journey.returnId){journey.returnId=crypto.randomUUID();journey.absentReturnId=undefined;}
          apply(await requestBounded("results-return", state));
          return;
        }
        const soleHumanReported = state.phase === "reported"
          && roomRef.current.participants.filter(p => p.kind === "human").length === 1;
        if ((state.phase === "reported" || state.phase === "returned")
          && (!soleHumanReported || (journey.fallbackNotBeforeMs !== undefined
            && performance.now() >= journey.fallbackNotBeforeMs))) {
          // Only server-owned deadlines and accepted reports are eligible.
          // New request ID per canonical revision, retained on lost response.
          if (journey.reconcile?.revision !== state.snapshotRevision) {
            journey.reconcile = { revision: state.snapshotRevision, id: crypto.randomUUID() };
          }
          const reconciled = apply(await requestBounded("results-reconcile", state));
          if (reconciled) journey.reconcile = null; // a confirmed no-due response is not a permanent latch
        }
      } catch {
        // No raw credentials, identifiers or server errors in local presentation/logs.
      } finally {
        busy = false;
        if (valid() && !finished && eligible()) schedule(healthy ? 4_000 : 8_000);
      }
    };
    const wake = () => { if (eligible()) void cycle(); };
    const statusRead = () => { if (eligible()) void cycle(true); };
    wakeRef.current = wake;
    statusReadRef.current = statusRead;
    document.addEventListener("visibilitychange", wake);
    for (const event of ["online", "focus", "pageshow"]) window.addEventListener(event, wake);
    wake();
    return () => {
      disposed = true;
      controller?.abort();
      if (timer !== undefined) window.clearTimeout(timer);
      if (wakeRef.current === wake) wakeRef.current = null;
      if (statusReadRef.current === statusRead) statusReadRef.current = null;
      document.removeEventListener("visibilitychange", wake);
      for (const event of ["online", "focus", "pageshow"]) window.removeEventListener(event, wake);
    };
  }, [generation, roomRef, actorId, mounted]);

  // Realtime snapshots are hints only; read authenticated projection again.
  useEffect(() => { wakeRef.current?.(); }, [room.revision, room.status]);
  const current = view && actorId === view.witness.actorParticipantId
    && (activeBinding(room, view.witness) || retiredReadback(room, view.witness)) ? view : null;
  return { current, observeNaturalEnd, requestReturn, recheckReturn, recheckWaitingStatus };
}
