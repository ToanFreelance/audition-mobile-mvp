import { WebAudioTransport } from "../game/web-audio-transport";
import {
  MultiplayerGameplayRuntime,
  type MultiplayerGameplayCallbacks,
} from "./gameplay-runtime";
import { planMatchAudioStart, type MatchStartSession } from "./match-start-protocol";
import type { SharedStartPlan } from "./shared-clock";
import {selectFrozenScoringVersion,type FrozenScoringCapability} from "./scoring-version";

export type MultiplayerAudioGameplayStartResult =
  | {
      status: "scheduled";
      plan: SharedStartPlan;
      runtime: MultiplayerGameplayRuntime;
      cancelScheduledSource?: () => void;
    }
  | {
      status: "late";
      plan: SharedStartPlan;
      runtime: null;
    };

/**
 * P4.5 bridge from one immutable P4.4 server epoch to local WebAudio playback
 * and the multiplayer gameplay consumer. No interval/RAF/network event owns
 * the start. If the mapped epoch is already late, this bridge reports late and
 * does not invent a replacement local epoch.
 */
export async function scheduleMultiplayerAudioGameplay(input: {
  session: MatchStartSession;
  participantId: string;
  transport: WebAudioTransport;
  estimatedServerOffsetMs: number;
  callbacks?: MultiplayerGameplayCallbacks;
  scoringCapability?: FrozenScoringCapability|null;
  /** Optional reviewed-only attempt admission; legacy callers omit it. */
  isCurrent?: () => boolean;
}): Promise<MultiplayerAudioGameplayStartResult> {
  if (input.session.phase !== "countdown" || input.session.startAtServerMs === null) {
    throw new Error("Multiplayer gameplay scheduling requires the issued P4.4 shared epoch.");
  }
  if (!input.session.manifest.participants.some(item => item.participantId === input.participantId)) {
    throw new Error(`Participant ${input.participantId} is not in the frozen match manifest.`);
  }

  selectFrozenScoringVersion(input.session.manifest,input.scoringCapability,{actorId:input.participantId,phase:"countdown",epochMs:input.session.startAtServerMs});
  const assertCurrent = () => {
    if (input.isCurrent && !input.isCurrent()) throw new Error("Reviewed audio scheduling cancelled.");
  };
  assertCurrent();
  input.transport.reset();
  const audioContextNowSec = input.isCurrent
    ? await input.transport.getSchedulingContextTimeSec(input.isCurrent)
    : await input.transport.getSchedulingContextTimeSec();
  assertCurrent();
  const localNowMonotonicMs = performance.now();
  let plan = planMatchAudioStart(input.session, {
    estimatedServerOffsetMs: input.estimatedServerOffsetMs,
    localNowMonotonicMs,
    audioContextNowSec,
  });

  if (plan.status === "late") return { status: "late", plan, runtime: null };

  const runtime = new MultiplayerGameplayRuntime(
    input.session.manifest,
    input.participantId,
    input.callbacks,
    input.scoringCapability,
  );
  runtime.setTimeSource(() => input.transport.getCurrentTimeMs());

  let cancelScheduledSource: (() => void) | undefined;
  try {
    assertCurrent();
    // Keep the server epoch immutable even if Safari suspends the context
    // between NTP mapping and buffer-source.start(). The WebAudio context
    // alone may have been frozen while the server/monotonic clock progressed.
    if (input.isCurrent) {
      const cancelOwnedSource = await input.transport.playAtContextTime(
        plan.audioContextStartTimeSec, 0, plan.localStartMonotonicMs, input.isCurrent,
      );
      if (typeof cancelOwnedSource === "function") cancelScheduledSource = cancelOwnedSource;
      assertCurrent();
      const actualStart = input.transport.getEpochClockProbe().scheduledStartSec;
      if (typeof actualStart !== "number" || !Number.isFinite(actualStart)) throw new Error("Reviewed audio schedule is unavailable.");
      plan = { ...plan, audioContextStartTimeSec: actualStart };
    } else {
      await input.transport.playAtContextTime(
        plan.audioContextStartTimeSec,
        0,
        plan.localStartMonotonicMs,
      );
    }
    // Only mark the gameplay consumer started AFTER WebAudio scheduling
    // succeeds. A stalled/resume-rejected context is never "RUNNING".
    assertCurrent();
    runtime.start();
    assertCurrent();
  } catch (error) {
    if (input.isCurrent) cancelScheduledSource?.();
    else input.transport.reset();
    runtime.stop();
    throw error;
  }

  return input.isCurrent
    ? { status: "scheduled", plan, runtime, cancelScheduledSource }
    : { status: "scheduled", plan, runtime };
}
