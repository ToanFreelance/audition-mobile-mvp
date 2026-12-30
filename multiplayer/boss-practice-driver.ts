import { PERFECT_CENTER, SCORE_ZONE_END, SCORE_ZONE_START, JUDGEMENT_SEGMENTS } from "../game/rhythm";
import { turnDurationMs } from "../game/solo-easy";
import { deriveDeterministicSeed, describeSharedTurn } from "./determinism";
import { LocalBossPracticeRuntime } from "./gameplay-runtime";
import { BOSS_PRACTICE_MODE, assertLocalBossPracticeManifest } from "./boss-practice-contract";
import type { BotProfile, MatchManifest } from "./types";

/** Isolated local practice only. This is NOT a canonical room mode or a human scoring capability. */
type PracticeIntent = "perfect" | "great" | "cool" | "bad" | "miss";
const MIXED: readonly PracticeIntent[] = ["perfect", "perfect", "great", "cool", "bad", "miss", "great", "perfect"];
const GAP_MS = 28;
type InputPlan = { turn: number; intent: PracticeIntent; spaceAt: number; nextDirectionAt: number };

/** Plan attempt time from the existing judgement band centers, not an outcome.
 * Runtime still judges at the actual current media time. A late frame can
 * turn a planned Perfect into a genuine different judgement or Miss.
 */
function plannedSpaceTime(manifest: MatchManifest, botId: string, turn: number, ordinal: number, profile: BotProfile) {
  const seed = deriveDeterministicSeed(manifest.gameplay.seed, turn, `boss-input:${botId}`);
  const intent: PracticeIntent = profile === "perfect" ? "perfect" :
    profile === "mixed" ? MIXED[ordinal % MIXED.length] : "miss";
  const offset = intent === "great" ? 1 : intent === "cool" ? 2 : intent === "bad" ? 3 : 0;
  const band = (SCORE_ZONE_END - SCORE_ZONE_START) / JUDGEMENT_SEGMENTS;
  const deltaGauge = offset * band * (seed % 2 === 0 ? -1 : 1);
  const target = describeSharedTurn(manifest, turn).targetSpaceMs;
  const centered = target + (PERFECT_CENTER + deltaGauge - PERFECT_CENTER) / 100 * turnDurationMs(manifest.gameplay.bpmExact);
  return { intent, spaceAt: centered };
}

/**
 * Drives only the existing runtime's public direction/SPACE input methods.
 * No media clock, timer, replay, judgement/score writes, network or lifecycle
 * authority. The caller ticks once on the real gameplay frame and owns the
 * freshly constructed runtime, shared media clock, and natural AUDIO END.
 * This core uses the pure current V2 scorer without any canonical seal/ledger.
 */
export class BossPracticeInputDriver {
  private readonly profile: BotProfile;
  private planned: InputPlan | null = null;
  private ordinal = 0;
  private lastObservedTurn = -1;
  private seenStarted = false;
  private closed = false;
  constructor(
    private readonly manifest: MatchManifest,
    private readonly botId: string,
    private readonly runtime: LocalBossPracticeRuntime,
  ) {
    assertLocalBossPracticeManifest(manifest);
    const humans = manifest.participants.filter(x => x.kind === "human");
    const bots = manifest.participants.filter(x => x.kind === "bot");
    const bot = bots[0];
    const snapshot = runtime.snapshot();
    if (manifest.gameplay.modeId !== BOSS_PRACTICE_MODE || "scoringVersion" in manifest.gameplay ||
      manifest.participants.length !== 2 || humans.length !== 1 || bots.length !== 1 ||
      humans[0].role !== "host" || bot.participantId !== botId || bot.role !== "guest" ||
      humans[0].participantId === botId || humans[0].slotIndex === bot.slotIndex ||
      !bot.botProfile || !["perfect","miss","mixed","passive"].includes(bot.botProfile) ||
      snapshot.matchId !== manifest.matchId || snapshot.participantId !== botId ||
      !(runtime instanceof LocalBossPracticeRuntime) || snapshot.started || snapshot.audioEnded) {
      throw new Error("Boss driver requires a fresh isolated local practice runtime.");
    }
    this.profile = bot.botProfile;
  }

  tick() {
    if (this.closed) return;
    const s = this.runtime.snapshot();
    if (s.matchId !== this.manifest.matchId || s.participantId !== this.botId ||
        s.audioEnded || (this.seenStarted && !s.started)) {
      this.closed = true;
      return;
    }
    if (!s.started) return;
    this.seenStarted = true;
    if (s.activeCommandTurn < this.lastObservedTurn) {
      this.closed = true;
      return;
    }
    this.lastObservedTurn = s.activeCommandTurn;
    if (!s.commandVisible) return;
    const turn = describeSharedTurn(this.manifest, s.activeCommandTurn);
    if (turn.roomRest || turn.commandHash !== s.activeCommandHash ||
        turn.targetSpaceMs !== s.activeTargetSpaceMs) {
      this.closed = true;
      return;
    }
    if (!this.planned || this.planned.turn !== turn.absoluteTurn) {
      const plan = plannedSpaceTime(this.manifest, this.botId, turn.absoluteTurn, this.ordinal++, this.profile);
      this.planned = { turn: turn.absoluteTurn, ...plan, nextDirectionAt: s.songTimeMs };
    }
    const plan = this.planned;
    // A planned Miss means no action. The normal runtime owns expiry/penalty.
    if (plan.intent === "miss") return;
    if (!s.awaitingSpace && s.completedDirections < turn.command.length && s.songTimeMs >= plan.nextDirectionAt) {
      // At most one actual direction per tick, including reversed Finish token.
      this.runtime.handleDirection(turn.command[s.completedDirections].requiredDirection);
      plan.nextDirectionAt = s.songTimeMs + GAP_MS;
      return;
    }
    if (s.awaitingSpace && s.songTimeMs >= plan.spaceAt) {
      this.runtime.handleSpace();
      // No retry at an older time. Runtime resolves or advances by current time.
    }
  }
}
