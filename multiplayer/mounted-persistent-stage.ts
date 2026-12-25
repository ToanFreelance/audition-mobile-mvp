// Local same-owner persistent stage registration, no renderer/Audio/socket created here.
import type {ActiveAdmissionProof} from "./mounted-active-wire";
import {sameMountedPhase} from "./mounted-active-client";
export type MountedStageSnapshot={roomId:string;revision:number;status:string;matchStart?:unknown;participants:readonly {participantId:string;kind:string;role:string}[]};
type Verified<S>={snapshot:S;proof:ActiveAdmissionProof};
export type MountedStageConsumer<S>={
 current:()=>S;adopt:(snapshot:S)=>void;
 // Same actual transport instance; must be disconnected synchronously by detach.
 socket:()=>{owner:object;connected:boolean}|null;detach:()=>void;cancelRecovery?:()=>void;onPlayingVerified?:()=>void;
};
function sameOwner(a:ActiveAdmissionProof,b:ActiveAdmissionProof){
 return a.roomId===b.roomId&&a.incarnation===b.incarnation&&a.entryOperationId===b.entryOperationId&&a.sessionScope===b.sessionScope&&a.role===b.role&&a.version===b.version;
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
 return a.phase==="countdown"&&b.phase==="playing"&&a.match!.epochMs===b.match!.epochMs&&b.allLoaded;
}
export function createMountedPersistentStage<S extends MountedStageSnapshot>(ports:{currentOwner:()=>boolean;read:()=>Promise<Verified<S>|null>}){
 let healthy=false,generation=0,consumer:MountedStageConsumer<S>|null=null,last:Verified<S>|null=null,pending:Promise<Verified<S>|null>|null=null;
 function invalidate(){
  const old=consumer;healthy=false;consumer=null;last=null;pending=null;generation++;
  old?.detach();
 }
 function register(c:MountedStageConsumer<S>,initial:S){
  if(consumer||!ports.currentOwner()||c.current()!==initial||initial.status!=="waiting"||initial.matchStart!==null)return null;
  consumer=c;const n=++generation;
  const current=()=>ports.currentOwner()&&consumer===c&&generation===n;
  const accept=(v:Verified<S>,natural?:NaturalReturnWitness)=>{
   if(!current())return false;
   if(last&&!natural&&last.proof.phase==="playing"&&v.proof.phase==="waiting"
      &&sameOwner(last.proof,v.proof)&&v.proof.generation===last.proof.generation&&v.proof.revision>last.proof.revision&&v.proof.match===null){
     // Last peer may return before our local signed result read arrives.
     // This exact phase advance alone is NOT abandonment or own return.
     // Keep the render-only original stage, with no socket/control eligibility,
     // until its exact authenticated own returned witness is reconciled.
     healthy=false;return false;
   }
   if(last?!allowedMountedPhaseTransition(last.proof,v.proof,natural):v.snapshot.status!=="waiting"||v.snapshot.revision!==initial.revision){invalidate();return false;}
   last=v;c.adopt(v.snapshot);
   if(!current()||c.current()!==v.snapshot){if(current())invalidate();return false;}
   healthy=true;return true;
  };
  const refresh=()=>{
   if(!current())return Promise.resolve(null);
   if(pending)return pending;
   const run=async()=>{
    const v=await ports.read();
    if(!current())return null;
    if(!v){healthy=false;return null;}
    // Same consumer adopts canonical revision, no React key/scene remount.
    return accept(v)?v:null;
   };
   const promise=run().catch(()=>null).finally(()=>{if(pending===promise)pending=null});
   pending=promise;return promise;
  };
  return {refresh,accept,release:()=>{if(current())invalidate()},current,verifiedSocket:()=>{
    const s=c.socket();return current()&&healthy&&last&&c.current()===last.snapshot&&s?.connected?s.owner:null;
  }};
 }
 const state=()=>ports.currentOwner()?last:null;
 return {register,invalidate,state,hasConsumer:()=>!!consumer};
}
