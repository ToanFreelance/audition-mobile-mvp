// Local same-owner persistent stage registration, no renderer/Audio/socket created here.
import type {ActiveAdmissionProof} from "./mounted-active-wire";
import {sameMountedPhase} from "./mounted-active-client";
export type MountedStageSnapshot={roomId:string;revision:number;status:string;matchStart?:unknown;participants:readonly {participantId:string;kind:string;role:string}[]};
type Verified<S>={snapshot:S;proof:ActiveAdmissionProof};
type InitialWaitingAuthority={actorId:string;proof:ActiveAdmissionProof};
export type WaitingRebindFence=Readonly<{actorId:string;proof:Readonly<ActiveAdmissionProof>}>;
/** Detection only: fresh signed WAITING episode does not grant old owner authority. */
export function detectWaitingRebind<S extends MountedStageSnapshot>(actorId:string,prior:Verified<S>,fresh:Verified<S>):WaitingRebindFence|null{
 const a=prior.proof,b=fresh.proof;
 const exactWaiting=(v:Verified<S>)=>v.proof.phase==="waiting"&&v.proof.match===null&&v.proof.loadedContent===null&&!v.proof.allLoaded
  &&v.snapshot.roomId===v.proof.roomId&&v.snapshot.revision===v.proof.revision&&v.snapshot.status==="waiting"&&v.snapshot.matchStart===null
  &&v.snapshot.participants.filter(p=>p.participantId===actorId).length===1
  &&v.snapshot.participants.some(p=>p.participantId===actorId&&p.kind==="human"&&p.role===v.proof.role);
 if(!exactWaiting(prior)||!exactWaiting(fresh)||a.roomId!==b.roomId||a.incarnation!==b.incarnation
  ||a.entryOperationId!==b.entryOperationId||a.sessionScope!==b.sessionScope||a.role!==b.role||a.generation!==b.generation||a.bossProtocol!==b.bossProtocol
  ||b.version!==a.version+1||b.revision<=a.revision)return null;
 return Object.freeze({actorId,proof:Object.freeze({...b})});
}
export type MountedStageConsumer<S>={
 current:()=>S;adopt:(snapshot:S)=>void;
 // Same actual transport instance; must be disconnected synchronously by detach.
 socket:()=>{owner:object;connected:boolean}|null;detach:()=>void;cancelRecovery?:()=>void;onPlayingVerified?:()=>void;
};
function sameOwner(a:ActiveAdmissionProof,b:ActiveAdmissionProof){
 return a.bossProtocol===b.bossProtocol&&a.roomId===b.roomId&&a.incarnation===b.incarnation&&a.entryOperationId===b.entryOperationId&&a.sessionScope===b.sessionScope&&a.role===b.role&&a.version===b.version;
}
const sameFrozen=(a:ActiveAdmissionProof,b:ActiveAdmissionProof)=>!!a.match&&!!b.match&&a.match.matchId===b.match.matchId&&a.match.roomRevision===b.match.roomRevision&&a.match.startRevision===b.match.startRevision&&a.generation===b.generation;
const sameContent=(a:ActiveAdmissionProof,b:ActiveAdmissionProof)=>!!a.loadedContent&&!!b.loadedContent&&Object.keys(a.loadedContent).length===Object.keys(b.loadedContent).length&&Object.entries(a.loadedContent).every(([k,v])=>(b.loadedContent as Record<string,unknown>)[k]===v);
export type NaturalReturnWitness={roomId:string;incarnation:string;matchId:string;startRevision:number;epochMs:number;revision:number;phase:"returned"};
export function allowedMountedPhaseTransition(a:ActiveAdmissionProof,b:ActiveAdmissionProof,natural?:NaturalReturnWitness){
 if(!sameOwner(a,b)||b.revision<a.revision)return false;
 if(a.revision===b.revision)return sameMountedPhase(a,b);
 if(a.phase==="waiting"){
  return b.phase==="waiting"?a.generation===b.generation&&b.match===null:
    b.phase==="preloading"&&b.generation===a.generation+1&&b.match?.epochMs===null;
 }
 if(b.phase==="waiting"){
  // PRELOADING cancellation is valid; PLAYING retirement needs the separate
  // exact natural Results/return witness, not merely phase read.
  return b.generation===a.generation&&b.match===null&&(a.phase==="preloading"||
    (a.phase==="playing"&&!!natural&&natural.phase==="returned"&&natural.roomId===a.roomId&&natural.incarnation===a.incarnation&&natural.matchId===a.match?.matchId
      &&natural.startRevision===a.match.startRevision&&natural.epochMs===a.match.epochMs&&natural.revision===b.revision));
 }
 if(!sameFrozen(a,b)||!sameContent(a,b))return false;
 if(a.phase===b.phase)return a.match!.epochMs===b.match!.epochMs;
 if(a.phase==="preloading"&&b.phase==="countdown")return a.match!.epochMs===null&&typeof b.match!.epochMs==="number"&&b.allLoaded;
 // A fresh exact signed observation can skip the intermediate countdown.
 // No local countdown, allocation or audio authority is synthesized here.
 if(a.phase==="preloading"&&b.phase==="playing")return a.match!.epochMs===null&&Number.isSafeInteger(b.match!.epochMs)&&b.match!.epochMs!>0&&b.allLoaded&&b.revision>=a.revision+2;
 return a.phase==="countdown"&&b.phase==="playing"&&a.match!.epochMs===b.match!.epochMs&&b.allLoaded;
}
export function createMountedPersistentStage<S extends MountedStageSnapshot>(ports:{currentOwner:()=>boolean;read:()=>Promise<Verified<S>|null>;readProof?:()=>Promise<Verified<S>|null>;requestWaitingRebind?:(fence:WaitingRebindFence)=>boolean}){
 let healthy=false,observationOnlyPlaying=false,generation=0,consumer:MountedStageConsumer<S>|null=null,last:Verified<S>|null=null,pending:Promise<Verified<S>|null>|null=null;
 function invalidate(){
  const old=consumer;healthy=false;observationOnlyPlaying=false;consumer=null;last=null;pending=null;generation++;
  old?.detach();
 }
 function register(c:MountedStageConsumer<S>,initial:S,authority:InitialWaitingAuthority){
  const origin=Object.freeze({...authority.proof}),actorId=authority.actorId;
  const ownMember=(snapshot:S,proof:ActiveAdmissionProof)=>snapshot.participants.some(p=>p.participantId===actorId&&p.kind==="human"&&p.role===proof.role);
  const waiting=(snapshot:S,proof:ActiveAdmissionProof)=>snapshot.status==="waiting"&&snapshot.matchStart===null
    &&proof.phase==="waiting"&&proof.match===null&&proof.loadedContent===null&&!proof.allLoaded
    &&snapshot.roomId===proof.roomId&&snapshot.revision===proof.revision&&ownMember(snapshot,proof);
  if(consumer||!ports.currentOwner()||c.current()!==initial||!waiting(initial,origin))return null;
  consumer=c;const n=++generation;
  const current=()=>ports.currentOwner()&&consumer===c&&generation===n;
  let needsSocketProof=false;
  const matchesCurrentSnapshot=()=>Boolean(current()&&last&&c.current()===last.snapshot);
  const accept=(v:Verified<S>,natural?:NaturalReturnWitness,readOptions?:{detached?:true;proofSocket?:object|null})=>{
   if(!current())return false;
   // A newer verified episode requires a new owner lifetime, never adoption.
   const rebind=detectWaitingRebind(actorId,last??{snapshot:initial,proof:origin},v);
   if(rebind&&ports.requestWaitingRebind?.(rebind))return false;
   // An out-of-order exact predecessor read cannot displace or revoke a
   // newer signed same-owner frozen phase. No adoption or health refresh.
   if(last&&v.proof.revision<last.proof.revision&&sameOwner(v.proof,last.proof)
      &&sameFrozen(v.proof,last.proof)&&sameContent(v.proof,last.proof)
      &&v.snapshot.roomId===v.proof.roomId&&v.snapshot.revision===v.proof.revision
      &&v.snapshot.status===v.proof.phase&&ownMember(v.snapshot,v.proof)
      &&allowedMountedPhaseTransition(v.proof,last.proof))return false;
   if(last&&!natural&&last.proof.phase==="playing"&&v.proof.phase==="waiting"
      &&sameOwner(last.proof,v.proof)&&v.proof.generation===last.proof.generation&&v.proof.revision>last.proof.revision&&v.proof.match===null){
     // Last peer may return before our local signed result read arrives.
     // This exact phase advance alone is NOT abandonment or own return.
     // Keep the render-only original stage, with no socket/control eligibility,
     // until its exact authenticated own returned witness is reconciled.
     healthy=false;return false;
   }
   // A peer can legitimately join while the initial signed private/public/private
   // read is in flight. Only the captured owner and generation may receive
   // this nondecreasing WAITING revision; never infer a new owner from a snapshot.
   if(last?!allowedMountedPhaseTransition(last.proof,v.proof,natural):
      !waiting(v.snapshot,v.proof)||!sameOwner(origin,v.proof)||v.proof.generation!==origin.generation
        ||v.proof.revision<origin.revision){invalidate();return false;}
   // No signed current eligibility/ACK witness for a missed countdown.
   // Retain truthful Playing render only; never turn a subsequent Playing
   // read into a fabricated observed transition. Server pulse verifies its
   // own eligibility independently; fresh real countdown path is unchanged.
   if(v.proof.phase==="playing"&&(last?.proof.phase==="preloading"||(needsSocketProof&&last?.proof.phase==="countdown")))observationOnlyPlaying=true;
   else if(v.proof.phase!=="playing")observationOnlyPlaying=false;
   // A detached positive receipt is canonical observation only; even if
   // an ACK token returns during the read/adoption, it must not mint authority.
   if(readOptions?.detached){needsSocketProof=true;healthy=false;}
   last=v;c.adopt(v.snapshot);
   if(!current()||c.current()!==v.snapshot){if(current())invalidate();return false;}
   if(needsSocketProof&&readOptions?.proofSocket&&!readOptions.detached
     &&connectedSocketOwner()===readOptions.proofSocket)needsSocketProof=false;
   healthy=!observationOnlyPlaying&&!needsSocketProof;return true;
  };
  const refresh=()=>{
   if(!current())return Promise.resolve(null);
   if(pending)return pending;
   const proofSocket=connectedSocketOwner();
   // A pre-existing coalesced read may predate the replacement socket. The
   // detached health latch needs an explicitly new scoped signed read.
   const readProof=needsSocketProof&&proofSocket?ports.readProof:null;
   const capturedProofSocket=needsSocketProof&&!readProof?null:proofSocket;
   const run=async()=>{
    const v=await (readProof?readProof():ports.read());
    if(!current())return null;
    if(!v){healthy=false;return null;}
    // Same consumer adopts canonical revision, no React key/scene remount.
    return accept(v,undefined,{proofSocket:capturedProofSocket})?v:null;
   };
   const promise=run().catch(()=>null).finally(()=>{if(pending===promise)pending=null});
   pending=promise;return promise;
  };
  // Liveness-only opaque token. A connected ACK-proven transport is not
   // canonical health and does not authorize any mutation or audio action.
   const connectedSocketOwner=()=>{
    const s=c.socket();return matchesCurrentSnapshot()&&s?.connected?s.owner:null;
   };
   return {refresh,accept,release:()=>{if(current())invalidate()},current,matchesCurrentSnapshot,connectedSocketOwner,verifiedSocket:()=>healthy?connectedSocketOwner():null};
 }
 const state=()=>ports.currentOwner()?last:null;
 // Read-only, exact current observation; never a verified socket or capability.
 return {register,invalidate,state,hasConsumer:()=>!!consumer,observationOnlyPlaying:()=>!!(ports.currentOwner()&&consumer&&last&&last.proof.phase==="playing"&&observationOnlyPlaying&&consumer.current()===last.snapshot)};
}
