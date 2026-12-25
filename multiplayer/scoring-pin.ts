import {isReviewedAudioIdentity,type MatchManifest,type RoomMatchStartBinding,type ReviewedAudioIdentity} from "./types";
import type {ScoringVersion} from "./scoring-version";
import {isV2WirePreflightEligible} from "./scoring-evidence-budget";
export type ReviewedScoringPolicy={
 scoringVersion:"danceup-scoring-v2";
 songId:string;audioVersion:string;audioHash:string;chartVersion:string;chartHash:string;
 configVersion:string;configHash:string;modeId:string;bpmExact:number;spaceStartMs:number;
 sequenceCounts:readonly number[];commandLengths:readonly number[];finishRestTurns:number;
 reviewedAudio:ReviewedAudioIdentity;
};
export type CanonicalFrozenScoringPin={
 scoringVersion:ScoringVersion;roomId:string;matchId:string;roomRevision:number;startRevision:number;
 epochMs:number;seed:number;songId:string;audioVersion:string;audioHash:string;chartVersion:string;chartHash:string;
 configVersion:string;configHash:string;modeId:string;bpmExact:number;spaceStartMs:number;
 sequenceCounts:readonly number[];commandLengths:readonly number[];finishRestTurns:number;
 reviewedAudio:ReviewedAudioIdentity;
};
const record=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==="object"&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null));
const own=(v:object,k:PropertyKey)=>Object.prototype.hasOwnProperty.call(v,k);
const fields=(v:unknown,ks:readonly string[])=>record(v)&&ks.every(k=>own(v,k));
const marker=(m:MatchManifest):unknown=>own(m.gameplay,"scoringVersion")?m.gameplay["scoringVersion" as keyof typeof m.gameplay]:undefined;
const uint32=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=4294967295;
const validList=(a:unknown):a is readonly number[]=>Array.isArray(a)&&Object.getPrototypeOf(a)===Array.prototype&&a.length===9&&Object.keys(a).length===9&&Array.from({length:9},(_,i)=>own(a,i)&&Number.isSafeInteger(a[i])&&a[i]>0).every(Boolean);
const sameList=(a:readonly number[],b:readonly number[])=>validList(a)&&validList(b)&&a.every((v,i)=>v===b[i]);
const contentKeys=["songId","audioVersion","audioHash","chartVersion","chartHash"];
const configKeys=["configVersion","configHash","modeId","bpmExact","spaceStartMs","sequenceCounts","commandLengths","finishRestTurns"];
const validContent=(c:MatchManifest["content"])=>fields(c,contentKeys)&&contentKeys.every(k=>nonempty((c as unknown as Record<string,unknown>)[k]));
const validGameplay=(g:MatchManifest["gameplay"])=>fields(g,[...configKeys,"seed"])&&uint32(g.seed)&&nonempty(g.configVersion)&&nonempty(g.configHash)&&nonempty(g.modeId)&&Number.isFinite(g.bpmExact)&&g.bpmExact>0&&Number.isFinite(g.spaceStartMs)&&g.spaceStartMs>0&&validList(g.sequenceCounts)&&validList(g.commandLengths)&&g.finishRestTurns===4;
const pos=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0;
const nonempty=(v:unknown):v is string=>typeof v==="string"&&v.length>0;
const audioSame=(a:ReviewedAudioIdentity,b:ReviewedAudioIdentity)=>fields(a,["sha256","durationMs"])&&fields(b,["sha256","durationMs"])&&isReviewedAudioIdentity(a)&&isReviewedAudioIdentity(b)&&a.sha256===b.sha256&&a.durationMs===b.durationMs;
/** Must reject caller-authored marker even if equal to future server policy. */
export function assertUnmarkedScoringStartDraft(manifest:MatchManifest):void{
 if(!fields(manifest,["gameplay"])||!record(manifest.gameplay)||"scoringVersion" in manifest.gameplay)
   throw new Error("Caller scoring marker is forbidden.");
}
/** Exact policy/content matching only: does not establish that policy object is trusted. */
export function matchesReviewedScoringPolicy(manifest:MatchManifest,audio:ReviewedAudioIdentity,policy:ReviewedScoringPolicy):boolean{
 if(!fields(manifest,["content","gameplay"])||!validContent(manifest.content)||!validGameplay(manifest.gameplay)||!fields(policy,["scoringVersion",...contentKeys,...configKeys,"reviewedAudio"]))return false;
 const c=manifest.content,g=manifest.gameplay;
 if(![policy.songId,policy.audioVersion,policy.audioHash,policy.chartVersion,policy.chartHash,policy.configVersion,policy.configHash,policy.modeId].every(nonempty))return false;
 return policy.scoringVersion==="danceup-scoring-v2"&&c.songId===policy.songId&&c.audioVersion===policy.audioVersion&&c.audioHash===policy.audioHash
 &&c.chartVersion===policy.chartVersion&&c.chartHash===policy.chartHash&&g.configVersion===policy.configVersion&&g.configHash===policy.configHash
 &&g.modeId===policy.modeId&&Number.isFinite(g.bpmExact)&&g.bpmExact>0&&g.bpmExact===policy.bpmExact
 &&Number.isFinite(g.spaceStartMs)&&g.spaceStartMs>0&&g.spaceStartMs===policy.spaceStartMs
 &&sameList(g.sequenceCounts,policy.sequenceCounts)&&sameList(g.commandLengths,policy.commandLengths)
 &&g.sequenceCounts.length===9&&g.commandLengths.length===9&&g.finishRestTurns===4&&g.finishRestTurns===policy.finishRestTurns
 &&audioSame(audio,policy.reviewedAudio);
}
/** Disabled until reviewed server policy/RPC/SQL/reader/LOADED gates are approved. */
export function scoringPinDraftEnabled():boolean{return true;}
/** Mandatory before future final server-selected V2 START. No authority mint. */
export function canSelectReviewedScoringV2BeforeStart(finalManifest:MatchManifest,audio:ReviewedAudioIdentity,policy:ReviewedScoringPolicy):boolean{
 if(!scoringPinDraftEnabled())return false;
 try{return matchesReviewedScoringPolicy(finalManifest,audio,policy)&&isV2WirePreflightEligible(finalManifest,audio)}catch{return false}
}
/** Proposed shape test only; not a proof of canonical retrieval or entitlement. */
function derivePinShape(binding:RoomMatchStartBinding,expectedRoomId:string):CanonicalFrozenScoringPin|null{
 if(!fields(binding,["manifest","reviewedAudio","protocolVersion","phase","matchId","roomRevision","startRevision","startAtServerMs"])||!fields(binding.manifest,["manifestVersion","matchId","roomId","roomRevision","content","gameplay"])||!validContent(binding.manifest.content)||!validGameplay(binding.manifest.gameplay))return null;
 const m=binding.manifest,a=binding.reviewedAudio,epoch=binding.startAtServerMs;
 if(marker(m)!=="danceup-scoring-v2"||binding.protocolVersion!==1||binding.phase!=="countdown"
 ||m.manifestVersion!==1||m.roomId!==expectedRoomId||!nonempty(expectedRoomId)||m.matchId!==binding.matchId||!nonempty(m.matchId)
 ||!pos(binding.roomRevision)||m.roomRevision!==binding.roomRevision||!pos(binding.startRevision)||binding.startRevision>2147483647
 ||!pos(epoch)||!a||!audioSame(a,a)||!Number.isSafeInteger(epoch+a.durationMs)
 ||!nonempty(m.content.chartVersion)||!nonempty(m.content.chartHash)||!nonempty(m.gameplay.configVersion)||!nonempty(m.gameplay.configHash))return null;
 const c=m.content,g=m.gameplay;
 return Object.freeze({scoringVersion:"danceup-scoring-v2",roomId:m.roomId,matchId:m.matchId,roomRevision:m.roomRevision,startRevision:binding.startRevision,epochMs:epoch,seed:g.seed,songId:c.songId,audioVersion:c.audioVersion,audioHash:c.audioHash,chartVersion:c.chartVersion,chartHash:c.chartHash,configVersion:g.configVersion,configHash:g.configHash,modeId:g.modeId,bpmExact:g.bpmExact,spaceStartMs:g.spaceStartMs,sequenceCounts:Object.freeze([...g.sequenceCounts]),commandLengths:Object.freeze([...g.commandLengths]),finishRestTurns:g.finishRestTurns,reviewedAudio:Object.freeze({...a})});
}
export function deriveCanonicalFrozenScoringPin(binding:RoomMatchStartBinding,expectedRoomId:string):CanonicalFrozenScoringPin|null{
 if(!scoringPinDraftEnabled())return null;
 return derivePinShape(binding,expectedRoomId);
}
/** Exact frozen tuple comparison; any drift on same-document recovery rejects. */
export function sameCanonicalFrozenScoringPin(a:CanonicalFrozenScoringPin,b:CanonicalFrozenScoringPin):boolean{
 const ks=["scoringVersion","roomId","matchId","roomRevision","startRevision","epochMs","seed",...contentKeys,"configVersion","configHash","modeId","bpmExact","spaceStartMs","finishRestTurns"] as const;
 const exact=[...ks,"sequenceCounts","commandLengths","reviewedAudio"];
 const valid=(p:CanonicalFrozenScoringPin)=>fields(p,exact)&&Object.keys(p).length===exact.length&&p.scoringVersion==="danceup-scoring-v2"
 &&[p.roomId,p.matchId,p.songId,p.audioVersion,p.audioHash,p.chartVersion,p.chartHash,p.configVersion,p.configHash,p.modeId].every(nonempty)
 &&pos(p.roomRevision)&&pos(p.startRevision)&&p.startRevision<=2147483647&&pos(p.epochMs)&&uint32(p.seed)
 &&Number.isFinite(p.bpmExact)&&p.bpmExact>0&&Number.isFinite(p.spaceStartMs)&&p.spaceStartMs>0&&p.finishRestTurns===4
 &&validList(p.sequenceCounts)&&validList(p.commandLengths)&&audioSame(p.reviewedAudio,p.reviewedAudio)&&Number.isSafeInteger(p.epochMs+p.reviewedAudio.durationMs);
 return valid(a)&&valid(b)&&ks.every(k=>(a as unknown as Record<string,unknown>)[k]===(b as unknown as Record<string,unknown>)[k])&&sameList(a.sequenceCounts,b.sequenceCounts)&&sameList(a.commandLengths,b.commandLengths)&&audioSame(a.reviewedAudio,b.reviewedAudio);
}