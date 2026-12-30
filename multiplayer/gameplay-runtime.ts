import { getGaugeTiming } from "../game/gauge-timing";
import { PERFECT_CENTER, RhythmEngine } from "../game/rhythm";
import {MultiplayerScoringV2Engine} from "../game/multiplayer-scoring-v2-engine";
import {selectFrozenScoringVersion,sealedScoringPin,type ScoringVersion,type FrozenScoringCapability} from "./scoring-version";
import { ResolvedV2ScoreLedger } from "./live-score-v2-ledger";
import type { LiveScoreSnapshotV2 } from "./live-score-v2";
import type { LiveScoreSnapshot } from "./live-score";
import {
  missPenaltyTurns,
  successHiddenTurns,
  targetSpaceMs,
  turnDurationMs,
  zoneEntryMs,
  zoneExitMs,
} from "../game/solo-easy";
import type { Direction, GameStats, Judgement } from "../game/types";
import { describeSharedTurn, isSharedPreFinishRestTurn } from "./determinism";
import type { MatchManifest } from "./types";
import { assertLocalBossPracticeManifest } from "./boss-practice-contract";

export type MultiplayerGameplayJudgementEvent = {
  matchId: string;
  roomId: string;
  participantId: string;
  absoluteTurn: number;
  judgement: Judgement;
  /** Actual resolved runtime streak; optional on legacy presentation envelopes only. */
  perfectStreak?: number;
  atSongTimeMs: number;
  targetSpaceMs: number;
  level: number;
  isFinish: boolean;
  commandHash: string;
};

export type MultiplayerGameplaySnapshot = {
  matchId: string;
  participantId: string;
  started: boolean;
  audioEnded: boolean;
  songTimeMs: number;
  globalAbsoluteTurn: number;
  globalLevel: number | null;
  globalSequenceIndex: number | null;
  globalIsFinish: boolean;
  globalRoomRest: boolean;
  activeCommandTurn: number;
  activeCommandLevel: number;
  activeCommandIsFinish: boolean;
  activeCommandHash: string;
  activeTargetSpaceMs: number;
  commandVisible: boolean;
  completedDirections: number;
  awaitingSpace: boolean;
  hiddenThroughTurn: number;
  revealAtSongTimeMs: number;
  gaugePercent: number;
  timingDeltaMs: number;
  lastJudgement: Judgement | null;
  judgementAtSongTimeMs: number | null;
  /** Presentation copy of the actual resolved runtime, not a separate counter. */
  perfectStreak?: number;
  stats: GameStats;
};

export type MultiplayerGameplayCallbacks = {
  onJudgement?: (event: MultiplayerGameplayJudgementEvent) => void;
};

function finite(value: number, name: string) {
  if (!Number.isFinite(value)) throw new Error(`${name} must be finite.`);
}

/**
 * Local multiplayer gameplay consumer.
 *
 * The shared/global turn is derived only from WebAudio song time + the frozen
 * MatchManifest. Player results own only local score/input/suppression state.
 * They never mutate the shared absolute turn, target time, command identity,
 * Finish cadence, or song clock.
 */
class SharedGameplayInputRuntime {
  private engine:RhythmEngine|MultiplayerScoringV2Engine;
  private scoringV2Started=false;
  private createEngine(){return this.scoringVersion==="danceup-scoring-v2"?new MultiplayerScoringV2Engine():new RhythmEngine();}
  private timeSource: (() => number) | null = null;
  private started = false;
  private audioEnded = false;
  protected lastResolvedV1Turn = -1;
  private activeCommandTurn = 0;
  private commandIndex = 0;
  private awaitingSpace = false;
  private commandVisible = false;
  private hiddenThroughTurn = -1;
  private revealAtSongTimeMs = 0;
  private resolvedActiveTurn = false;
  private lastJudgement: Judgement | null = null;
  private judgementAtSongTimeMs: number | null = null;
  private consecutivePerfect = 0;
  private peakPerfectStreak = 0;

  constructor(
    protected readonly manifest: MatchManifest,
    protected readonly participantId: string,
    private readonly callbacks: MultiplayerGameplayCallbacks,
    protected readonly scoringVersion: ScoringVersion,
  ) {
    this.engine=this.createEngine();
    this.revealAtSongTimeMs = Math.max(
      0,
      targetSpaceMs(manifest.gameplay.spaceStartMs, manifest.gameplay.bpmExact, 0)
        - turnDurationMs(manifest.gameplay.bpmExact),
    );
  }

  setTimeSource(source: (() => number) | null) {
    this.timeSource = source;
  }

  get songTimeMs() {
    return Math.max(0, this.timeSource?.() ?? 0);
  }

  get isStarted() {
    return this.started;
  }

  get isAudioEnded() {
    return this.audioEnded;
  }

  get stats(): GameStats {
    return { ...this.engine.stats };
  }

  get perfectStreak():number{return this.consecutivePerfect;}

  /** Canonical wrapper may record actual resolved events. Practice has no ledger. */
  protected recordResolved(_event: MultiplayerGameplayJudgementEvent): void {}
  protected recordFinished(): void {}

  get maxPerfectStreak(): number {
    return this.peakPerfectStreak;
  }

  start() {
    if (!this.timeSource) throw new Error("Multiplayer gameplay requires a WebAudio song-time source.");
    if(this.scoringVersion==="danceup-scoring-v2"&&this.scoringV2Started)return;
    this.engine = this.createEngine();
    if(this.scoringVersion==="danceup-scoring-v2")this.scoringV2Started=true;
    this.consecutivePerfect = 0;
    this.peakPerfectStreak = 0;
    this.started = true;
    this.audioEnded = false;
    this.lastResolvedV1Turn = -1;
    this.hiddenThroughTurn = -1;
    this.lastJudgement = null;
    this.judgementAtSongTimeMs = null;
    this.moveToActiveTurn(
      0,
      targetSpaceMs(this.manifest.gameplay.spaceStartMs, this.manifest.gameplay.bpmExact, 0)
        - turnDurationMs(this.manifest.gameplay.bpmExact),
    );
    this.advance();
  }

  stop() {
    this.started = false;
    this.commandVisible = false;
  }

  /** AUDIO END is the only gameplay-end signal. Finish never calls this. */
  markAudioEnded() {
    if (!this.started) return;
    this.advance();
    if(this.engine instanceof MultiplayerScoringV2Engine)this.engine.seal();
    this.audioEnded = true;
    this.recordFinished();
    this.started = false;
    this.commandVisible = false;
  }

  private sharedGlobalAbsoluteTurnAt(songTimeMs: number) {
    const duration = turnDurationMs(this.manifest.gameplay.bpmExact);
    return Math.floor((songTimeMs - this.manifest.gameplay.spaceStartMs) / duration);
  }

  private activeSharedTurn() {
    return describeSharedTurn(this.manifest, this.activeCommandTurn);
  }

  private updateVisibility(now: number) {
    if (!this.started || this.audioEnded || this.resolvedActiveTurn) {
      this.commandVisible = false;
      return;
    }
    const active = this.activeSharedTurn();
    this.commandVisible = !active.roomRest
      && this.activeCommandTurn > this.hiddenThroughTurn
      && now >= this.revealAtSongTimeMs;
  }

  advance() {
    if (!this.started || this.audioEnded) return;
    const now = this.songTimeMs;

    for (let guard = 0; guard < 10_000; guard += 1) {
      this.updateVisibility(now);
      const active = this.activeSharedTurn();
      const expiresAt = zoneExitMs(active.targetSpaceMs, this.manifest.gameplay.bpmExact);
      if (now <= expiresAt) break;

      if (this.commandVisible && !this.resolvedActiveTurn) {
        this.resolve("miss", expiresAt);
        continue;
      }

      // A hidden/rest slot can never recursively create a Miss. If a client
      // catches up after dropped frames, move to the next canonical slot only.
      this.moveToActiveTurn(this.activeCommandTurn + 1, expiresAt);
    }

    this.updateVisibility(now);
  }

  handleDirection(direction: Direction) {
    this.advance();
    if (!this.started || this.audioEnded || !this.commandVisible || this.awaitingSpace) return false;
    const active = this.activeSharedTurn();
    const token = active.command[this.commandIndex];
    if (!token) return false;
    if (token.requiredDirection !== direction) {
      this.commandIndex = 0;
      this.awaitingSpace = false;
      return false;
    }
    this.commandIndex += 1;
    this.awaitingSpace = this.commandIndex === active.command.length;
    return true;
  }

  handleSpace(): Judgement | null {
    this.advance();
    if (!this.started || this.audioEnded || !this.commandVisible) return null;

    const now = this.songTimeMs;
    const active = this.activeSharedTurn();
    const entry = zoneEntryMs(active.targetSpaceMs, this.manifest.gameplay.bpmExact);
    const exit = zoneExitMs(active.targetSpaceMs, this.manifest.gameplay.bpmExact);
    // Only the visible playable turn can accept a submission.
    if (!this.awaitingSpace || now < entry || now > exit) {
      this.resolve("miss", now);
      return "miss";
    }

    const gaugePercent = getGaugeTiming({
      bpm: this.manifest.gameplay.bpmExact,
      spaceStartMs: this.manifest.gameplay.spaceStartMs,
      perfectCenterPercent: PERFECT_CENTER,
    }, now).sliderPercent;
    const judgement = this.engine instanceof MultiplayerScoringV2Engine
      ? this.engine.judgeMove(this.activeCommandTurn,gaugePercent,active.level)
      : this.engine.judgeMove(this.activeCommandTurn, gaugePercent);
    if (!judgement) return null;
    this.resolve(judgement, now, true);
    return judgement;
  }

  private resolve(judgement: Judgement, atSongTimeMs: number, engineAlreadyApplied = false) {
    if (this.resolvedActiveTurn) return;
    const active = this.activeSharedTurn();
    if (!engineAlreadyApplied) {
      if (judgement !== "miss") throw new Error("Only Miss may be resolved without a prior RhythmEngine judgement.");
      const applied=this.engine instanceof MultiplayerScoringV2Engine
        ? this.engine.missMove(this.activeCommandTurn,active.level)
        : this.engine.missMove(this.activeCommandTurn);
      if (!applied) return;
    }

    // Count only actually resolved local judgments, not rests or hidden turns.
    if(this.engine instanceof MultiplayerScoringV2Engine){
      this.consecutivePerfect=this.engine.perfectStreak;
      this.peakPerfectStreak=this.engine.maxPerfectStreak;
    }else{
      this.consecutivePerfect = judgement === "perfect" ? this.consecutivePerfect + 1 : 0;
      this.peakPerfectStreak = Math.max(this.peakPerfectStreak, this.consecutivePerfect);
    }
    this.lastJudgement = judgement;
    this.judgementAtSongTimeMs = atSongTimeMs;
    this.resolvedActiveTurn = true;
    this.commandVisible = false;
    this.commandIndex = 0;
    this.awaitingSpace = false;

    const resolvedEvent:MultiplayerGameplayJudgementEvent={
      matchId: this.manifest.matchId,
      roomId: this.manifest.roomId,
      participantId: this.participantId,
      absoluteTurn: this.activeCommandTurn,
      judgement,
      perfectStreak: this.consecutivePerfect,
      atSongTimeMs,
      targetSpaceMs: active.targetSpaceMs,
      level: active.level,
      isFinish: active.isFinish,
      commandHash: active.commandHash,
    };
    if (this.scoringVersion === "danceup-scoring-v1") this.lastResolvedV1Turn = resolvedEvent.absoluteTurn;
    this.recordResolved(resolvedEvent);
    this.callbacks.onJudgement?.(resolvedEvent);

    if (active.isFinish) {
      const nextTurn = this.activeCommandTurn + this.manifest.gameplay.finishRestTurns + 1;
      const lastRestTurn = nextTurn - 1;
      this.hiddenThroughTurn = Math.max(this.hiddenThroughTurn, lastRestTurn);
      this.moveToActiveTurn(
        nextTurn,
        targetSpaceMs(this.manifest.gameplay.spaceStartMs, this.manifest.gameplay.bpmExact, lastRestTurn),
      );
      return;
    }

    const requestedHidden = judgement === "miss"
      ? missPenaltyTurns(active.level)
      : successHiddenTurns(active.level);
    let nextTurn = this.activeCommandTurn + 1;
    let hidden = 0;
    while (hidden < requestedHidden && !describeSharedTurn(this.manifest, nextTurn).isFinish) {
      nextTurn += 1;
      hidden += 1;
    }
    this.hiddenThroughTurn = Math.max(this.hiddenThroughTurn, nextTurn - 1);

    const next = describeSharedTurn(this.manifest, nextTurn);
    let revealAt = atSongTimeMs;
    if (hidden > 0) {
      const lastSuppressedTurn = nextTurn - 1;
      revealAt = next.level >= 6
        ? targetSpaceMs(this.manifest.gameplay.spaceStartMs, this.manifest.gameplay.bpmExact, lastSuppressedTurn)
        : zoneExitMs(
            targetSpaceMs(this.manifest.gameplay.spaceStartMs, this.manifest.gameplay.bpmExact, lastSuppressedTurn),
            this.manifest.gameplay.bpmExact,
          );
    }
    this.moveToActiveTurn(nextTurn, revealAt);
  }

  private moveToActiveTurn(absoluteTurn: number, revealAtSongTimeMs: number) {
    if (!Number.isInteger(absoluteTurn) || absoluteTurn < 0) {
      throw new Error("active command turn must be a non-negative integer.");
    }
    finite(revealAtSongTimeMs, "revealAtSongTimeMs");
    // Reserve this global slot for everybody, including a catch-up path that
    // lands here directly. It must never become an actionable command or MISS.
    const reserve = isSharedPreFinishRestTurn(this.manifest, absoluteTurn);
    const commandTurn = reserve ? absoluteTurn + 1 : absoluteTurn;
    if (reserve) this.hiddenThroughTurn = Math.max(this.hiddenThroughTurn, absoluteTurn);

    // Reveal Finish at the same chart boundary regardless of local outcomes.
    const afterPreFinishRest = reserve
      || (commandTurn > 0 && isSharedPreFinishRestTurn(this.manifest, commandTurn - 1));
    const { spaceStartMs, bpmExact } = this.manifest.gameplay;
    const revealAt = afterPreFinishRest
      ? targetSpaceMs(spaceStartMs, bpmExact, commandTurn - 1)
      : revealAtSongTimeMs;

    this.activeCommandTurn = commandTurn;
    this.revealAtSongTimeMs = Math.max(0, revealAt);
    this.commandIndex = 0;
    this.awaitingSpace = false;
    this.commandVisible = false;
    this.resolvedActiveTurn = false;
  }

  snapshot(): MultiplayerGameplaySnapshot {
    const now = this.songTimeMs;
    if (this.started && !this.audioEnded) this.advance();
    const globalAbsoluteTurn = this.sharedGlobalAbsoluteTurnAt(now);
    const global = globalAbsoluteTurn >= 0
      ? describeSharedTurn(this.manifest, globalAbsoluteTurn)
      : null;
    const active = this.activeSharedTurn();
    const gaugePercent = getGaugeTiming({
      bpm: this.manifest.gameplay.bpmExact,
      spaceStartMs: this.manifest.gameplay.spaceStartMs,
      perfectCenterPercent: PERFECT_CENTER,
    }, now).sliderPercent;

    return {
      matchId: this.manifest.matchId,
      participantId: this.participantId,
      started: this.started,
      audioEnded: this.audioEnded,
      songTimeMs: now,
      globalAbsoluteTurn,
      globalLevel: global?.level ?? null,
      globalSequenceIndex: global?.sequenceIndex ?? null,
      globalIsFinish: global?.isFinish ?? false,
      globalRoomRest: global?.roomRest ?? false,
      activeCommandTurn: this.activeCommandTurn,
      activeCommandLevel: active.level,
      activeCommandIsFinish: active.isFinish,
      activeCommandHash: active.commandHash,
      activeTargetSpaceMs: active.targetSpaceMs,
      commandVisible: this.commandVisible,
      completedDirections: this.commandIndex,
      awaitingSpace: this.awaitingSpace,
      hiddenThroughTurn: this.hiddenThroughTurn,
      revealAtSongTimeMs: this.revealAtSongTimeMs,
      gaugePercent,
      timingDeltaMs: now - active.targetSpaceMs,
      lastJudgement: this.lastJudgement,
      judgementAtSongTimeMs: this.judgementAtSongTimeMs,
      perfectStreak: this.consecutivePerfect,
      stats: { ...this.engine.stats },
    };
  }
}


function assertRuntimeManifest(manifest: MatchManifest, participantId: string) {
  if (!manifest.participants.some(participant => participant.participantId === participantId)) {
    throw new Error(`Participant ${participantId} is not part of match ${manifest.matchId}.`);
  }
  if (!(manifest.gameplay.bpmExact > 0)) throw new Error("Multiplayer gameplay requires positive exact BPM.");
  if (!(manifest.gameplay.spaceStartMs > 0)) throw new Error("Multiplayer gameplay requires authored Space Start.");
  if (manifest.gameplay.finishRestTurns !== 4) {
    throw new Error("Multiplayer gameplay requires the locked finishRestTurns = 4 contract.");
  }
}

/** Canonical consumer: identical verified scoring selection and ledger semantics.
 * The shared input core is module-private, never an alternate authority API.
 */
export class MultiplayerGameplayRuntime extends SharedGameplayInputRuntime {
  private readonly v2ScoreLedger:ResolvedV2ScoreLedger|null;
  constructor(manifest: MatchManifest, participantId: string,
      callbacks: MultiplayerGameplayCallbacks = {},
      private readonly scoringCapability?: FrozenScoringCapability|null) {
    assertRuntimeManifest(manifest, participantId);
    const version=selectFrozenScoringVersion(manifest,scoringCapability,{actorId:participantId,phase:"countdown",epochMs:sealedScoringPin(scoringCapability)?.epochMs});
    super(manifest,participantId,callbacks,version);
    this.v2ScoreLedger=version==="danceup-scoring-v2"?new ResolvedV2ScoreLedger(manifest.roomId,manifest.matchId,participantId):null;
  }
  getScoringCapability():FrozenScoringCapability|null{return this.scoringCapability??null;}
  /** Client-reported cumulative V1 facts only. Read synchronously after the final advance,
   * never infer a resolved turn from presentation state or the shared/global turn. */
  getLiveScoreV1Snapshot(): LiveScoreSnapshot | null {
    if (this.scoringVersion !== "danceup-scoring-v1") return null;
    return { matchId: this.manifest.matchId, participantId: this.participantId,
      lastResolvedTurn: this.lastResolvedV1Turn, stats: this.stats, audioEnded: this.isAudioEnded };
  }
  getLiveScoreV2Snapshot():LiveScoreSnapshotV2|null{
    return this.v2ScoreLedger?.snapshot(this.stats,this.perfectStreak,this.maxPerfectStreak)??null;
  }
  protected override recordResolved(event: MultiplayerGameplayJudgementEvent) {
    this.v2ScoreLedger?.append(event);
  }
  protected override recordFinished() {
    this.v2ScoreLedger?.finish(this.stats,this.perfectStreak,this.maxPerfectStreak);
  }
}

/** No canonical capability, receipt, transport or ledger methods exist here.
 * New runtime instances are required for replay.
 */
export class LocalBossPracticeRuntime extends SharedGameplayInputRuntime {
  constructor(manifest: MatchManifest, participantId: string,
    callbacks: MultiplayerGameplayCallbacks={}) {
    assertLocalBossPracticeManifest(manifest);
    assertRuntimeManifest(manifest,participantId);
    super(manifest,participantId,callbacks,"danceup-scoring-v2");
  }
}
