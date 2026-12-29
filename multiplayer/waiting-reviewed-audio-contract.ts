import type { MusicConfig } from "../game/music-config";
import type { MatchManifest, ReviewedAudioIdentity } from "./types";

export const WAITING_REVIEWED_AUDIO_MAX_BYTES=32*1024*1024;
export const WAITING_REVIEWED_AUDIO_TEST_PREVIEW=process.env.NEXT_PUBLIC_VERCEL_ENV==="preview"
  &&process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF==="pc1-preview/dm37-qa-b920bc8"
  &&process.env.NEXT_PUBLIC_VERCEL_GIT_REPO_ID==="1346275720";
export const WAITING_REVIEWED_AUDIO_CLIENT_ENABLED=WAITING_REVIEWED_AUDIO_TEST_PREVIEW
  &&process.env.NEXT_PUBLIC_DANCEUP_WAITING_REVIEWED_AUDIO_ENABLED==="1";

export type WaitingReviewedAudioRead={action:"waiting-reviewed-audio";roomId:string;incarnation:string;
  entryOperationId:string;sessionScope:string;role:"host"|"guest";revision:number;generation:number;version:number};
export type WaitingReviewedAudioScope={roomId:string;actorId:string;incarnation:string;entryRequestId:string;
  role:"host"|"guest";revision:number;generation:number;version:number};
export type WaitingReviewedAudioProjection={songId:string;chartRowId:string;audioVersion:string;chartVersion:string;
  encodedSha256:string;durationMs:number;encodedBytes:number;canonicalUrl:string;audioMetadataDigest:string;
  chartMetadata:{songId:string;bpmExact:number;spaceStartMs:number;gameplay:MusicConfig["gameplay"];updatedAt:string}};
export type WaitingReviewedAudioResponse={ok:true;disposition:"eligible";scope:WaitingReviewedAudioScope;projection:WaitingReviewedAudioProjection};
const object=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:readonly string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const int=(v:unknown,min:number,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const text=(v:unknown,max=512):v is string=>typeof v==="string"&&v.length>0&&v.length<=max;
export function parseWaitingReviewedAudioRead(v:unknown):WaitingReviewedAudioRead|null{
 if(!object(v)||!exact(v,["action","roomId","incarnation","entryOperationId","sessionScope","role","revision","generation","version"])
  ||v.action!=="waiting-reviewed-audio"||typeof v.roomId!=="string"||!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(v.roomId)
  ||!uuid(v.incarnation)||!uuid(v.entryOperationId)||typeof v.sessionScope!=="string"||!(/^[a-f0-9]{64}$/).test(v.sessionScope)
  ||(v.role!=="host"&&v.role!=="guest")||!int(v.revision,1,2147483647)||!int(v.generation,0,2147483647)||!int(v.version,0))return null;
 return v as WaitingReviewedAudioRead;
}
export function waitingReviewedAudioRpcArgs(w:WaitingReviewedAudioRead,actor:{actorId:string;userId:string;sessionId:string;sessionScope:string}){
 if(w.sessionScope!==actor.sessionScope||!text(actor.actorId,128)||!uuid(actor.userId)||!uuid(actor.sessionId))return null;
 return {p_room:w.roomId,p_actor:actor.actorId,p_user:actor.userId,p_session:actor.sessionId,p_inc:w.incarnation,p_entry:w.entryOperationId,
  p_role:w.role,p_revision:w.revision,p_generation:w.generation,p_version:w.version};
}
function approvedUrl(value:unknown):value is string{
 if(!text(value,2048))return false;
 try{const u=new URL(value);return u.href===value&&u.protocol==="https:"&&u.origin==="https://uaosdkrfxidiwqljmelg.supabase.co"
  &&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname.startsWith("/storage/v1/object/public/audio/")
  &&u.pathname.length>"/storage/v1/object/public/audio/".length;}catch{return false;}
}
export function parseWaitingReviewedAudioProjection(v:unknown):WaitingReviewedAudioProjection|null{
 if(!object(v)||!exact(v,["songId","chartRowId","audioVersion","chartVersion","encodedSha256","durationMs","encodedBytes","canonicalUrl","audioMetadataDigest","chartMetadata"])
  ||!text(v.songId,128)||!uuid(v.chartRowId)||!text(v.audioVersion)||!text(v.chartVersion)
  ||typeof v.encodedSha256!=="string"||!/^[a-f0-9]{64}$/.test(v.encodedSha256)
  ||!int(v.durationMs,1,Number.MAX_SAFE_INTEGER-34000)||!int(v.encodedBytes,1,WAITING_REVIEWED_AUDIO_MAX_BYTES)
  ||!approvedUrl(v.canonicalUrl)||typeof v.audioMetadataDigest!=="string"||!/^sha256:[a-f0-9]{64}$/.test(v.audioMetadataDigest)
  ||!object(v.chartMetadata))return null;
 const c=v.chartMetadata;
 if(!exact(c,["songId","bpmExact","spaceStartMs","gameplay","updatedAt"])||c.songId!==v.chartRowId
  ||typeof c.bpmExact!=="number"||!Number.isFinite(c.bpmExact)||c.bpmExact<=0||!int(c.spaceStartMs,1,v.durationMs-1)
  ||!object(c.gameplay)||!text(c.updatedAt,128)
  ||v.audioVersion!=="music:"+v.chartRowId+":"+c.updatedAt||v.chartVersion!=="chart:"+v.chartRowId+":"+c.updatedAt)return null;
 try{if(JSON.stringify(c.gameplay).length>16384)return null;}catch{return null;}
 return v as unknown as WaitingReviewedAudioProjection;
}
/** Exact locked RPC result; no raw provider fields or excess scope data. */
export function parseWaitingReviewedAudioResponse(v:unknown,w:WaitingReviewedAudioRead,actorId:string):WaitingReviewedAudioResponse|null{
 if(!object(v)||!exact(v,["ok","disposition","scope","projection"])||v.ok!==true||v.disposition!=="eligible"||!object(v.scope))return null;
 const s=v.scope;
 if(!exact(s,["roomId","actorId","incarnation","entryRequestId","role","revision","generation","version"])
  ||s.roomId!==w.roomId||s.actorId!==actorId||s.incarnation!==w.incarnation||s.entryRequestId!==w.entryOperationId||
  s.role!==w.role||s.revision!==w.revision||s.generation!==w.generation||s.version!==w.version)return null;
 const projection=parseWaitingReviewedAudioProjection(v.projection);
 return projection?{ok:true,disposition:"eligible",scope:s as WaitingReviewedAudioScope,projection}:null;
}
const stable=(v:unknown):unknown=>Array.isArray(v)?v.map(stable):object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;

/** Called *after* normal fresh frozen metadata resolver verifies both hashes. */
export function matchesFrozenWaitingAudio(p:WaitingReviewedAudioProjection,manifest:MatchManifest,music:MusicConfig,
 reviewed:ReviewedAudioIdentity,uniqueFresh:boolean):boolean{
 if(!uniqueFresh||p.songId!==manifest.content.songId||p.chartRowId!==music.id||p.canonicalUrl!==music.audioUrl
  ||p.audioVersion!==manifest.content.audioVersion||p.chartVersion!==manifest.content.chartVersion
  ||p.audioMetadataDigest!==manifest.content.audioHash||p.encodedSha256!==reviewed.sha256
  ||p.durationMs!==reviewed.durationMs||p.durationMs!==music.durationMs
  ||p.audioVersion!=="music:"+music.id+":"+music.updatedAt||p.chartVersion!=="chart:"+music.id+":"+music.updatedAt)return false;
 const chart={songId:music.id,bpmExact:music.BPM_exact,spaceStartMs:music.spaceStartMs,gameplay:music.gameplay,updatedAt:music.updatedAt};
 try{return JSON.stringify(stable(p.chartMetadata))===JSON.stringify(stable(chart));}catch{return false;}
}
