import {isOfficialBossFrozenRoster} from "./boss-room-contract";
import { SCORE_ZONE_START, SCORE_ZONE_END, JUDGEMENT_SEGMENTS } from "../game/rhythm";
import { deriveDeterministicSeed } from "./determinism";
import { REVIEWED_SCORING_POLICIES_V2 } from "./reviewed-scoring-policy";
import type { ReviewedAudioIdentity } from "./types";
import { getGaugeTiming } from "../game/gauge-timing";
import { PERFECT_CENTER, RhythmEngine } from "../game/rhythm";
import {MultiplayerScoringV2Engine} from "../game/multiplayer-scoring-v2-engine";
import {selectFrozenScoringVersion,sealedScoringPin,type ScoringVersion,type FrozenScoringCapability} from "./scoring-version";
import { ResolvedV2ScoreLedger } from "./live-score-v2-ledger";
import type { LiveScoreSnapshotV2 } from "./live-score-v2";
import type { LiveScoreSnapshot } from "./live-score";
import {
  isGoldenFixedTurnCadence,
  missPenaltyTurns,
  successHiddenTurns,
  targetSpaceMs,
  turnDurationMs,
  zoneEntryMs,
  zoneExitMs,
} from "../game/solo-easy";
import type { Direction, GameStats, Judgement } from "../game/types";
import { afterFixedGridJudgement, describeSharedTurn, isSharedPreFinishRestTurn, normalizeFixedGridCursor } from "./determinism";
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

/** Identity of the command actually committed by the local gameplay view.
 * A presentation guard only: it cannot select a turn or confer scoring authority. */
export type VisibleGameplayInputTarget = Readonly<Pick<MultiplayerGameplaySnapshot,
  "matchId" | "participantId" | "activeCommandTurn" | "activeCommandHash">>;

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

  private acceptsVisibleInput(target: VisibleGameplayInputTarget | null | undefined) {
    // No target is the existing deterministic/runtime caller contract. The
    // view always supplies a committed visible target, or explicit null.
    return target === undefined || (target !== null
      && target.matchId === this.manifest.matchId && target.participantId === this.participantId
      && target.activeCommandTurn === this.activeCommandTurn
      && target.activeCommandHash === this.activeSharedTurn().commandHash);
  }

  handleVisibleDirection(direction: Direction, target: VisibleGameplayInputTarget | null) {
    return this.consumeDirection(direction, target ?? null);
  }

  handleVisibleSpace(target: VisibleGameplayInputTarget | null): Judgement | null {
    return this.consumeSpace(target ?? null);
  }

  handleDirection(direction: Direction) { return this.consumeDirection(direction, undefined); }

  private consumeDirection(direction: Direction, target: VisibleGameplayInputTarget | null | undefined) {
    this.advance();
    if (!this.started || this.audioEnded || !this.commandVisible || this.awaitingSpace
        || !this.acceptsVisibleInput(target)) return false;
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

  handleSpace(): Judgement | null { return this.consumeSpace(undefined); }

  private consumeSpace(target: VisibleGameplayInputTarget | null | undefined): Judgement | null {
    this.advance();
    if (!this.started || this.audioEnded || !this.commandVisible || !this.acceptsVisibleInput(target)) return null;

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

    if (isGoldenFixedTurnCadence(this.manifest.gameplay)) {
      const next=afterFixedGridJudgement(this.manifest,resolvedEvent);
      this.hiddenThroughTurn=Math.max(this.hiddenThroughTurn,next.turn-1);
      this.moveToActiveTurn(next.turn,next.reveal);
      return;
    }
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
    if (isGoldenFixedTurnCadence(this.manifest.gameplay)) {
      const fixed=normalizeFixedGridCursor(this.manifest,absoluteTurn,revealAtSongTimeMs);
      if(fixed.turn>absoluteTurn)this.hiddenThroughTurn=Math.max(this.hiddenThroughTurn,fixed.turn-1);
      this.activeCommandTurn=fixed.turn;
      this.revealAtSongTimeMs=fixed.reveal;
      this.commandIndex=0;
      this.awaitingSpace=false;
      this.commandVisible=false;
      this.resolvedActiveTurn=false;
      return;
    }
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

/** Official Boss mode deterministic policy v1. Separate from the frame-driven
 * local practice driver and from human capability/score submission paths.
 * The server must call computeOfficialBossTranscript only for its OWN frozen
 * verified manifest and reviewed media. Client-computed stats are projection only. */
export const OFFICIAL_BOSS_INPUT_POLICY = "boss-mixed-authored-v1" as const;
const OFFICIAL_BOSS_MODE = "boss-easy-battle";
const OFFICIAL_BOSS_INTENTS = ["perfect", "perfect", "great", "cool", "bad", "miss", "great", "perfect"] as const;
const OFFICIAL_BOSS_GAP_MS = 28;
const OFFICIAL_BOSS_MAX_TURNS = 512;
const OFFICIAL_BOSS_FRESH_MS = 950;

type OfficialBossInput = Readonly<{ atSongTimeMs:number; absoluteTurn:number } &
  ({kind:"direction";direction:Direction}|{kind:"space"})>;
type OfficialBossResolved = Readonly<{
  event: Readonly<MultiplayerGameplayJudgementEvent>;
  stats: Readonly<GameStats>;
  maxPerfectStreak: number;
}>;
export type OfficialBossTranscript = Readonly<{
  policy: typeof OFFICIAL_BOSS_INPUT_POLICY;
  roomId:string; matchId:string; bossId:string; durationMs:number; bpmExact:number;
  finishRestTurns:number;
  inputs: readonly OfficialBossInput[];
  events: readonly OfficialBossResolved[];
  finalStats: Readonly<GameStats>;
  finalMaxPerfectStreak:number;
}>;
const issuedBossTranscripts = new WeakSet<OfficialBossTranscript>();

function reviewedOfficialBossId(m:MatchManifest,media:ReviewedAudioIdentity) {
  const bad=()=>{throw Error("Unreviewed official Boss manifest/content.");};
  if(!m||!m.gameplay||!m.content||m.manifestVersion!==1||
    typeof m.roomId!=="string"||m.roomId.length===0||m.roomId.length>128||m.roomId.startsWith("local-practice-")||
    typeof m.matchId!=="string"||m.matchId.length===0||m.matchId.length>128||m.matchId.startsWith("practice-")||
    !Number.isSafeInteger(m.roomRevision)||m.roomRevision<1||
    m.gameplay.modeId!==OFFICIAL_BOSS_MODE||!Object.prototype.hasOwnProperty.call(m.gameplay,"scoringVersion")||m.gameplay.scoringVersion!=="danceup-scoring-v2"||
    !Number.isSafeInteger(m.gameplay.seed)||m.gameplay.seed<0||m.gameplay.seed>0xffffffff||
    !Array.isArray(m.participants)||m.participants.length<2||m.participants.length>5||!isOfficialBossFrozenRoster(m)) return bad();
  const {gameplay:g,content:c}=m;
  const equal=(a:readonly number[],b:readonly number[])=>Array.isArray(a)&&a.length===b.length&&b.every((v,i)=>a[i]===v);
  // Same reviewed gameplay rules and media; only mode is explicitly distinct.
  // No client-provided or ad hoc BPM, chart, duration, config or arbitrary song.
  if(!media||!REVIEWED_SCORING_POLICIES_V2.some(p=>
    p.songId===c.songId&&p.audioVersion===c.audioVersion&&p.audioHash===c.audioHash&&
    p.chartVersion===c.chartVersion&&p.chartHash===c.chartHash&&
    p.configVersion===g.configVersion&&p.configHash===g.configHash&&
    p.bpmExact===g.bpmExact&&p.spaceStartMs===g.spaceStartMs&&
    p.finishRestTurns===g.finishRestTurns&&equal(g.sequenceCounts,p.sequenceCounts)&&
    equal(g.commandLengths,p.commandLengths)&&
    p.reviewedAudio.sha256===media.sha256&&p.reviewedAudio.durationMs===media.durationMs)) return bad();
  if(Math.ceil(media.durationMs/turnDurationMs(g.bpmExact))+3>OFFICIAL_BOSS_MAX_TURNS) return bad();
  const ids=new Set<string>(),slots=new Set<number>();
  let hosts=0,humans=0,bosses=0;
  const bossId="boss-"+m.roomId;
  for(const p of m.participants) {
    if(!p||typeof p.participantId!=="string"||!p.participantId||p.participantId.length>160||
      !Number.isInteger(p.slotIndex)||p.slotIndex<0||p.slotIndex>4||
      ids.has(p.participantId)||slots.has(p.slotIndex)) return bad();
    ids.add(p.participantId);slots.add(p.slotIndex);
    if(p.kind==="bot") {
      if(p.participantId!==bossId||p.role!=="guest"||p.slotIndex!==1||
        p.botProfile!=="mixed"||p.accountLevel!==undefined||
        p.avatar?.characterAssetId!=="m3-drophunter"||p.avatar?.characterId!=="m3-drophunter") return bad();
      bosses++;
    }else if(p.kind==="human") {
      if((p.role!=="host"&&p.role!=="guest")||p.participantId.startsWith("boss-")||p.botProfile!==undefined) return bad();
      humans++;if(p.role==="host")hosts++;
    }else return bad();
  }
  if(hosts!==1||humans<1||humans>4||bosses!==1) return bad();
  return bossId;
}

/** Pure, bounded simulation of authored INPUT times through the exact shared
 * runtime and its V2 engine. No RAF, wall clock, timers, fake human ledger,
 * scoring capability, socket, score evidence or submitted result is consulted.
 * Planned miss issues no input; normal authored expiry resolves the miss.
 * Server acceptance/finalization remains outside this computation. */
export function computeOfficialBossTranscript(manifest:MatchManifest, media:ReviewedAudioIdentity):OfficialBossTranscript {
  const bossId=reviewedOfficialBossId(manifest,media);
  const durationMs=media.durationMs,bpm=manifest.gameplay.bpmExact,turnMs=turnDurationMs(bpm);
  let now=0,ordinal=0;
  const inputs:OfficialBossInput[]=[],events:OfficialBossResolved[]=[];
  const runtime:SharedGameplayInputRuntime = new SharedGameplayInputRuntime(manifest,bossId,{
    onJudgement(event){
      const previous=events[events.length-1]?.event;
      if(event.atSongTimeMs<0||event.atSongTimeMs>=durationMs||
        (previous&&(event.absoluteTurn<=previous.absoluteTurn||event.atSongTimeMs<previous.atSongTimeMs))||
        events.length>=OFFICIAL_BOSS_MAX_TURNS) throw Error("Official Boss event invariant.");
      events.push(Object.freeze({event:Object.freeze({...event}),stats:Object.freeze(runtime.stats),
        maxPerfectStreak:runtime.maxPerfectStreak}));
    },
  },"danceup-scoring-v2");
  runtime.setTimeSource(()=>now);runtime.start();
  const move=(time:number)=>{
    if(!Number.isFinite(time)||time<now||time>durationMs)throw Error("Official Boss time invariant.");
    now=time;runtime.advance();return runtime.snapshot();
  };
  // The real runtime resolves expiry strictly AFTER zoneExit; visit the next
  // representable-enough instant (<.000001ms away), never schedule late input.
  const expire=(exit:number)=>move(Math.min(durationMs,exit+0.000001));
  for(let guard=0;now<durationMs;guard++){
    if(guard>=OFFICIAL_BOSS_MAX_TURNS*3)throw Error("Official Boss simulation bound.");
    let s=runtime.snapshot();
    if(!s.commandVisible&&s.revealAtSongTimeMs>now)s=move(Math.min(durationMs,s.revealAtSongTimeMs));
    if(now===durationMs)break;
    const turn=describeSharedTurn(manifest,s.activeCommandTurn);
    const exit=zoneExitMs(turn.targetSpaceMs,bpm);
    if(!s.commandVisible){
      if(exit<now)throw Error("Official Boss progress invariant.");
      expire(exit);continue;
    }
    if(turn.roomRest||isSharedPreFinishRestTurn(manifest,turn.absoluteTurn)||
      turn.commandHash!==s.activeCommandHash||turn.targetSpaceMs!==s.activeTargetSpaceMs)
      throw Error("Official Boss command invariant.");
    const intent=OFFICIAL_BOSS_INTENTS[ordinal++%OFFICIAL_BOSS_INTENTS.length];
    if(intent==="miss"){expire(exit);continue;}
    const offset=intent==="great"?1:intent==="cool"?2:intent==="bad"?3:0;
    const seed=deriveDeterministicSeed(manifest.gameplay.seed,turn.absoluteTurn,"boss-input:"+bossId);
    const band=(SCORE_ZONE_END-SCORE_ZONE_START)/JUDGEMENT_SEGMENTS;
    const spaceAt=turn.targetSpaceMs+offset*band*(seed%2===0?-1:1)/100*turnMs;
    // No judgement at/after AUDIO END; do not invent an ending Miss.
    if(spaceAt>=durationMs){move(durationMs);break;}
    if(spaceAt<zoneEntryMs(turn.targetSpaceMs,bpm)||spaceAt>exit||
      now+(turn.command.length-1)*OFFICIAL_BOSS_GAP_MS>spaceAt)throw Error("Official Boss input window invariant.");
    const first=now;
    for(let i=0;i<turn.command.length;i++){
      s=move(first+i*OFFICIAL_BOSS_GAP_MS);
      if(!s.commandVisible||s.activeCommandTurn!==turn.absoluteTurn||s.completedDirections!==i)
        throw Error("Official Boss direction cursor invariant.");
      const direction=turn.command[i].requiredDirection;
      if(!runtime.handleDirection(direction))throw Error("Official Boss direction invariant.");
      inputs.push(Object.freeze({kind:"direction",atSongTimeMs:now,absoluteTurn:turn.absoluteTurn,direction}));
    }
    s=move(spaceAt);
    if(!s.commandVisible||s.activeCommandTurn!==turn.absoluteTurn||!s.awaitingSpace)
      throw Error("Official Boss space cursor invariant.");
    inputs.push(Object.freeze({kind:"space",atSongTimeMs:now,absoluteTurn:turn.absoluteTurn}));
    if(runtime.handleSpace()!==intent)throw Error("Official Boss judged input invariant.");
    if(inputs.length>OFFICIAL_BOSS_MAX_TURNS*10)throw Error("Official Boss input bound.");
  }
  move(durationMs);runtime.markAudioEnded();runtime.setTimeSource(null);
  const transcript=Object.freeze({policy:OFFICIAL_BOSS_INPUT_POLICY,roomId:manifest.roomId,
    matchId:manifest.matchId,bossId,durationMs,bpmExact:bpm,finishRestTurns:manifest.gameplay.finishRestTurns,
    inputs:Object.freeze(inputs),events:Object.freeze(events),finalStats:Object.freeze(runtime.stats),
    finalMaxPerfectStreak:runtime.maxPerfectStreak});
  issuedBossTranscripts.add(transcript);
  return transcript;
}

/** Per-document, per-match observation only. Call with actual local song-time,
 * and present only when the caller has a current, visible, actually playing
 * schedule. Recompute transcript from frozen manifest, never admit serialized
 * client score or remote bot events. A skip consumes older cues; a regression
 * invalidates this projector rather than replaying a previous animation.
 * The in-process provenance fence is not a server authority credential. */
export function createOfficialBossProjection(transcript:OfficialBossTranscript) {
  if(!issuedBossTranscripts.has(transcript))throw Error("Uncomputed Boss transcript.");
  const zero:Readonly<GameStats>=Object.freeze({score:0,combo:0,maxCombo:0,perfect:0,great:0,cool:0,bad:0,miss:0});
  let cursor=-1,lastTime=-1,closed=false;
  return {
    sample(nowSongTimeMs:number,allowPresentation:boolean,scope:Pick<OfficialBossTranscript,"roomId"|"matchId"|"bossId">){
      if(closed)return null;
      if(!scope||scope.roomId!==transcript.roomId||scope.matchId!==transcript.matchId||scope.bossId!==transcript.bossId||
        !Number.isFinite(nowSongTimeMs)||nowSongTimeMs<0||nowSongTimeMs<lastTime||nowSongTimeMs>transcript.durationMs){
        closed=true;return null;
      }
      lastTime=nowSongTimeMs;
      const previous=cursor;
      while(cursor+1<transcript.events.length&&transcript.events[cursor+1].event.atSongTimeMs<=nowSongTimeMs)cursor++;
      const latest=cursor<0?undefined:transcript.events[cursor];
      let presentation:Readonly<MultiplayerGameplayJudgementEvent>|null=null;
      let actionUntilSongTimeMs:number|null=null;
      let playbackUntilSongTimeMs:number|null=null;
      if(latest&&cursor>previous&&allowPresentation&&nowSongTimeMs<transcript.durationMs){
        const e=latest.event;
        const until=Math.min(transcript.durationMs,zoneEntryMs(e.targetSpaceMs+
          (1+(e.isFinish?transcript.finishRestTurns:0))*turnDurationMs(transcript.bpmExact),transcript.bpmExact));
        if(nowSongTimeMs-e.atSongTimeMs<OFFICIAL_BOSS_FRESH_MS&&nowSongTimeMs<until){
          presentation=e;actionUntilSongTimeMs=until;
          // Keep admission/label freshness unchanged. A normal Boss dance
          // loops like the local dancer until the NEXT genuine resolved cue,
          // including authored hidden/rest slots. Missing a later visual cue
          // still ends this playback at its immutable timestamp.
          if(e.judgement!=="miss"&&!e.isFinish){
            const nextAt=transcript.events[cursor+1]?.event.atSongTimeMs??transcript.durationMs;
            if(Number.isFinite(nextAt)&&nextAt>=until&&nextAt<=transcript.durationMs)
              playbackUntilSongTimeMs=nextAt;
          }
        }
      }
      return {stats:latest?.stats??zero,perfectStreak:latest?.event.perfectStreak??0,
        maxPerfectStreak:latest?.maxPerfectStreak??0,presentation,actionUntilSongTimeMs,playbackUntilSongTimeMs};
    },
    close(){closed=true;},
  };
}
