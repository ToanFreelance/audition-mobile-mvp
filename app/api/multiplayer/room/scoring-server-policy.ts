import "server-only";
import {createHash} from "node:crypto";
import type {MatchManifest,RoomMatchStartBinding,RoomState,ReviewedAudioIdentity} from "../../../../multiplayer/types";
import {assertUnmarkedScoringStartDraft,matchesReviewedScoringPolicy,type ReviewedScoringPolicy} from "../../../../multiplayer/scoring-pin";
import {isV2WirePreflightEligible} from "../../../../multiplayer/scoring-evidence-budget";
type ApprovedPolicy=ReviewedScoringPolicy&{chartRowId:string;updatedAt:string};
import {BOSS_ROOM_MODE,isOfficialBossFrozenRoster} from "../../../../multiplayer/boss-room-contract";
import {REVIEWED_ALOHA_POLICY_V2,REVIEWED_SCORING_POLICIES_V2,REVIEWED_BOSS_SCORING_POLICIES_V2} from "../../../../multiplayer/reviewed-scoring-policy";
export const SCORING_V2_SERVER_IMPLEMENTATION_RELEASED=true as boolean;
const stable=(x:unknown):unknown=>Array.isArray(x)?x.map(stable):x&&typeof x==="object"?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,stable(v)])):x;
const canonical=(x:unknown)=>JSON.stringify(stable(x));
const hash=(x:unknown)=>"sha256:"+createHash("sha256").update(canonical(x),"utf8").digest("hex");
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x)&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
const own=(v:object,k:string)=>Object.prototype.hasOwnProperty.call(v,k);
const jsonValue=(v:unknown):boolean=>v===null||typeof v==="string"||typeof v==="boolean"||(typeof v==="number"&&Number.isFinite(v))||(Array.isArray(v)&&Object.getPrototypeOf(v)===Array.prototype&&Object.keys(v).length===v.length&&Array.from({length:v.length},(_,i)=>own(v,String(i))&&jsonValue(v[i])).every(Boolean))||(record(v)&&Object.values(v).every(jsonValue));
export type TrustedScoringMetadata={chartRowId:string;updatedAt:string;durationMs:number;bpmExact:number;spaceStartMs:number;audioMetadataHash:string;chartHash:string};
/** Server-only adapter accepts already-read exact UUID metadata. No audio fetch,
 * URL never returned/logged; old route's RLS/read method remains unchanged. */
export function deriveTrustedScoringMetadata(row:unknown):TrustedScoringMetadata|null{
 if(!record(row)||!["id","updatedAt","audioUrl","durationMs","BPM_exact","spaceStartMs","gameplay"].every(k=>own(row,k))||typeof row.id!=="string"||!REVIEWED_SCORING_POLICIES_V2.some(policy=>row.id===policy.chartRowId)||typeof row.updatedAt!=="string"||!row.updatedAt
  ||typeof row.audioUrl!=="string"||!row.audioUrl||!Number.isSafeInteger(row.durationMs)||Number(row.durationMs)<=0
  ||typeof row.BPM_exact!=="number"||!Number.isFinite(row.BPM_exact)||row.BPM_exact<=0
  ||typeof row.spaceStartMs!=="number"||!Number.isFinite(row.spaceStartMs)||row.spaceStartMs<=0||!record(row.gameplay)||!jsonValue(row.gameplay))return null;
 const chartRowId=row.id,updatedAt=row.updatedAt,durationMs=row.durationMs as number,bpmExact=row.BPM_exact,spaceStartMs=row.spaceStartMs;
 return {chartRowId,updatedAt,durationMs,bpmExact,spaceStartMs,
  audioMetadataHash:hash({songId:chartRowId,audioUrl:row.audioUrl,durationMs,updatedAt}),
  chartHash:hash({songId:chartRowId,bpmExact,spaceStartMs,gameplay:row.gameplay,updatedAt})};
}
function approvedPolicy(value:unknown):value is ApprovedPolicy{return record(value)&&jsonValue(value)&&REVIEWED_SCORING_POLICIES_V2.some(policy=>Object.keys(value).length===Object.keys(policy).length&&canonical(value)===canonical(policy));}
function verifyMetadata(m:TrustedScoringMetadata|null,p:ApprovedPolicy):boolean{
 return !!m&&m.chartRowId===p.chartRowId&&m.updatedAt===p.updatedAt&&m.durationMs===p.reviewedAudio.durationMs
 &&m.bpmExact===p.bpmExact&&m.spaceStartMs===p.spaceStartMs&&m.audioMetadataHash===p.audioHash&&m.chartHash===p.chartHash;
}
/** Caller passes canonical server allocator proposal, trusted service-only
 * reviewed policy read, and server-derived current metadata. Neither object
 * can originate from Host/request payload. SQL repeats checks under lock. */
export function stampReviewedScoringAtStart(next:RoomState,policy:unknown,metadata:TrustedScoringMetadata|null):RoomState{
 const b=next.matchStart;
 if(!b||next.status!=="preloading"||b.phase!=="preloading"||b.startAtServerMs!=null)throw Error("Invalid reviewed scoring START.");
 assertUnmarkedScoringStartDraft(b.manifest);
 const boss=next.modeId===BOSS_ROOM_MODE;
 if(boss&&(policy===null||!isOfficialBossFrozenRoster(b.manifest)))throw Error("Reviewed Boss scoring policy unavailable.");
 if(policy===null)return next; // OFF/V1 historical path, unchanged
 if(!SCORING_V2_SERVER_IMPLEMENTATION_RELEASED||!approvedPolicy(policy)||!verifyMetadata(metadata,policy)
  ||!b.reviewedAudio||!matchesReviewedScoringPolicy(b.manifest,b.reviewedAudio,boss?
    (REVIEWED_BOSS_SCORING_POLICIES_V2.find(p=>p.songId===policy.songId&&p.configVersion===policy.configVersion&&p.configHash===policy.configHash)??policy):policy)
  ||!isV2WirePreflightEligible(b.manifest,b.reviewedAudio))throw Error("Reviewed scoring policy unavailable.");
 const manifest=Object.freeze({...b.manifest,gameplay:Object.freeze({...b.manifest.gameplay,scoringVersion:"danceup-scoring-v2"})});
 // Only this reviewed mounted V2 allocator chooses the longer immutable
 // lead. The existing final 3/2/1 presentation still derives from the epoch.
 return {...next,matchStart:Object.freeze({...b,manifest,safeLeadTimeMs:15_000})};
}
/** Exact SQL capability envelope. Sender capability must be actual V2 engine
 * readiness from supported local scorer, never synthesized merely from marker.
 * Existing route applies regular ACK first and derives this only after match. */
export function scoringLoadedFence(binding:RoomMatchStartBinding,actorId:string,ackScoringVersion:unknown):Record<string,unknown>|null{
 const m=binding.manifest,g=m.gameplay as MatchManifest["gameplay"]&{scoringVersion?:unknown};
 if(g.scoringVersion===undefined){if(ackScoringVersion!==undefined)throw Error("Unexpected scoring capability.");return null;}
 if(!SCORING_V2_SERVER_IMPLEMENTATION_RELEASED||g.scoringVersion!=="danceup-scoring-v2"||ackScoringVersion!==g.scoringVersion
 ||binding.phase!=="preloading"||binding.startAtServerMs!=null||!binding.reviewedAudio
 ||!m.participants.some(p=>p.kind==="human"&&p.participantId===actorId))throw Error("Scoring capability mismatch.");
 return {roomId:m.roomId,matchId:binding.matchId,participantId:actorId,roomRevision:binding.roomRevision,startRevision:binding.startRevision,
  scoringVersion:g.scoringVersion,chartVersion:m.content.chartVersion,chartHash:m.content.chartHash,configVersion:g.configVersion,
  configHash:g.configHash,seed:g.seed,reviewedAudio:binding.reviewedAudio};
}
/** Existing public chart RLS metadata source, exact UUID; no URL returned. */
export async function readExactReviewedScoringMetadata(policy:unknown):Promise<TrustedScoringMetadata|null>{
 if(!SCORING_V2_SERVER_IMPLEMENTATION_RELEASED||!approvedPolicy(policy))return null;
 const url=process.env.SUPABASE_URL??process.env.NEXT_PUBLIC_SUPABASE_URL;
 const key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
 if(!url||!key)return null;
 const select="id,audio_url,duration_ms,bpm_exact,space_start_ms,gameplay,updated_at";
 try{
 const response=await fetch(url.replace(/\/$/,"")+"/rest/v1/music_charts?select="+select+"&id=eq."+encodeURIComponent(policy.chartRowId)+"&limit=1",{headers:{apikey:key,...(key.startsWith("eyJ")?{Authorization:"Bearer "+key}:{})},cache:"no-store"});
 if(!response.ok)return null;const rows:unknown=await response.json();
 if(!Array.isArray(rows)||rows.length!==1||!record(rows[0]))return null;const r=rows[0];
 if(r.id!==policy.chartRowId||r.bpm_exact==null||r.updated_at==null)return null;
 return deriveTrustedScoringMetadata({id:r.id,audioUrl:r.audio_url,durationMs:r.duration_ms,BPM_exact:Number(r.bpm_exact),spaceStartMs:r.space_start_ms,gameplay:r.gameplay,updatedAt:r.updated_at});
 }catch{return null;}
}

/** Preserve the old exact Aloha adapter contract for existing callers. */
export function readExactAlohaScoringMetadata():Promise<TrustedScoringMetadata|null>{
 return readExactReviewedScoringMetadata(REVIEWED_ALOHA_POLICY_V2);
}
