import type { RoomState } from "./types";
import type { LobbyWarmupProgress } from "./lobby-asset-warmup";

export type WaitingPresentation = { rosterKey: string; mode: "real-actor" | "fallback"; allActorsReady: boolean };
export type WaitingPreparationTask = {
  key: string;
  /** Successful immutable resource CACHE HINT only; never a content proof. */
  remember?: boolean;
  run: (signal: AbortSignal) => Promise<boolean>;
};
export type WaitingPreparationStatus = LobbyWarmupProgress & {
  key: string; generation: number; phase: "warming" | "partial" | "ready";
};

export function waitingPreparationFingerprint(room: RoomState, fence: string): string {
  return JSON.stringify([fence, room.roomId, room.hostParticipantId, room.modeId,
    room.maxPlayers, room.selectedSongId, room.selectedStageId,
    [...room.slots].sort((a,b)=>a.slotIndex-b.slotIndex).map(s=>[s.slotIndex,s.state,s.state==="occupied"?s.participantId:null]),
    [...room.participants].sort((a,b)=>a.slotIndex-b.slotIndex || a.participantId.localeCompare(b.participantId)).map(p=>{
      const a=p.avatar;
      return [p.participantId,p.kind,p.role,p.slotIndex,a.characterAssetId??null,a.characterId,
        a.outfit.hairId??null,a.outfit.topId??null,a.outfit.bottomId??null,a.outfit.shoesId??null,
        [...a.accessoryIds],a.petId??null,a.titleId??null,a.m3Appearance?.hairStyle??null,
        a.m3Appearance?.hairColor??null,a.m3Appearance?.skinTone??null,
        a.m3Appearance?.m3Outfit.top??null,a.m3Appearance?.m3Outfit.bottom??null];
    })]);
}

type Job = {
  owner: object; generation: number; key: string; controller: AbortController;
  tasks: readonly WaitingPreparationTask[]; partial: boolean;
  report: (status: WaitingPreparationStatus) => void; timer: ReturnType<typeof setTimeout> | null;
  eligible: boolean;
};

/** One actual optional lane per document. Cancellation drops publication, not
 * the physical slot: an unabortable cache/native operation holds it until settled.
 * Mandatory frozen work never waits on this lane. No protocol readiness is minted. */
export class WaitingPreparationCoordinator {
  private current: Job | null = null;
  private active = false;
  private generation = 0;
  private stageSelection = "";
  private stageGeneration = 0;
  observe(stage: string): void {
    if (stage!==this.stageSelection) { this.stageSelection=stage; this.stageGeneration++; }
  }
  private hints = new Map<string, true>();
  begin(input: {
    owner: object; key: string; partial: boolean;
    tasks: (stageGeneration: number) => readonly WaitingPreparationTask[];
    report: Job["report"]; delayMs?: number;
  }): () => void {
    this.cancelCurrent();
    const job: Job = {
      owner: input.owner, generation: ++this.generation, key: input.key,
      controller: new AbortController(), tasks: input.tasks(this.stageGeneration),
      partial: input.partial, report: input.report, timer: null, eligible: false,
    };
    this.current = job;
    job.timer = setTimeout(() => { job.timer=null; job.eligible=true; void this.pump(); }, input.delayMs ?? 600);
    return () => { if (this.current === job) this.cancelCurrent(); };
  }
  cancel(owner: object): void { if (this.current?.owner === owner) this.cancelCurrent(); }
  private cancelCurrent(): void {
    const job = this.current;
    this.current = null;
    if (!job) return;
    if (job.timer !== null) clearTimeout(job.timer);
    job.controller.abort();
  }
  private async pump(): Promise<void> {
    const job = this.current;
    if (this.active || !job?.eligible) return;
    this.active = true;
    job.eligible = false;
    const valid = () => this.current === job && !job.controller.signal.aborted;
    const tasks = [...new Map(job.tasks.map(task=>[task.key,task])).values()];
    const progress = {completed:0,total:tasks.length,failed:0};
    const emit = (phase: WaitingPreparationStatus["phase"]) => {
      if (valid()) try { job.report({...progress,key:job.key,generation:job.generation,phase}); } catch { /* optional */ }
    };
    try {
      emit("warming");
      for (const task of tasks) {
        if (!valid()) break;
        let ok = false;
        try {
          ok = Boolean(task.remember && this.hints.has(task.key)) || await task.run(job.controller.signal);
        } catch { /* optional, never a protocol failure */ }
        if (!valid()) break;
        if (ok && task.remember) {
          this.hints.delete(task.key);
          this.hints.set(task.key,true);
          if (this.hints.size>128) this.hints.delete(this.hints.keys().next().value!);
        }
        progress.completed++;
        if (!ok) progress.failed++;
        emit("warming");
      }
      emit(job.partial || progress.failed ? "partial" : "ready");
    } finally {
      this.active=false;
      if (this.current !== job) void this.pump();
    }
  }
}
