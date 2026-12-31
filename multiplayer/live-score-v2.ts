/** LOCAL DRAFT only: peer metadata is provisional/untrusted. No score, rank
 * or reward authority. The canonical frozen server scoring pin does not exist
 * yet; public V2 admission stays hard disabled. */
import type { GameStats, Judgement } from "../game/types";
import { getGaugeTiming } from "../game/gauge-timing";
import { PERFECT_CENTER, judgementFromGaugePercent } from "../game/rhythm";
import { isGoldenFixedTurnCadence, missPenaltyTurns, successHiddenTurns, targetSpaceMs, turnDurationMs, zoneEntryMs, zoneExitMs } from "../game/solo-easy";
import { afterFixedGridJudgement, describeSharedTurn, isSharedPreFinishRestTurn, normalizeFixedGridCursor } from "./determinism";
import { calculateScoringV2Award } from "../game/scoring-v2";
import type { MatchManifest } from "./types";
import {sameCanonicalFrozenScoringPin,type CanonicalFrozenScoringPin} from "./scoring-pin";
import {MAX_V2_EVIDENCE_TURNS,MAX_V2_WIRE_BYTES,turnBudget,isV2WirePreflightEligible} from "./scoring-evidence-budget";
export {MAX_V2_EVIDENCE_TURNS,MAX_V2_WIRE_BYTES,isV2WirePreflightEligible} from "./scoring-evidence-budget";
import { acceptLiveScoreSnapshot, type LiveScoreSnapshot } from "./live-score";
import { isRoomTransportEnvelope } from "./transport";
import { selectFrozenScoringVersion,sealedScoringPin,type FrozenScoringCapability } from "./scoring-version";

export type JudgedTurnV2={absoluteTurn:number;judgement:Judgement;commandHash:string;atSongTimeMs:number};
export type LiveScoreSnapshotV2={
 scoringVersion:"danceup-scoring-v2";matchId:string;participantId:string;lastResolvedTurn:number;
 stats:GameStats;audioEnded:boolean;judgements:readonly JudgedTurnV2[];
 perfectStreak:number;maxPerfectStreak:number;
};
export type ProvisionalScorePin=CanonicalFrozenScoringPin & {scoringVersion:"danceup-scoring-v2"};
export const V2_TERMINAL_REPAIR_GRACE_MS=2500; // existing cumulative repair cadence
// Never infer V2 from peer payload, host-generated config label/hash, or
// public snapshot. This must stay false pending exact server declaration.
export function peerScoringV2DraftEnabled():boolean{return true;}
const statsKeys=["score","combo","maxCombo","perfect","great","cool","bad","miss"] as const;
const evidenceKeys=["absoluteTurn","judgement","commandHash","atSongTimeMs"] as const;
const scoreKeys=["scoringVersion","matchId","participantId","lastResolvedTurn","stats","audioEnded","judgements","perfectStreak","maxPerfectStreak"] as const;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,ks:readonly string[])=>Object.keys(v).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const safe=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const judgement=(v:unknown):v is Judgement=>v==="perfect"||v==="great"||v==="cool"||v==="bad"||v==="miss";
const id=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=128;
const sameTurn=(a:JudgedTurnV2,b:JudgedTurnV2)=>evidenceKeys.every(k=>a[k]===b[k]);
export function isHistoricalPeerScoreV1(manifest:MatchManifest):boolean{try{return selectFrozenScoringVersion(manifest)==="danceup-scoring-v1"}catch{return false}}
/** Rebuild the complete expected tuple from the exact frozen manifest plus
 * separately reviewed media and the canonical outer start/epoch. This does
 * not mint authority: the caller must hold the actual server-issued pin. */
function exactPinnedManifest(manifest:MatchManifest,pin:ProvisionalScorePin,expectedCanonicalPin:ProvisionalScorePin,startRevision:number|undefined,epochMs:number):CanonicalFrozenScoringPin|null{
 if(!safe(startRevision)||startRevision<1||!safe(epochMs)||epochMs<1)return null;
 const c=manifest.content,g=manifest.gameplay;
 const expected:CanonicalFrozenScoringPin={scoringVersion:"danceup-scoring-v2",roomId:manifest.roomId,matchId:manifest.matchId,roomRevision:manifest.roomRevision,
   startRevision,epochMs,seed:g.seed,songId:c.songId,audioVersion:c.audioVersion,audioHash:c.audioHash,chartVersion:c.chartVersion,chartHash:c.chartHash,
   configVersion:g.configVersion,configHash:g.configHash,modeId:g.modeId,bpmExact:g.bpmExact,spaceStartMs:g.spaceStartMs,
   sequenceCounts:g.sequenceCounts,commandLengths:g.commandLengths,finishRestTurns:g.finishRestTurns,reviewedAudio:expectedCanonicalPin.reviewedAudio};
 return sameCanonicalFrozenScoringPin(expectedCanonicalPin,expected)&&sameCanonicalFrozenScoringPin(pin,expectedCanonicalPin)&&isV2WirePreflightEligible(manifest,expectedCanonicalPin.reviewedAudio)?expected:null;
}
export function verifiedPeerV2ScopeKey(manifest:MatchManifest,pin:ProvisionalScorePin|null|undefined,expectedCanonicalPin:ProvisionalScorePin|null|undefined,startRevision:number|undefined,epochMs:number,capability:FrozenScoringCapability|null|undefined,localParticipantId:string):string|null{
 if(!peerScoringV2DraftEnabled()||!pin||!expectedCanonicalPin)return null;
 try{const sealed=sealedScoringPin(capability);if(selectFrozenScoringVersion(manifest,capability,{actorId:localParticipantId,phase:"countdown",epochMs})!=="danceup-scoring-v2"||!sealed||!sameCanonicalFrozenScoringPin(sealed,expectedCanonicalPin))return null;
   const exact=exactPinnedManifest(manifest,pin,expectedCanonicalPin,startRevision,epochMs);
   return exact?JSON.stringify(exact):null;
 }catch{return null;}
}

type Cursor={turn:number;reveal:number};
/** Mirrors only the existing authored runtime appearance/reveal transition.
 * Does not control the actual shared clock, commands, or suppression. */
function move(manifest:MatchManifest,turn:number,reveal:number):Cursor{
 if(isGoldenFixedTurnCadence(manifest.gameplay))return normalizeFixedGridCursor(manifest,turn,reveal);
 const g=manifest.gameplay,reserve=isSharedPreFinishRestTurn(manifest,turn),command=reserve?turn+1:turn;
 const afterReserve=reserve||(command>0&&isSharedPreFinishRestTurn(manifest,command-1));
 return {turn:command,reveal:Math.max(0,afterReserve?targetSpaceMs(g.spaceStartMs,g.bpmExact,command-1):reveal)};
}
function afterJudgement(manifest:MatchManifest,previous:JudgedTurnV2):Cursor{
 if(isGoldenFixedTurnCadence(manifest.gameplay))return afterFixedGridJudgement(manifest,previous);
 const g=manifest.gameplay,active=describeSharedTurn(manifest,previous.absoluteTurn);
 if(active.isFinish){const next=previous.absoluteTurn+g.finishRestTurns+1;return move(manifest,next,targetSpaceMs(g.spaceStartMs,g.bpmExact,next-1));}
 const hiddenRequested=previous.judgement==="miss"?missPenaltyTurns(active.level):successHiddenTurns(active.level);
 let next=previous.absoluteTurn+1,hidden=0;
 while(hidden<hiddenRequested&&!describeSharedTurn(manifest,next).isFinish){next++;hidden++;}
 let reveal=previous.atSongTimeMs;
 if(hidden>0){const priorTarget=targetSpaceMs(g.spaceStartMs,g.bpmExact,next-1);
   reveal=describeSharedTurn(manifest,next).level>=6?priorTarget:zoneExitMs(priorTarget,g.bpmExact);}
 return move(manifest,next,reveal);
}
type ValidationInput={manifest:MatchManifest;pin:ProvisionalScorePin;expectedCanonicalPin:ProvisionalScorePin;capability?:FrozenScoringCapability|null;localParticipantId:string;senderParticipantId:string;candidate:unknown;nowSongTimeMs:number;previous?:LiveScoreSnapshotV2};
/** Exact pure local replay. Private until separately approved server pin and
 * independent client integration. A plausible legal claim remains untrusted:
 * no proof directions were actually entered or WebAudio really ended. */
function validateV2Core(input:ValidationInput):LiveScoreSnapshotV2|null{
 const {manifest,pin,expectedCanonicalPin,localParticipantId,senderParticipantId,candidate,previous,nowSongTimeMs}=input;
 if(!exactPinnedManifest(manifest,pin,expectedCanonicalPin,expectedCanonicalPin.startRevision,expectedCanonicalPin.epochMs)
   ||!id(senderParticipantId)||senderParticipantId===localParticipantId
   ||!manifest.participants.some(p=>p.kind==="human"&&p.participantId===localParticipantId)
   ||!manifest.participants.some(p=>p.kind==="human"&&p.participantId===senderParticipantId))return null;
 const duration=expectedCanonicalPin.reviewedAudio.durationMs,budget=turnBudget(manifest,duration);
 if(budget===null||!Number.isFinite(nowSongTimeMs)||nowSongTimeMs<0||!record(candidate)||!exact(candidate,scoreKeys)
   ||candidate.scoringVersion!=="danceup-scoring-v2"||candidate.matchId!==manifest.matchId||!id(candidate.matchId)
   ||candidate.participantId!==senderParticipantId||typeof candidate.audioEnded!=="boolean"
   ||!record(candidate.stats)||!exact(candidate.stats,statsKeys)
   ||!safe(candidate.perfectStreak)||!safe(candidate.maxPerfectStreak)
   ||!Array.isArray(candidate.judgements)||candidate.judgements.length>budget+1)return null;
 const claimedStats=candidate.stats;
 if(!statsKeys.every(k=>safe(claimedStats[k])))return null;
 if(previous&&(previous.scoringVersion!=="danceup-scoring-v2"||previous.matchId!==candidate.matchId
   ||previous.participantId!==senderParticipantId||previous.audioEnded||candidate.judgements.length<previous.judgements.length))return null;
 const normalized=replaySubmittedV2Evidence({manifest,expectedCanonicalPin,actorParticipantId:senderParticipantId,
   rawEvidence:candidate.judgements,audioEnded:candidate.audioEnded,nowSongTimeMs});
 if(!normalized||candidate.lastResolvedTurn!==normalized.lastResolvedTurn||candidate.perfectStreak!==normalized.perfectStreak
   ||candidate.maxPerfectStreak!==normalized.maxPerfectStreak||!statsKeys.every(k=>claimedStats[k]===normalized.stats[k]))return null;
 if(previous&&(!previous.judgements.every((prior,i)=>sameTurn(prior,normalized.judgements[i]))
   ||(normalized.judgements.length===previous.judgements.length&&!candidate.audioEnded)))return null;
 return normalized;
}
/** Pure consistency replay shared with peer validation and dormant signed server adapter.
 * Legal submitted evidence is NOT independently observed gameplay. */
export function replaySubmittedV2Evidence(input:{
 manifest:MatchManifest;expectedCanonicalPin:ProvisionalScorePin;actorParticipantId:string;
 rawEvidence:unknown;audioEnded:boolean;nowSongTimeMs:number;
}):LiveScoreSnapshotV2|null{
 const {manifest,expectedCanonicalPin,actorParticipantId:senderParticipantId,rawEvidence,audioEnded,nowSongTimeMs}=input;
 if(!exactPinnedManifest(manifest,expectedCanonicalPin,expectedCanonicalPin,expectedCanonicalPin.startRevision,expectedCanonicalPin.epochMs)
   ||!id(senderParticipantId)||!manifest.participants.some(p=>p.kind==="human"&&p.participantId===senderParticipantId))return null;
 const duration=expectedCanonicalPin.reviewedAudio.durationMs,budget=turnBudget(manifest,duration);
 if(budget===null||!Number.isFinite(nowSongTimeMs)||nowSongTimeMs<0||typeof audioEnded!=="boolean"
   ||!Array.isArray(rawEvidence)||rawEvidence.length>budget+1)return null;
 const stats:GameStats={score:0,combo:0,maxCombo:0,perfect:0,great:0,cool:0,bad:0,miss:0};
 let streak=0,peak=0,lastAt=-1,cursor=move(manifest,0,manifest.gameplay.spaceStartMs-turnDurationMs(manifest.gameplay.bpmExact));
 const evidence:JudgedTurnV2[]=[];
 try{
 for(const raw of rawEvidence){
   if(!record(raw)||!exact(raw,evidenceKeys)||!safe(raw.absoluteTurn)||raw.absoluteTurn>budget||raw.absoluteTurn!==cursor.turn
    ||!judgement(raw.judgement)||typeof raw.commandHash!=="string"||!/^[a-f0-9]{8}$/.test(raw.commandHash)
    ||typeof raw.atSongTimeMs!=="number"||!Number.isFinite(raw.atSongTimeMs)||raw.atSongTimeMs<0
    ||raw.atSongTimeMs<lastAt||raw.atSongTimeMs<cursor.reveal||raw.atSongTimeMs>duration||raw.atSongTimeMs>nowSongTimeMs)return null;
   const active=describeSharedTurn(manifest,raw.absoluteTurn),bpm=manifest.gameplay.bpmExact;
   if(active.roomRest||isSharedPreFinishRestTurn(manifest,raw.absoluteTurn)||raw.commandHash!==active.commandHash
     ||raw.atSongTimeMs>zoneExitMs(active.targetSpaceMs,bpm))return null;
   if(raw.judgement!=="miss"){
     if(raw.atSongTimeMs<zoneEntryMs(active.targetSpaceMs,bpm)||
       judgementFromGaugePercent(getGaugeTiming({bpm,spaceStartMs:manifest.gameplay.spaceStartMs,perfectCenterPercent:PERFECT_CENTER},raw.atSongTimeMs).sliderPercent)!==raw.judgement)return null;
   }
   const next:JudgedTurnV2={absoluteTurn:raw.absoluteTurn,judgement:raw.judgement,commandHash:raw.commandHash,atSongTimeMs:raw.atSongTimeMs};
   const award=calculateScoringV2Award(active.level,next.judgement,streak,stats.score);
   if(!award)return null;
   stats.score=award.nextScore;streak=award.nextPerfectStreak;peak=Math.max(peak,streak);
   stats[next.judgement]++;stats.combo=next.judgement==="miss"?0:stats.combo+1;stats.maxCombo=Math.max(stats.maxCombo,stats.combo);
   evidence.push(next);lastAt=next.atSongTimeMs;cursor=afterJudgement(manifest,next);
 }
 const last=evidence.at(-1)?.absoluteTurn??-1;
 // Natural END advances every already-expired actionable turn before freezing.
 if(audioEnded&&(nowSongTimeMs<duration||
   (cursor.reveal<=duration&&zoneExitMs(describeSharedTurn(manifest,cursor.turn).targetSpaceMs,manifest.gameplay.bpmExact)<duration)))return null;
 const normalized:LiveScoreSnapshotV2={scoringVersion:"danceup-scoring-v2",matchId:manifest.matchId,participantId:senderParticipantId,lastResolvedTurn:last,
   stats,audioEnded,judgements:evidence,perfectStreak:streak,maxPerfectStreak:peak};
 if(new TextEncoder().encode(JSON.stringify(normalized)).length>MAX_V2_WIRE_BYTES)return null;
 Object.freeze(normalized.stats);for(const item of normalized.judgements)Object.freeze(item);Object.freeze(normalized.judgements);
 return Object.freeze(normalized);
 }catch{return null;}
}

/** New member-specific V2 wire payload, never accepted by V1 path. */
export function acceptLiveScoreV2(input:ValidationInput):LiveScoreSnapshotV2|null{
 if(!peerScoringV2DraftEnabled()||!peerCapabilityMatches(input.manifest,input.expectedCanonicalPin,input.capability,input.localParticipantId))return null;
 return validateV2Core(input);
}

/** Future call-site selector. Never chooses scoring version from peer data.
 * Existing V1 caller unchanged until separate review of this adapter. */
export function acceptVersionedPeerScore(input:{manifest:MatchManifest;startRevision:number;localParticipantId:string;envelope:unknown;nowSongTimeMs:number;pin?:ProvisionalScorePin;expectedCanonicalPin?:ProvisionalScorePin;expectedEpochMs?:number;capability?:FrozenScoringCapability|null;previous?:LiveScoreSnapshot|LiveScoreSnapshotV2}):LiveScoreSnapshot|LiveScoreSnapshotV2|null{
 const {manifest,envelope,localParticipantId,previous,startRevision}=input;
 if(!isRoomTransportEnvelope(envelope)||envelope.roomId!==manifest.roomId||envelope.senderParticipantId===localParticipantId
   ||!safe(startRevision)||startRevision<1)return null;
 let version:ReturnType<typeof selectFrozenScoringVersion>;
 try{version=selectFrozenScoringVersion(manifest,input.capability,{actorId:localParticipantId,phase:"countdown",epochMs:input.expectedEpochMs})}catch{return null}
 const payload=envelope.payload;
 if(version==="danceup-scoring-v1"){
   if(payload.kind!=="player-score-snapshot"||payload.roomRevision!==manifest.roomRevision||payload.matchId!==manifest.matchId
     ||payload.startRevision!==startRevision||!record(payload.update)||"scoringVersion" in payload.update
     ||(previous&&"scoringVersion" in previous))return null;
   return acceptLiveScoreSnapshot({manifest,localParticipantId,senderParticipantId:envelope.senderParticipantId,candidate:payload.update,previous:previous as LiveScoreSnapshot|undefined});
 }
 if(version!=="danceup-scoring-v2"||!peerScoringV2DraftEnabled()||!input.pin||!input.expectedCanonicalPin||input.pin.startRevision!==startRevision
   ||input.pin.epochMs!==input.expectedEpochMs||(previous&&!("scoringVersion" in previous)))return null;
 const sealed=sealedScoringPin(input.capability);if(!sealed||!sameCanonicalFrozenScoringPin(sealed,input.expectedCanonicalPin))return null;
 return acceptV2EnvelopeCore({manifest,pin:input.pin,expectedCanonicalPin:input.expectedCanonicalPin,startRevision,expectedEpochMs:input.expectedEpochMs,localParticipantId,envelope,nowSongTimeMs:input.nowSongTimeMs,previous:previous as LiveScoreSnapshotV2|undefined});
}

function peerCapabilityMatches(manifest:MatchManifest,pin:ProvisionalScorePin,capability:FrozenScoringCapability|null|undefined,localParticipantId:string):boolean{
 try{const sealed=sealedScoringPin(capability);return selectFrozenScoringVersion(manifest,capability,{actorId:localParticipantId,phase:"countdown",epochMs:pin.epochMs})==="danceup-scoring-v2"&&!!sealed&&sameCanonicalFrozenScoringPin(sealed,pin)}catch{return false;}
}
type EnvelopeInput={manifest:MatchManifest;pin:ProvisionalScorePin;expectedCanonicalPin:ProvisionalScorePin;capability?:FrozenScoringCapability|null;startRevision:number;expectedEpochMs:number|undefined;localParticipantId:string;envelope:unknown;nowSongTimeMs:number;previous?:LiveScoreSnapshotV2};
function acceptV2EnvelopeCore(input:EnvelopeInput):LiveScoreSnapshotV2|null{
 const {manifest,pin,expectedCanonicalPin,startRevision,expectedEpochMs,localParticipantId,envelope,previous}=input;
 if(!isRoomTransportEnvelope(envelope)||envelope.roomId!==manifest.roomId||envelope.senderParticipantId===localParticipantId
   ||pin.startRevision!==startRevision||pin.epochMs!==expectedEpochMs)return null;
 const payload=envelope.payload;
 if(payload.kind!=="player-score-snapshot-v2"||payload.roomRevision!==manifest.roomRevision||payload.matchId!==manifest.matchId
   ||payload.startRevision!==startRevision
   ||!id(envelope.messageId)||!exact(envelope as unknown as Record<string,unknown>,["transportVersion","roomId","senderParticipantId","messageId","payload"])
   ||!exact(payload as unknown as Record<string,unknown>,["kind","roomRevision","matchId","startRevision","update"]))return null;
 const accepted=validateV2Core({manifest,pin,expectedCanonicalPin,localParticipantId,senderParticipantId:envelope.senderParticipantId,candidate:payload.update,
   previous,nowSongTimeMs:input.nowSongTimeMs});
 if(!accepted||new TextEncoder().encode(JSON.stringify({...envelope,payload:{...payload,update:accepted}})).length>MAX_V2_WIRE_BYTES)return null;
 return accepted;
}

/** Holds at most one fully validated first terminal per frozen peer while the
 * receiving local clock is slightly behind. Never displays it early or
 * replaces it with a later conflicting terminal. No network request/timer. */
export class ProvisionalV2ScoreInbox {
 private readonly pending=new Map<string,LiveScoreSnapshotV2>();
 private readonly accepted=new Map<string,LiveScoreSnapshotV2>();
 private readonly base:Omit<EnvelopeInput,"envelope"|"nowSongTimeMs"|"previous">;
 constructor(base:Omit<EnvelopeInput,"envelope"|"nowSongTimeMs"|"previous">){
   // Never let a caller mutate the retained canonical media or scope after admission.
   this.base={...base,pin:structuredClone(base.pin),expectedCanonicalPin:structuredClone(base.expectedCanonicalPin)};
 }
 receive(envelope:unknown,nowSongTimeMs:number):LiveScoreSnapshotV2|null{
   if(!peerScoringV2DraftEnabled()||!peerCapabilityMatches(this.base.manifest,this.base.expectedCanonicalPin,this.base.capability,this.base.localParticipantId))return null;
   return this.receiveCore(envelope,nowSongTimeMs);
 }
 flush(nowSongTimeMs:number):readonly LiveScoreSnapshotV2[]{
   if(!peerScoringV2DraftEnabled()||!peerCapabilityMatches(this.base.manifest,this.base.expectedCanonicalPin,this.base.capability,this.base.localParticipantId))return [];
   return this.flushCore(nowSongTimeMs);
 }
 private receiveCore(envelope:unknown,nowSongTimeMs:number):LiveScoreSnapshotV2|null{
   if(!isRoomTransportEnvelope(envelope)||!Number.isFinite(nowSongTimeMs)||nowSongTimeMs<0)return null;
   const peer=envelope.senderParticipantId,payload=envelope.payload,duration=this.base.expectedCanonicalPin.reviewedAudio.durationMs;
   if(payload.kind!=="player-score-snapshot-v2"||this.pending.has(peer)||this.accepted.get(peer)?.audioEnded)return null;
   const early=record(payload.update)&&payload.update.audioEnded===true&&nowSongTimeMs<duration;
   if(early&&duration-nowSongTimeMs>V2_TERMINAL_REPAIR_GRACE_MS)return null;
   const result=acceptV2EnvelopeCore({...this.base,envelope,previous:this.accepted.get(peer),nowSongTimeMs:early?duration:nowSongTimeMs});
   if(!result)return null;
   if(early){this.pending.set(peer,result);return null;}
   this.accepted.set(peer,result);return result;
 }
 private flushCore(nowSongTimeMs:number):readonly LiveScoreSnapshotV2[]{
   if(!Number.isFinite(nowSongTimeMs)||nowSongTimeMs<this.base.expectedCanonicalPin.reviewedAudio.durationMs)return [];
   const updates:LiveScoreSnapshotV2[]=[];
   for(const [peer,terminal] of this.pending){
     this.pending.delete(peer);
     // The exact validated terminal was frozen at receive; intervening updates
     // for this peer were ignored. The local clock now permits presentation.
     if(this.accepted.get(peer)?.audioEnded)continue;
     this.accepted.set(peer,terminal);updates.push(terminal);
   }
   return updates;
 }
}
