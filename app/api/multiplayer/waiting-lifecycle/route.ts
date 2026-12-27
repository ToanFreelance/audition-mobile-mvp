import {NextRequest,NextResponse} from "next/server";
import {isSameOrigin,propagateSession} from "../../../../lib/account-auth";
import {resolveRoomActor} from "../../../../lib/room-actor-session";
import {verifiedWaitingSession} from "../../../../lib/verified-waiting-session";
import {getServerStorageConfig,storageHeaders} from "../../../../lib/server-storage";
import {parseWaitingRequest,parseWaitingState,parseWaitingReceipt,parseHistoricalReceipt} from "../../../../multiplayer/waiting-lifecycle-contract";
import {parseOriginalWaitingActionLookup} from "../../../../multiplayer/waiting-action-reconcile-contract";
import {parseResultsReturnResponse} from "../../../../multiplayer/results-return-contract";
import {P2_ELIGIBILITY_HEARTBEAT_RELEASED} from "../../../../multiplayer/eligibility-heartbeat";
export const dynamic="force-dynamic";
const reply=(body:Record<string,unknown>,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store, max-age=0"}});
const WAITING_LIFECYCLE_IMPLEMENTATION_RELEASED=true; // literal dormant; no environment override.
function enabled(){return WAITING_LIFECYCLE_IMPLEMENTATION_RELEASED&&process.env.DANCEUP_WAITING_LIFECYCLE_V1==="1"&&process.env.DANCEUP_QG36_RETURN_V1==="1"&&process.env.VERCEL_ENV==="preview"&&process.env.VERCEL_GIT_REPO_OWNER==="ToanFreelance"&&process.env.VERCEL_GIT_REPO_SLUG==="audition-mobile-mvp"&&process.env.VERCEL_GIT_COMMIT_REF==="pc1-preview/dm37-qa-b920bc8";}
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
type PhaseRead={action:"mounted-phase"|"mounted-phase-pair"|"mounted-results-state";roomId:string;incarnation:string;entryOperationId:string;sessionScope:string;matchId?:string;generation?:number;epochMs?:number};
const exactRead=(v:Record<string,unknown>,ks:string[])=>Object.keys(v).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const readUuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const readInt=(v:unknown,min:number,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
function parsePhaseRead(v:unknown):PhaseRead|null{
 if(!obj(v)||(v.action!=="mounted-phase"&&v.action!=="mounted-phase-pair"&&v.action!=="mounted-results-state")||typeof v.roomId!=="string"||!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(v.roomId)||!readUuid(v.incarnation)||!readUuid(v.entryOperationId)||typeof v.sessionScope!=="string"||!/^[a-f0-9]{64}$/.test(v.sessionScope))return null;
 const common=["action","roomId","incarnation","entryOperationId","sessionScope"];
 if(v.action==="mounted-phase"||v.action==="mounted-phase-pair")return exactRead(v,common)?v as PhaseRead:null;
 return exactRead(v,[...common,"matchId","generation","epochMs"])&&readUuid(v.matchId)&&readInt(v.generation,1,2147483647)&&readInt(v.epochMs,1)?v as PhaseRead:null;
}
function parsePhaseProof(raw:unknown,req:PhaseRead){
 if(!obj(raw)||!exactRead(raw,["ok","proof"])||raw.ok!==true||!obj(raw.proof))return null;
 const p=raw.proof;
 if(!exactRead(p,["roomId","incarnation","entryOperationId","role","revision","generation","version","phase","match","loadedContent","allLoaded"])||p.roomId!==req.roomId||p.incarnation!==req.incarnation||p.entryOperationId!==req.entryOperationId||(p.role!=="host"&&p.role!=="guest")||!readInt(p.revision,1,2147483647)||!readInt(p.generation,0,2147483647)||!readInt(p.version,0,2147483647)||typeof p.allLoaded!=="boolean")return null;
 if(p.phase==="waiting")return p.match===null&&p.loadedContent===null&&p.allLoaded===false?p:null;
 if(p.phase!=="preloading"&&p.phase!=="countdown"&&p.phase!=="playing")return null;
 if(p.phase!=="preloading"&&p.allLoaded!==true)return null;
 if(!obj(p.match)||!exactRead(p.match,["matchId","roomRevision","startRevision","epochMs"])||!readUuid(p.match.matchId)||!readInt(p.match.roomRevision,1,2147483647)||p.match.startRevision!==p.generation||!readInt(p.match.startRevision,1,2147483647)||(p.phase==="preloading"?p.match.epochMs!==null:!readInt(p.match.epochMs,1)))return null;
 if(!obj(p.loadedContent))return null;const c=p.loadedContent;const labels=["audioVersion","audioHash","chartVersion","chartHash","gameplayConfigVersion","gameplayConfigHash","characterRuntimeVersion","animationReleaseHash"];
 if(!exactRead(c,["manifestVersion","animationReleaseVersion",...labels,...(Object.prototype.hasOwnProperty.call(c,"scoringVersion")?["scoringVersion"]:[])])||(Object.prototype.hasOwnProperty.call(c,"scoringVersion")&&c.scoringVersion!=="danceup-scoring-v2")||c.manifestVersion!==1||!readInt(c.animationReleaseVersion,1)||!labels.every(k=>typeof c[k]==="string"&&(c[k] as string).length>0))return null;
 return p;
}
async function performMountedPhaseRead(request:NextRequest,payload:unknown){
 const req=parsePhaseRead(payload);if(!req)return reply({ok:false,code:"invalid-request"},400);
 let actor;try{actor=await resolveRoomActor(request)}catch{return reply({ok:false,code:"storage-unavailable"},503)}
 if(!actor?.account)return reply({ok:false,code:"membership-required"},401);
 const respond=(body:Record<string,unknown>,status=200)=>propagateSession(reply(body,status),actor.account);
 const session=verifiedWaitingSession(actor);if(!session||session.sessionScope!==req.sessionScope)return respond({ok:false,code:"forbidden"},403);
 const config=getServerStorageConfig();if(!config)return respond({ok:false,code:"storage-unavailable"},503);
 const common={p_room:req.roomId,p_actor:actor.participantId,p_user:session.userId,p_session:session.sessionId,p_inc:req.incarnation,p_entry:req.entryOperationId};
 const pair=req.action==="mounted-phase-pair";
 const phase=req.action==="mounted-phase"||pair;
 try{
 const result=await fetch(config.url+"/rest/v1/rpc/"+(phase?"qg36_mounted_phase_v1":"qg36_mounted_results_state_v1"),{method:"POST",cache:"no-store",headers:storageHeaders(config.key),body:JSON.stringify(phase?common:{...common,p_match:req.matchId,p_generation:req.generation,p_epoch:req.epochMs}),...(pair?{signal:request.signal}:{})});
 if(!result.ok)return respond({ok:false,code:"storage-unavailable"},503);
 const raw:unknown=await result.json();
 if(obj(raw)&&raw.ok===false){
  const code=typeof raw.code==="string"&&["invalid-request","not-found","membership-required","forbidden","match-locked","stale-match"].includes(raw.code)?raw.code:"storage-unavailable";
  return respond({ok:false,code},code==="not-found"?404:code==="membership-required"||code==="forbidden"?403:code==="invalid-request"?400:code==="storage-unavailable"?503:409);
 }
 if(phase){
  const proof=parsePhaseProof(raw,req);
  if(!proof)return respond({ok:false,code:"storage-unavailable"},503);
  if(!pair)return respond({ok:true,proof,sessionScope:session.sessionScope});
  // Combine only private A and the same public known-room read. The
  // client MUST still perform independent signed private B afterwards.
  // No new authority, mutation, cache, credential, or public fallback.
  if(request.signal.aborted)return respond({ok:false,code:"storage-unavailable"},503);
  const room=await fetch(config.url+"/rest/v1/rpc/get_lobby_room",{method:"POST",cache:"no-store",
    headers:storageHeaders(config.key),body:JSON.stringify({p_room_id:req.roomId}),signal:request.signal});
  if(!room.ok||request.signal.aborted)return respond({ok:false,code:"storage-unavailable"},503);
  const rows:unknown=await room.json();
  if(request.signal.aborted||!Array.isArray(rows)||rows.length!==1||!obj(rows[0])
    ||rows[0].room_id!==req.roomId||rows[0].revision!==proof.revision||!obj(rows[0].snapshot))
    return respond({ok:false,code:"storage-unavailable"},503);
  const snapshot=rows[0].snapshot;
  if(snapshot.roomId!==req.roomId||snapshot.revision!==proof.revision||snapshot.status!==proof.phase
    ||!Array.isArray(snapshot.participants)||!snapshot.participants.some(p=>obj(p)&&
      p.participantId===actor.participantId&&p.kind==="human"&&p.role===proof.role))
    return respond({ok:false,code:"storage-unavailable"},503);
  return respond({ok:true,proof,sessionScope:session.sessionScope,snapshot});
 }
 const parsed=parseResultsReturnResponse(raw,{roomId:req.roomId,actorParticipantId:actor.participantId,matchId:req.matchId!,startRevision:req.generation!,epochMs:req.epochMs!});
 if(!parsed||parsed.state.incarnation!==req.incarnation)return respond({ok:false,code:"storage-unavailable"},503);
 return respond({ok:true,...parsed,sessionScope:session.sessionScope});
 }catch{return respond({ok:false,code:"storage-unavailable"},503)}
}

export async function POST(request:NextRequest){
 if(!isSameOrigin(request))return reply({ok:false,code:"forbidden"},403);
 if(!enabled())return reply({ok:false,code:"disabled"},404);
 let payload:unknown;try{payload=await request.json()}catch{return reply({ok:false,code:"invalid-request"},400)}
 if(obj(payload)&&(payload.action==="mounted-phase"||payload.action==="mounted-phase-pair"||payload.action==="mounted-results-state"))return performMountedPhaseRead(request,payload);
 const lookup=parseOriginalWaitingActionLookup(payload);
 const req=lookup?.original??parseWaitingRequest(payload);if(!req)return reply({ok:false,code:"invalid-request"},400);
 let actor;try{actor=await resolveRoomActor(request)}catch{return reply({ok:false,code:"storage-unavailable"},503)}
 if(!actor?.account)return reply({ok:false,code:"membership-required"},401);
 const respond=(body:Record<string,unknown>,status=200)=>propagateSession(reply(body,status),actor.account);
 const session=verifiedWaitingSession(actor);if(!session)return respond({ok:false,code:"storage-unavailable"},503);
 const config=getServerStorageConfig();if(!config)return respond({ok:false,code:"storage-unavailable"},503);
 const common={p_room:req.roomId,p_actor:actor.participantId,p_user:session.userId,p_session:session.sessionId,p_inc:req.incarnation};
 const args=req.action==="state"?{...common,p_action:"state"}:req.action==="historical-receipt"?{...common,p_action:req.action,p_match:req.matchId,p_generation:req.generation,p_epoch:req.epochMs}:{...common,p_action:lookup?"reconcile":req.action,p_revision:req.revision,p_generation:req.generation,p_version:req.version,p_request:req.requestId,...(lookup?{p_original_action:req.action}:{})};
 try{
 const result=await fetch(config.url+"/rest/v1/rpc/qg36_waiting_session_v1",{method:"POST",cache:"no-store",headers:storageHeaders(config.key),body:JSON.stringify(args)});
 if(!result.ok)return respond({ok:false,code:"storage-unavailable"},503);
 const raw:unknown=await result.json();
 if(obj(raw)&&raw.ok===false){
 const value=raw.code;
 const code=typeof value==="string"&&["invalid-request","not-found","not-enrolled","membership-required","forbidden","match-locked","invalid-transition","conflict","stale-match","entry-fence-required","receipt-unknown"].includes(value)?value:"storage-unavailable";
 // Echo only the actual authenticated own session for exact terminal
 // WAITING state/heartbeat denial. No generic 404 or unverified account can
 // produce this scoped marker, and no new closure or membership proof.
 const scopedTerminal=P2_ELIGIBILITY_HEARTBEAT_RELEASED&&!lookup&&req.incarnation!==null&&(req.action==="state"||req.action==="heartbeat")
   &&exactRead(raw,["ok","code"])&&(code==="not-found"||code==="membership-required"||code==="forbidden");
 return respond(scopedTerminal?{ok:false,code,sessionScope:session.sessionScope}:{ok:false,code},code==="not-found"?404:code==="membership-required"||code==="forbidden"?403:code==="invalid-request"?400:code==="storage-unavailable"||code==="receipt-unknown"?503:409);
 }
 if(lookup){
  if(!obj(raw)||raw.ok!==true||Object.keys(raw).length!==3||(raw.disposition!=="active"&&raw.disposition!=="historical"))return respond({ok:false,code:"storage-unavailable"},503);
  const receipt=parseWaitingReceipt(raw.receipt,lookup.original);
  if(!receipt)return respond({ok:false,code:"storage-unavailable"},503);
  return respond({ok:true,disposition:raw.disposition,receipt,sessionScope:session.sessionScope});
 }
 if(req.action==="state"){
  if(!obj(raw))return respond({ok:false,code:"storage-unavailable"},503);
  if(raw.enrolled===false){const parsed=parseWaitingState(raw,req);return parsed?respond(parsed):respond({ok:false,code:"storage-unavailable"},503);}
  const {role,...base}=raw;
  const parsed=parseWaitingState(base,req);
  if(!parsed||!parsed.enrolled||!req.incarnation||(role!=="host"&&role!=="guest"))return respond({ok:false,code:"storage-unavailable"},503);
  return respond({...parsed,role,sessionScope:session.sessionScope});
 }
 if(req.action==="historical-receipt"){
  const parsed=parseHistoricalReceipt(raw,req,actor.participantId);
  return parsed?respond(parsed):respond({ok:false,code:"storage-unavailable"},503);
 }
 const parsed=parseWaitingReceipt(raw,req);
 return parsed?respond({...parsed,sessionScope:session.sessionScope}):respond({ok:false,code:"storage-unavailable"},503);
 }catch{return respond({ok:false,code:"storage-unavailable"},503)}
}
