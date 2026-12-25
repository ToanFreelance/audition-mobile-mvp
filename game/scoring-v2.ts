export type V2Judgement="perfect"|"great"|"cool"|"bad"|"miss";
export type V2Award={delta:number;nextScore:number;nextPerfectStreak:number};
const PERFECT_BASE=[1200,1500,1800,2100,2400,5400,6400,7400,8400] as const;
/** Pure arithmetic only. Caller must validate frozen scoring version and actual judged
 * command level/turn once, reject rests/duplicate/end, then apply all changes atomically. */
export function calculateScoringV2Award(level:number,judgement:V2Judgement,
 priorPerfectStreak:number,currentScore:number):V2Award|null{
 if(!Number.isInteger(level)||level<1||level>9
   ||!Number.isSafeInteger(priorPerfectStreak)||priorPerfectStreak<0
   ||!Number.isSafeInteger(currentScore)||currentScore<0)return null;
 const base=PERFECT_BASE[level-1];
 const nextPerfectStreak=judgement==="perfect"?priorPerfectStreak+1:0;
 if(!Number.isSafeInteger(nextPerfectStreak))return null;
 let delta:number;
 switch(judgement){
 case "perfect":
   // Every approved base is even. Avoid the larger intermediate base*(N+1).
   if(!Number.isSafeInteger(nextPerfectStreak+1))return null;
   delta=(base/2)*(nextPerfectStreak+1);
   break;
 case "great":delta=base*3/4;break;
 case "cool":delta=base/2;break;
 case "bad":delta=base*7/20;break;
 case "miss":delta=0;break;
 default:return null;
 }
 const nextScore=currentScore+delta;
 if(!Number.isSafeInteger(delta)||delta<0||!Number.isSafeInteger(nextScore))return null;
 return {delta,nextScore,nextPerfectStreak};
}