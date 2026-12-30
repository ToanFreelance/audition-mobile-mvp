import type { Direction, GameStats } from "../game/types";
import type { WebAudioTransport } from "../game/web-audio-transport";
import type { CharacterPresentationEvent } from "../components/character/character-types";
import { createMultiplayerCharacterPresentationEvent } from "../components/character/choreography";
import { remoteActionUntilMs } from "./remote-judgement";
import { describeSharedTurn } from "./determinism";
import { freezeLocalBossPracticeManifest } from "./boss-practice-contract";
import { LocalBossPracticeRuntime, type MultiplayerGameplayJudgementEvent } from "./gameplay-runtime";
import { BossPracticeInputDriver } from "./boss-practice-driver";
import type { MatchManifest } from "./types";

type PracticeClock = Pick<WebAudioTransport,"getCurrentTimeMs"|"durationMs"|"playing"|"naturallyEnded">;
export type BossPracticeResult = Readonly<{
  winner: "human" | "boss" | "tie";
  human: Readonly<GameStats>; boss: Readonly<GameStats>;
  humanMaxPerfectStreak: number; bossMaxPerfectStreak: number;
}>;
type PracticeCallbacks = {
  onPresentation?: (participantId: string, event: CharacterPresentationEvent) => void;
};

/**
 * Noncanonical one-transport controller. The authenticated practice route
 * owns verified content, actual gesture/schedule, scene readiness, one RAF,
 * and transport disposal. This object only consumes that actual media clock.
 * It has no room, server, socket, score evidence, receipt or reward calls.
 */
export class LocalBossPracticeSession {
  private readonly human: LocalBossPracticeRuntime;
  private readonly boss: LocalBossPracticeRuntime;
  private readonly driver: BossPracticeInputDriver;
  private state: "prepared"|"playing"|"ended"|"stopped" = "prepared";
  private terminal: BossPracticeResult | null = null;
  readonly manifest: MatchManifest;

  constructor(manifest: MatchManifest,
      private readonly clock: PracticeClock, private readonly callbacks: PracticeCallbacks={}) {
    this.manifest=freezeLocalBossPracticeManifest(manifest);
    const h = this.manifest.participants.find(p => p.kind==="human")!;
    const b = this.manifest.participants.find(p => p.kind==="bot")!;
    this.human = new LocalBossPracticeRuntime(this.manifest,h.participantId,{onJudgement:event=>this.present(event)});
    this.boss = new LocalBossPracticeRuntime(this.manifest,b.participantId,{onJudgement:event=>this.present(event)});
    const read = () => clock.getCurrentTimeMs();
    this.human.setTimeSource(read);
    this.boss.setTimeSource(read);
    this.driver = new BossPracticeInputDriver(this.manifest,b.participantId,this.boss);
  }

  private present(event: MultiplayerGameplayJudgementEvent) {
    if (this.state!=="playing" || !this.clock.playing || this.clock.naturallyEnded || !this.callbacks.onPresentation) return;
    if (event.matchId!==this.manifest.matchId || event.roomId!==this.manifest.roomId ||
        !this.manifest.participants.some(p=>p.participantId===event.participantId)) return;
    const turn=describeSharedTurn(this.manifest,event.absoluteTurn);
    if (turn.roomRest || turn.commandHash!==event.commandHash || turn.targetSpaceMs!==event.targetSpaceMs ||
        turn.level!==event.level || turn.isFinish!==event.isFinish) return;
    const now=this.clock.getCurrentTimeMs();
    const until=remoteActionUntilMs(event.targetSpaceMs,this.manifest.gameplay.bpmExact,
      this.clock.durationMs,event.isFinish?this.manifest.gameplay.finishRestTurns:0);
    // Delayed frame: do not replay a stale dance or action. Original
    // authored at/expiry preserved, Stage3D also enforces label lifetime.
    if(!Number.isFinite(now)||!Number.isFinite(event.atSongTimeMs)||event.atSongTimeMs>now||now>=until)return;
    const presentation=createMultiplayerCharacterPresentationEvent(
      event.absoluteTurn+1,event.judgement,{atMs:event.atSongTimeMs,absoluteTurn:event.absoluteTurn,
        level:event.level,isFinish:event.isFinish},this.manifest.gameplay.seed);
    try { this.callbacks.onPresentation(event.participantId,{...presentation,
      presentationPerfectStreak:event.perfectStreak,remoteActionUntilSongTimeMs:until}); }
    catch { /* Presentation failure never interrupts real input or scoring. */ }
  }

  /** Only after caller has positively scheduled the real prepared audio. */
  start() {
    if(this.state!=="prepared"||!this.clock.playing||this.clock.naturallyEnded||
      !Number.isFinite(this.clock.durationMs)||this.clock.durationMs<=0)
      throw Error("Practice audio is not ready.");
    this.state="playing";
    this.human.start();
    this.boss.start();
  }

  tick() {
    if(this.state!=="playing")return;
    if(this.clock.naturallyEnded) {
      this.state="ended";
      this.human.markAudioEnded();
      this.boss.markAudioEnded();
      const human=Object.freeze(this.human.stats),boss=Object.freeze(this.boss.stats);
      this.terminal=Object.freeze({winner:human.score===boss.score?"tie":human.score>boss.score?"human":"boss",
        human,boss,humanMaxPerfectStreak:this.human.maxPerfectStreak,bossMaxPerfectStreak:this.boss.maxPerfectStreak});
      return;
    }
    if(!this.clock.playing) return;
    // One caller frame; both observe the transport's own audio time.
    this.human.advance();
    this.driver.tick();
  }

  snapshots() {
    return { human:this.human.snapshot(), boss:this.boss.snapshot() };
  }

  handleHumanDirection(direction: Direction) {
    if(this.state==="playing" && this.clock.playing && !this.clock.naturallyEnded)
      return this.human.handleDirection(direction);
    return false;
  }

  handleHumanSpace() {
    if(this.state==="playing" && this.clock.playing && !this.clock.naturallyEnded)
      return this.human.handleSpace();
    return null;
  }

  get result(): BossPracticeResult|null {return this.terminal;}

  stop() {
    if(this.state==="stopped")return;
    // An interrupted attempt must not become a completed result.
    this.state="stopped";
    this.human.stop();
    this.boss.stop();
    this.human.setTimeSource(null);
    this.boss.setTimeSource(null);
  }
}
