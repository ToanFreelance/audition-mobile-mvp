import "server-only";
import {NextRequest,NextResponse} from "next/server";
import {createHash} from "node:crypto";
import {BOSS_ROOM_MODE,BOSS_ROOM_PROTOCOL,bossRoomParticipantId,isOfficialBossFrozenRoster,type BossRoomProtocol} from "../../../../../multiplayer/boss-room-contract";
import {computeOfficialBossTranscript,OFFICIAL_BOSS_INPUT_POLICY} from "../../../../../multiplayer/gameplay-runtime";
import {isSameOrigin,propagateSession} from "../../../../../lib/account-auth";
import {resolveRoomActor,type RoomActor} from "../../../../../lib/room-actor-session";
import {verifiedWaitingSession} from "../../../../../lib/verified-waiting-session";
import {admissionEnabled} from "../../../../../lib/waiting-admission-server";
import {getServerStorageConfig,storageHeaders} from "../../../../../lib/server-storage";
import {deriveCanonicalFrozenScoringPin,sameCanonicalFrozenScoringPin,type CanonicalFrozenScoringPin} from "../../../../../multiplayer/scoring-pin";
import type {RoomMatchStartBinding} from "../../../../../multiplayer/types";
import {replaySignedTerminalForRank,TERMINAL_RANK_REPLAY_RELEASED,type SignedTerminalRankScope} from "../rank-terminal-replay";
export const dynamic="force-dynamic";
const RANK_ROUTE_RELEASED=true;
const MAX_BODY_BYTES=65536;
const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const int=(x:unknown,min:number,max=Number.MAX_SAFE_INTEGER):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const hex=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const exact=(v:unknown,ks:readonly string[]):v is Record<string,unknown>=>object(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(v,k));
type BaseWire={roomId:string;matchId:string;generation:number;epochMs:number;incarnation:string;entryOperationId:string;sessionScope:string;bossProtocol?:BossRoomProtocol};
type RankWire=BaseWire&({action:"rank-state"}|{action:"rank-submit"|"rank-reconcile";requestId:string;role:"host"|"guest";episode:number;submitted:unknown});
const baseKeys=["action","roomId","matchId","generation","epochMs","incarnation","entryOperationId","sessionScope"];
function parseWire(v:unknown):RankWire|null{
 if(!object(v)||(v.action!=="rank-state"&&v.action!=="rank-submit"&&v.action!=="rank-reconcile"))return null;
 const marker=Object.prototype.hasOwnProperty.call(v,"bossProtocol");
 if(marker&&v.bossProtocol!==BOSS_ROOM_PROTOCOL)return null;
 const expectedKeys=v.action==="rank-state"?baseKeys:[...baseKeys,"requestId","role","episode","submitted"];
 if(!exact(v,marker?[...expectedKeys,"bossProtocol"]:expectedKeys)||typeof v.roomId!=="string"||!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(v.roomId)||!uuid(v.matchId)||!int(v.generation,1,2147483647)||!int(v.epochMs,1)||!uuid(v.incarnation)||!uuid(v.entryOperationId)||!hex(v.sessionScope))return null;
 if(v.action!=="rank-state"&&(!uuid(v.requestId)||(v.role!=="host"&&v.role!=="guest")||!int(v.episode,0,2147483647)||!exact(v.submitted,["scoringVersion","audioEnded","judgements"])||v.submitted.scoringVersion!=="danceup-scoring-v2"||v.submitted.audioEnded!==true||!Array.isArray(v.submitted.judgements)||v.submitted.judgements.length>512||!v.submitted.judgements.every(x=>exact(x,["absoluteTurn","judgement","commandHash","atSongTimeMs"]))))return null;
 return v as unknown as RankWire;
}
function json(v:unknown,status=200){return NextResponse.json(v,{status,headers:{"Cache-Control":"no-store, max-age=0"}});}
function fail(code:string,status:number){return json({ok:false,code},status);}
function knownFailure(raw:unknown){
 if(!exact(raw,["ok","code"])||raw.ok!==false||typeof raw.code!=="string")return fail("storage-unavailable",503);
 const status:Record<string,number>={"disabled":404,"not-found":404,"invalid-request":400,"forbidden":403,"conflict":409,"match-locked":409,"too-early":409,"stale-match":409,"receipt-unknown":409};
 return Object.prototype.hasOwnProperty.call(status,raw.code)?fail(raw.code,status[raw.code]):fail("storage-unavailable",503);
}
function parseProjection(raw:unknown,w:BaseWire,actor:string){
 if(!exact(raw,["ok","projectionVersion","roomId","matchId","actorParticipantId","generation","epochMs","scoringVersion","status","rows"])||raw.ok!==true||raw.projectionVersion!==1||raw.roomId!==w.roomId||raw.matchId!==w.matchId||raw.actorParticipantId!==actor||raw.generation!==w.generation||raw.epochMs!==w.epochMs||raw.scoringVersion!=="danceup-scoring-v2"||(raw.status!=="pending"&&raw.status!=="unranked"&&raw.status!=="final")||!Array.isArray(raw.rows))return null;
 if(raw.status!=="final")return raw.rows.length===0?raw:null;
 if(raw.rows.length<1||raw.rows.length>5)return null;
 const seen=new Set<string>();let previous:{participantId:string;score:number;rank:number}|null=null;
 for(let i=0;i<raw.rows.length;i++){
  const row=raw.rows[i];if(!exact(row,["participantId","score","rank"])||typeof row.participantId!=="string"||!((row.participantId.startsWith("player-")&&uuid(row.participantId.slice(7)))||(w.bossProtocol===BOSS_ROOM_PROTOCOL&&row.participantId===bossRoomParticipantId(w.roomId)))||seen.has(row.participantId)||!int(row.score,0)||!int(row.rank,1,5))return null;
  if(previous&&(row.score>previous.score||row.score===previous.score&&(row.rank!==previous.rank||row.participantId<=previous.participantId)))return null;
  if((!previous||row.score<previous.score)&&row.rank!==i+1)return null;
  seen.add(row.participantId);previous={participantId:row.participantId,score:row.score,rank:row.rank};
 }
 return seen.has(actor)&&(w.bossProtocol!==BOSS_ROOM_PROTOCOL||seen.has(bossRoomParticipantId(w.roomId)))?raw:null;
}
const scopeKeys=["roomId","matchId","generation","startRevision","epochMs","actorParticipantId","userId","sessionId","incarnation","entryOperationId","role","episode"] as const;
function parseContext(raw:unknown,scope:SignedTerminalRankScope){
 if(!exact(raw,["ok","binding","pin","serverNowMs","frozenScope"])||raw.ok!==true||!object(raw.binding)||!object(raw.pin)||!int(raw.serverNowMs,1)||!exact(raw.frozenScope,scopeKeys))return null;
 const frozenScope=raw.frozenScope;if(!scopeKeys.every(k=>frozenScope[k]===scope[k]))return null;
 const binding=raw.binding as unknown as RoomMatchStartBinding,pin=raw.pin as unknown as CanonicalFrozenScoringPin;
 const expected=deriveCanonicalFrozenScoringPin(binding,scope.roomId);
 if(!expected||!sameCanonicalFrozenScoringPin(expected,pin)||expected.matchId!==scope.matchId||expected.startRevision!==scope.generation||expected.epochMs!==scope.epochMs||raw.serverNowMs<expected.epochMs+expected.reviewedAudio.durationMs)return null;
 return {binding,expected,pin,frozenScope:frozenScope as unknown as SignedTerminalRankScope,serverNowMs:raw.serverNowMs};
}
async function readBoundedJson(request:NextRequest):Promise<unknown>{
 const length=request.headers.get("content-length");
 if(length!==null&&(!/^[0-9]{1,9}$/.test(length)||Number(length)>MAX_BODY_BYTES))throw Error("body-budget");
 if(!request.body)throw Error("body");
 const reader=request.body.getReader();let bytes=0;const chunks:Uint8Array[]=[];
 try{for(;;){const next=await reader.read();if(next.done)break;bytes+=next.value.byteLength;if(bytes>MAX_BODY_BYTES){await reader.cancel();throw Error("body-budget");}chunks.push(next.value);}}
 finally{reader.releaseLock();}
 const all=new Uint8Array(bytes);let i=0;for(const c of chunks){all.set(c,i);i+=c.byteLength}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(all));
}
export async function POST(request:NextRequest){
 if(!RANK_ROUTE_RELEASED||!TERMINAL_RANK_REPLAY_RELEASED||!admissionEnabled())return fail("disabled",404);
 if(!isSameOrigin(request))return fail("forbidden",403);
 let w:RankWire|null;try{w=parseWire(await readBoundedJson(request));}catch{return fail("invalid-request",400)}
 if(!w)return fail("invalid-request",400);
 let actor:RoomActor|null;try{actor=await resolveRoomActor(request);}catch{return fail("storage-unavailable",503)}
 if(!actor?.account)return fail("forbidden",403);
 const respond=(r:NextResponse)=>propagateSession(r,actor.account);
 const verified=verifiedWaitingSession(actor);if(!verified||verified.sessionScope!==w.sessionScope)return respond(fail("forbidden",403));
 const config=getServerStorageConfig();if(!config)return respond(fail("storage-unavailable",503));
 const common={p_room:w.roomId,p_actor:actor.participantId,p_user:verified.userId,p_session:verified.sessionId,p_inc:w.incarnation,p_entry:w.entryOperationId,p_match:w.matchId,p_generation:w.generation,p_epoch:w.epochMs};
 // Fixed private RPC allowlist only. Never pass upstream private/raw JSON or auth identifiers to client.
 const rpc=async(name:"qg36_terminal_rank_state_v1"|"qg36_terminal_rank_context_v1"|"qg36_terminal_rank_v1"|"qg36_boss_terminal_rank_v1"|"qg36_boss_terminal_rank_state_v1",body:Record<string,unknown>)=>{
  const res=await fetch(config.url+"/rest/v1/rpc/"+name,{method:"POST",cache:"no-store",headers:storageHeaders(config.key),body:JSON.stringify(body)});
  if(!res.ok)throw Error("storage unavailable");return await res.json() as unknown;
 };
 try{
  if(w.action==="rank-state"){
   const raw=await rpc(w.bossProtocol===BOSS_ROOM_PROTOCOL?"qg36_boss_terminal_rank_state_v1":"qg36_terminal_rank_state_v1",common);if(object(raw)&&raw.ok===false)return respond(knownFailure(raw));
   const projection=parseProjection(raw,w,actor.participantId);
   return respond(projection?json({...projection,sessionScope:verified.sessionScope}):fail("storage-unavailable",503));
  }
  const fence={...common,p_role:w.role,p_version:w.episode,p_request:w.requestId,p_mode:w.action==="rank-submit"?"mutate":"reconcile"};
  const scope:SignedTerminalRankScope={roomId:w.roomId,matchId:w.matchId,generation:w.generation,startRevision:w.generation,epochMs:w.epochMs,actorParticipantId:actor.participantId,userId:verified.userId,sessionId:verified.sessionId,incarnation:w.incarnation,entryOperationId:w.entryOperationId,role:w.role,episode:w.episode};
  const rawContext=await rpc("qg36_terminal_rank_context_v1",fence);
  if(object(rawContext)&&rawContext.ok===false){
   // Distinct exact negative denotes a context read failure BEFORE replay or write RPC.
   // Never emit this repair signal from the write RPC or any ambiguous network outcome.
   if(w.action==="rank-submit"&&exact(rawContext,["ok","code"])&&rawContext.code==="too-early")
    return respond(json({ok:false,code:"rank-preflight-too-early",sessionScope:verified.sessionScope,requestId:w.requestId},409));
   return respond(knownFailure(rawContext));
  }
  const ctx=parseContext(rawContext,scope);if(!ctx)return respond(fail("storage-unavailable",503));
  const terminal=replaySignedTerminalForRank({signedScope:scope,frozenScope:ctx.frozenScope,manifest:ctx.binding.manifest,expectedCanonicalPin:ctx.expected as import("../../../../../multiplayer/live-score-v2").ProvisionalScorePin,frozenPin:ctx.pin as import("../../../../../multiplayer/live-score-v2").ProvisionalScorePin,serverNowMs:ctx.serverNowMs,requestId:w.requestId,submitted:w.submitted});
  if(!terminal)return respond(fail("invalid-request",400));
  const boss=ctx.binding.manifest.gameplay.modeId===BOSS_ROOM_MODE;
  if(boss!==(w.bossProtocol===BOSS_ROOM_PROTOCOL))return respond(fail("match-locked",409));
  let bossTerminal:Record<string,unknown>|null=null;
  if(boss){
   if(!isOfficialBossFrozenRoster(ctx.binding.manifest))return respond(fail("match-locked",409));
   const ai=computeOfficialBossTranscript(ctx.binding.manifest,ctx.pin.reviewedAudio);
   // From trusted locked binding ONLY; serialized client wire has no bot score.
   const fingerprint=createHash("sha256").update(JSON.stringify([OFFICIAL_BOSS_INPUT_POLICY,ctx.pin.roomId,ctx.pin.matchId,ctx.pin.startRevision,ctx.pin.epochMs,ctx.pin.seed,ctx.pin.chartHash,ctx.pin.reviewedAudio.sha256,ai.bossId,ai.inputs,ai.events,ai.finalStats,ai.finalMaxPerfectStreak]),"utf8").digest("hex");
   bossTerminal={policy:OFFICIAL_BOSS_INPUT_POLICY,participantId:ai.bossId,score:ai.finalStats.score,transcriptFingerprint:fingerprint};
  }
  const raw=await rpc(boss?"qg36_boss_terminal_rank_v1":"qg36_terminal_rank_v1",{...fence,p_pin:ctx.pin,p_terminal:terminal,...(bossTerminal?{p_boss_terminal:bossTerminal}:{})});
  if(object(raw)&&raw.ok===false)return respond(knownFailure(raw));
  if(!exact(raw,["ok","receipt","projection"])||raw.ok!==true||!exact(raw.receipt,["requestId","ledgerFingerprint"])||raw.receipt.requestId!==w.requestId||raw.receipt.ledgerFingerprint!==terminal.ledgerFingerprint)return respond(fail("storage-unavailable",503));
  const projection=parseProjection(raw.projection,w,actor.participantId);
  return respond(projection?json({ok:true,receipt:{requestId:w.requestId,ledgerFingerprint:terminal.ledgerFingerprint},projection,sessionScope:verified.sessionScope}):fail("storage-unavailable",503));
 }catch{return respond(fail("storage-unavailable",503))}
}
