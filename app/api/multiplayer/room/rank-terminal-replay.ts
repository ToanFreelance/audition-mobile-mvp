import "server-only";
import {createHash} from "node:crypto";
import {replaySubmittedV2Evidence,type ProvisionalScorePin} from "../../../../multiplayer/live-score-v2";
import {MAX_V2_EVIDENCE_TURNS} from "../../../../multiplayer/scoring-evidence-budget";
import {sameCanonicalFrozenScoringPin} from "../../../../multiplayer/scoring-pin";
import type {MatchManifest} from "../../../../multiplayer/types";

/** Dormant: signed service-only receipt RPC, policy review, and provider gate
 * must be approved separately. No route/network or trusted-rank activation. */
export const TERMINAL_RANK_REPLAY_RELEASED=true as boolean;
export type SignedTerminalRankScope=Readonly<{
 roomId:string;matchId:string;generation:number;startRevision:number;epochMs:number;
 actorParticipantId:string;userId:string;sessionId:string;incarnation:string;entryOperationId:string;
 role:"host"|"guest";episode:number;
}>;
export type TerminalRankReplayReceipt=Readonly<{
 score:number;successCount:number;perfectStreak:number;maxPerfectStreak:number;ledgerFingerprint:string;
}>;
type TerminalReplayInput={
 // BOTH tuples are server-only: current verified signed authority and pinned
 // frozen admission. Never deserialize either tuple from the request body.
 signedScope:SignedTerminalRankScope;frozenScope:SignedTerminalRankScope;
 manifest:MatchManifest;expectedCanonicalPin:ProvisionalScorePin;
 // Independently read locked match pin, not a client or public snapshot.
 frozenPin:ProvisionalScorePin;
 serverNowMs:number;requestId:string;submitted:unknown;
};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v)
 &&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const exact=(v:unknown,keys:readonly string[]):v is Record<string,unknown>=>record(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const uuid=(s:unknown):s is string=>typeof s==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(s);
const positive=(n:unknown):n is number=>Number.isSafeInteger(n)&&typeof n==="number"&&n>0;
const scopeKeys=["roomId","matchId","generation","startRevision","epochMs","actorParticipantId","userId","sessionId","incarnation","entryOperationId","role","episode"] as const;
function validScope(s:SignedTerminalRankScope):boolean{
 return exact(s,scopeKeys)&&typeof s.roomId==="string"&&/^[a-zA-Z0-9_-]{1,64}$/.test(s.roomId)
 &&uuid(s.matchId)&&uuid(s.userId)&&uuid(s.sessionId)&&uuid(s.incarnation)&&uuid(s.entryOperationId)
 &&s.actorParticipantId==="player-"+s.userId&&positive(s.generation)&&s.generation===s.startRevision
 &&s.startRevision<=2147483647&&positive(s.epochMs)&&(s.role==="host"||s.role==="guest")
 &&Number.isSafeInteger(s.episode)&&s.episode>=0;
}
/** Pure consistency adjudication, NOT independently observed input or natural
 * audio completion. The server clock and locked frozen admission are vital.
 * SQL must independently check the exact signed active scope, media deadline,
 * immutable full pin, and atomic request-id/fingerprint receipt uniqueness. */
function deriveTerminalRankReplay(input:TerminalReplayInput):TerminalRankReplayReceipt|null{
 try{
 const {signedScope:s,frozenScope:f,manifest,expectedCanonicalPin:pin,frozenPin,serverNowMs,requestId,submitted}=input;
 if(!validScope(s)||!validScope(f)||!scopeKeys.every(k=>s[k]===f[k])||!uuid(requestId)||!positive(serverNowMs)
   ||!sameCanonicalFrozenScoringPin(pin,frozenPin)||s.roomId!==pin.roomId||s.matchId!==pin.matchId
   ||s.startRevision!==pin.startRevision||s.epochMs!==pin.epochMs
   ||serverNowMs<pin.epochMs+pin.reviewedAudio.durationMs
   ||manifest.gameplay.scoringVersion!=="danceup-scoring-v2"||!Object.prototype.hasOwnProperty.call(manifest.gameplay,"scoringVersion")
   ||manifest.participants.filter(p=>p.participantId===s.actorParticipantId).length!==1
   ||!manifest.participants.some(p=>p.participantId===s.actorParticipantId&&p.kind==="human"&&p.role===s.role)
   ||!exact(submitted,["scoringVersion","audioEnded","judgements"])||submitted.scoringVersion!=="danceup-scoring-v2"||submitted.audioEnded!==true
   ||!Array.isArray(submitted.judgements)||submitted.judgements.length>MAX_V2_EVIDENCE_TURNS||Object.getPrototypeOf(submitted.judgements)!==Array.prototype
   ||Object.keys(submitted.judgements).length!==submitted.judgements.length
   ||!submitted.judgements.every(r=>exact(r,["absoluteTurn","judgement","commandHash","atSongTimeMs"])))return null;
 const replayed=replaySubmittedV2Evidence({manifest,expectedCanonicalPin:pin,actorParticipantId:s.actorParticipantId,
   rawEvidence:submitted.judgements,audioEnded:true,nowSongTimeMs:pin.reviewedAudio.durationMs});
 if(!replayed)return null;
 const {stats,perfectStreak,maxPerfectStreak}=replayed;
 const successCount=stats.perfect+stats.great+stats.cool+stats.bad;
 // Reconstructed fixed order; scope/pin/request identity retained separately
 // by SQL. The digest is never a signature or independent input proof.
 const ledgerFingerprint=createHash("sha256").update(JSON.stringify({scoringVersion:"danceup-scoring-v2",audioEnded:true,judgements:replayed.judgements}),"utf8").digest("hex");
 return Object.freeze({score:stats.score,successCount,perfectStreak,maxPerfectStreak,ledgerFingerprint});
 }catch{return null;}
}
export function replaySignedTerminalForRank(input:TerminalReplayInput):TerminalRankReplayReceipt|null{
 if(!TERMINAL_RANK_REPLAY_RELEASED)return null;
 return deriveTerminalRankReplay(input);
}
