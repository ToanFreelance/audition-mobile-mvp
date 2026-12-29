// Server-only LOCAL draft. Never called until separately reviewed API + migration activation.
import "server-only";
import {createHash} from "node:crypto";
import type {RoomActor} from "./room-actor-session";
import {getServerStorageConfig,storageHeaders} from "./server-storage";
import type {RoomState} from "../multiplayer/types";
const ADMISSION_IMPLEMENTATION_RELEASED=true; // literal hard stop; no environment override until approved integration.
export function admissionEnabled():boolean{return ADMISSION_IMPLEMENTATION_RELEASED&&process.env.DANCEUP_WAITING_LIFECYCLE_V1==="1"&&process.env.DANCEUP_QG36_RETURN_V1==="1"&&process.env.VERCEL_ENV==="preview"&&process.env.VERCEL_GIT_REPO_OWNER==="ToanFreelance"&&process.env.VERCEL_GIT_REPO_SLUG==="audition-mobile-mvp"&&process.env.VERCEL_GIT_COMMIT_REF==="pc1-preview/dm37-qa-b920bc8";}
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const integer=(v:unknown,min:number):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
// Only after resolveRoomActor verifies account access token with Supabase Auth;
// never parse a client body/JWT before verification; no guest fallback.
export function verifiedAdmissionSession(actor:RoomActor):{userId:string;sessionId:string}|null{
 if(!actor.account||!uuid(actor.account.user.id)||actor.participantId!=="player-"+actor.account.user.id)return null;
 try{
 const pieces=actor.account.accessToken.split(".");if(pieces.length!==3||pieces[1].length>16384)return null;
 const claims:unknown=JSON.parse(Buffer.from(pieces[1],"base64url").toString("utf8"));
 if(!obj(claims)||claims.sub!==actor.account.user.id||claims.is_anonymous===true||!uuid(claims.session_id)||!integer(claims.exp,1)||claims.exp<=Math.floor(Date.now()/1000))return null;
 return {userId:actor.account.user.id,sessionId:claims.session_id};
 }catch{return null;}
}
export function deterministicAdmissionRoom(actorId:string,requestId:string):string|null{
 return uuid(requestId)&&/^player-[0-9a-f-]{36}$/.test(actorId)?"mvp-"+createHash("sha256").update("dm43-admission-v1:"+actorId+":"+requestId,"utf8").digest("hex").slice(0,32):null;
}
export type AdmissionCommand={action:"create"|"join";mode:"mutate"|"reconcile";roomId:string;requestId:string;expectedRevision:number;intent:Record<string,unknown>};
export type AdmissionReceipt={roomId:string;incarnation:string;revision:number;generation:number;version:number;requestId:string};
export type ClosedJoinProof={roomId:string;requestId:string;expectedRevision:number;closedRevision:number;generation:number;version:number};
export type AdmissionOutcome={kind:"verified";receipt:AdmissionReceipt}|{kind:"closed-join";proof:ClosedJoinProof}|{kind:"failure";code:string}|{kind:"unknown"};
// The caller is existing same-origin signed /room route and existing canonical create/join algorithm.
// SQL verifies current nonanonymous/nondeleted auth.users and exact active session under locks.
// Reconcile returns an active fence only while original waiting revision/gen/episode are unchanged;
// otherwise stale-match is definitive no-entry, not authority to mint another fence.
// Never expose this helper as a raw public snapshot API. intent must be normalized, strict validated
// original request fields (no auth fields, no arbitrary object/peer data); on reconcile pass same exact intent.
export async function admitCanonicalWaiting(actor:RoomActor,request:AdmissionCommand,canonical:RoomState|null):Promise<AdmissionOutcome>{
 if(!admissionEnabled())return {kind:"failure",code:"disabled"};
 const scope=verifiedAdmissionSession(actor);
 if(!scope||!uuid(request.requestId)||!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(request.roomId)||!integer(request.expectedRevision,0)||!obj(request.intent))return {kind:"failure",code:"invalid-request"};
 if(request.action==="create"&&(request.expectedRevision!==0||request.roomId!==deterministicAdmissionRoom(actor.participantId,request.requestId)))return {kind:"failure",code:"invalid-request"};
 if(request.action==="join"&&request.expectedRevision<1)return {kind:"failure",code:"invalid-request"};
 if(request.mode==="reconcile"&&canonical!==null||request.mode==="mutate"&&(!canonical||canonical.roomId!==request.roomId||canonical.revision!==request.expectedRevision+1))return {kind:"failure",code:"invalid-request"};
 const config=getServerStorageConfig();if(!config)return {kind:"unknown"};
 try{
 const response=await fetch(config.url+"/rest/v1/rpc/qg36_waiting_admission_v1",{method:"POST",cache:"no-store",headers:storageHeaders(config.key),body:JSON.stringify({
 p_room:request.roomId,p_actor:actor.participantId,p_user:scope.userId,p_session:scope.sessionId,p_request:request.requestId,p_action:request.action,p_mode:request.mode,
 p_expected:request.expectedRevision,p_intent:request.intent,p_snapshot:canonical
 })});
 if(!response.ok)return {kind:"unknown"};
 const raw:unknown=await response.json();
 if(!obj(raw))return {kind:"unknown"};
 if(raw.ok===false&&Object.keys(raw).length===2&&typeof raw.code==="string"){
 // receipt-unknown is NOT a definitive failed write, and cannot authorize new admission.
 return ["invalid-request","forbidden","request-conflict","membership-required","stale-match","already-exists","invalid-transition","match-locked","revision-conflict"].includes(raw.code)?{kind:"failure",code:raw.code}:{kind:"unknown"};
 }
 if(raw.ok===true&&Object.keys(raw).length===2&&obj(raw.closedJoin)){
 const c=raw.closedJoin;
 if(request.action!=="join"||request.mode!=="reconcile"||Object.keys(c).length!==6||c.roomId!==request.roomId||c.requestId!==request.requestId||c.expectedRevision!==request.expectedRevision||!integer(c.closedRevision,request.expectedRevision)||!integer(c.generation,0)||!integer(c.version,1))return {kind:"unknown"};
 return {kind:"closed-join",proof:c as ClosedJoinProof};
 }
 if(raw.ok!==true||Object.keys(raw).length!==2||!obj(raw.receipt))return {kind:"unknown"};
 const r=raw.receipt;
 if(Object.keys(r).length!==6||r.roomId!==request.roomId||r.requestId!==request.requestId||!uuid(r.incarnation)||r.revision!==request.expectedRevision+1||!integer(r.generation,0)||!integer(r.version,0))return {kind:"unknown"};
 return {kind:"verified",receipt:r as AdmissionReceipt};
 }catch{return {kind:"unknown"};}
}
