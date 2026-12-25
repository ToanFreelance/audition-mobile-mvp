import {judgementFromGaugePercent} from "./rhythm";
import type {Judgement,GameStats} from "./types";
import {calculateScoringV2Award} from "./scoring-v2";

/** Local V2-only engine. Never used by generic RhythmEngine/Solo/V1. */
export class MultiplayerScoringV2Engine {
 private state:GameStats={score:0,combo:0,maxCombo:0,perfect:0,great:0,cool:0,bad:0,miss:0};
 private lastResolvedTurn=-1;
 private streak=0;
 private peakStreak=0;
 private sealed=false;
 get stats():GameStats{return {...this.state};}
 get perfectStreak(){return this.streak;}
 get maxPerfectStreak(){return this.peakStreak;}
 seal(){this.sealed=true;}
 judgeMove(turn:number,gaugePercent:number,level:number):Judgement|null{
   if(this.sealed||!Number.isSafeInteger(turn)||turn<=this.lastResolvedTurn||!Number.isFinite(gaugePercent))return null;
   const judgement=judgementFromGaugePercent(gaugePercent);
   if(!judgement)return null;
   return this.apply(turn,level,judgement)?judgement:null;
 }
 missMove(turn:number,level:number):boolean{return this.apply(turn,level,"miss");}
 private apply(turn:number,level:number,judgement:Judgement):boolean{
   if(this.sealed||!Number.isSafeInteger(turn)||turn<=this.lastResolvedTurn)return false;
   const award=calculateScoringV2Award(level,judgement,this.streak,this.state.score);
   const counter=this.state[judgement]+1;
   const combo=judgement==="miss"?0:this.state.combo+1;
   if(!award||!Number.isSafeInteger(counter)||!Number.isSafeInteger(combo))
     throw new Error("Scoring V2 invariant failed; award not committed.");
   const next:GameStats={...this.state,[judgement]:counter,score:award.nextScore,combo,maxCombo:Math.max(this.state.maxCombo,combo)};
   this.state=next;
   this.streak=award.nextPerfectStreak;
   this.peakStreak=Math.max(this.peakStreak,this.streak);
   this.lastResolvedTurn=turn;
   return true;
 }
}