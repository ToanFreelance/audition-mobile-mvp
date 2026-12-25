/** Dormant V2 sender ledger. Capture every ACTUAL resolved callback directly
 * in runtime, not React presentation state (batched renders can omit events).
 * Failure poisons entire telemetry; never truncate or alter gameplay scoring. */
import type { GameStats } from "../game/types";
import type { MultiplayerGameplayJudgementEvent } from "./gameplay-runtime";
import { MAX_V2_EVIDENCE_TURNS,MAX_V2_WIRE_BYTES,type JudgedTurnV2,type LiveScoreSnapshotV2 } from "./live-score-v2";

export class ResolvedV2ScoreLedger{
 private readonly matchId:string;
 private readonly participantId:string;
 private readonly roomId:string;
 private records:JudgedTurnV2[]=[];
 private invalid=false;
 private terminal:LiveScoreSnapshotV2|null=null;
 constructor(roomId:string,matchId:string,participantId:string){this.roomId=roomId;this.matchId=matchId;this.participantId=participantId;}
 append(event:MultiplayerGameplayJudgementEvent):void{
   if(this.invalid||this.terminal)return;
   const prior=this.records.at(-1);
   if(event.roomId!==this.roomId||event.matchId!==this.matchId||event.participantId!==this.participantId
     ||!Number.isSafeInteger(event.absoluteTurn)||event.absoluteTurn<0||event.absoluteTurn>=MAX_V2_EVIDENCE_TURNS
     ||(prior&&event.absoluteTurn<=prior.absoluteTurn)||this.records.length>=MAX_V2_EVIDENCE_TURNS
     ||!Number.isFinite(event.atSongTimeMs)||event.atSongTimeMs<0||(prior&&event.atSongTimeMs<prior.atSongTimeMs)
     ||!/^[a-f0-9]{8}$/.test(event.commandHash)){this.invalid=true;this.records=[];return;}
   this.records.push({absoluteTurn:event.absoluteTurn,judgement:event.judgement,commandHash:event.commandHash,atSongTimeMs:event.atSongTimeMs});
 }
 snapshot(stats:GameStats,perfectStreak:number,maxPerfectStreak:number):LiveScoreSnapshotV2|null{
   if(this.invalid)return null;
   if(this.terminal)return this.copy(this.terminal);
   return this.build(stats,perfectStreak,maxPerfectStreak,false);
 }
 finish(stats:GameStats,perfectStreak:number,maxPerfectStreak:number):void{
   if(this.invalid||this.terminal)return;
   this.terminal=this.build(stats,perfectStreak,maxPerfectStreak,true);
 }
 private build(stats:GameStats,perfectStreak:number,maxPerfectStreak:number,audioEnded:boolean):LiveScoreSnapshotV2|null{
   const value:LiveScoreSnapshotV2={scoringVersion:"danceup-scoring-v2",matchId:this.matchId,participantId:this.participantId,
     lastResolvedTurn:this.records.at(-1)?.absoluteTurn??-1,stats:{...stats},audioEnded,
     judgements:this.records.map(r=>({...r})),perfectStreak,maxPerfectStreak};
   if(new TextEncoder().encode(JSON.stringify(value)).length>MAX_V2_WIRE_BYTES){this.invalid=true;this.records=[];return null;}
   return value;
 }
 private copy(value:LiveScoreSnapshotV2):LiveScoreSnapshotV2{
   return {...value,stats:{...value.stats},judgements:value.judgements.map(r=>({...r}))};
 }
}
