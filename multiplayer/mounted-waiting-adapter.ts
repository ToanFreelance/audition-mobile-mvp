// Dormant product boundary. Deliberately no auth, fetch, sessionStorage,
// transport or write dispatcher: no provider-backed coherent binding exists.
import {DM43_MOUNTED_GATE_ENABLED, createDormantMountedWaitingGate,
  type MountedScope,type OwnPin,type GateView} from "./mounted-waiting-gate";

export function mountedWaitingRequested():boolean {
  return DM43_MOUNTED_GATE_ENABLED; // literal false in accepted controller.
}

type Snapshot={roomId:string;revision:number;status:string;matchStart?:unknown;
 participants:readonly {participantId:string;kind:string;role:string}[]};
type Ports<S extends Snapshot>=Parameters<typeof createDormantMountedWaitingGate<S>>[0];
/** An actual provider-backed port producer must establish verified same-session
 * admission receipt and coherent synchronous scope+pin generation. V2 dormant
 * route/client do not establish those. This producer cannot substitute a
 * public roster or local storage identity. Even if the flag were edited alone,
 * no gate can become active, render old stage or dispatch a request. */
export function createVerifiedMountedPorts<S extends Snapshot>(_roomId:string):Ports<S>|null{
  return null;
}

type LocalPinSeed=Omit<OwnPin,"bindingEpoch">;
// Detached coherent owner primitive for a future reviewed mounted adapter.
// create() is local injection, NOT a provider verification/receipt mint.
// No persisted storage; actual provider must guarantee exact persistent CAS
// and synchronous identity invalidation before using this primitive.
export function createDetachedBindingOwner(onDetach:()=>void){
 let epoch=0,scope:MountedScope|null=null,pin:OwnPin|null=null;
 const same=(a:MountedScope|null,b:MountedScope)=>!!a&&a.roomId===b.roomId&&a.actorId===b.actorId
   &&a.sessionScope===b.sessionScope&&a.entryOperationId===b.entryOperationId&&a.bindingEpoch===b.bindingEpoch;
 const identity=(a:MountedScope|null,b:MountedScope)=>!!a&&a.roomId===b.roomId&&a.actorId===b.actorId
   &&a.sessionScope===b.sessionScope&&a.entryOperationId===b.entryOperationId;
 function invalidate(){
   scope=null;pin=null;const revokedEpoch=++epoch;
   onDetach();
   return revokedEpoch;
 }
 function acceptSyntheticVerifiedSeed(seed:LocalPinSeed){ // fixture/future injected proof only
   let expected:number;
   try{expected=invalidate();}catch{return null;}
   // Detach code may synchronously revoke again or install a newer verified
   // owner. Never mint the original seed at that newer generation, or erase
   // an owner established reentrantly while its caller was detaching.
   if(epoch!==expected||scope!==null||pin!==null)return null;
   scope={roomId:seed.roomId,actorId:seed.actorId,sessionScope:seed.sessionScope,
    entryOperationId:seed.entryOperationId,bindingEpoch:expected};pin={...scope,incarnation:seed.incarnation};
   return {...pin};
 }
 function isCurrentBinding(want:MountedScope,wantPin:OwnPin){
   return !!pin&&same(scope,want)&&same(pin,wantPin)&&pin.incarnation===wantPin.incarnation;
 }
 function compareClear(want:OwnPin){
   if(!isCurrentBinding(want,want))return null;
   const prior={...want};pin=null;scope={...want,bindingEpoch:++epoch};
   return {prior,clearedEpoch:epoch};
 }
 function isCurrentClearedBinding(w:{prior:OwnPin;clearedEpoch:number}){
   return pin===null&&identity(scope,w.prior)&&scope!.bindingEpoch===w.clearedEpoch&&epoch===w.clearedEpoch;
 }
 return {invalidate,acceptSyntheticVerifiedSeed,isCurrentBinding,compareClear,isCurrentClearedBinding,
   observedScope:()=>scope&&({...scope}),observedPin:()=>pin&&({...pin})};
}

/** No stage on an unavailable mounted provider. No legacy fallback on
 * explicit mounted mode; current ordinary OFF Entry is handled separately. */
export function mountedUnavailableView<S>():GateView<S>{return {kind:"blocked"};}
