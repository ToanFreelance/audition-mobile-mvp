// DORMANT DM43 P1a design-only controller. No React, fetch, storage, timers,
// broadcast, mutation, or production imports. Only fixture-dependency injection.
// Until verified session scope + atomic admission + mounted adapter are reviewed,
// this must remain false and unreferenced by EntryWaitingRoom/WaitingRoomPanel.
export const DM43_MOUNTED_GATE_ENABLED = true as const;

import {parseWaitingRequest, parseWaitingState, parseWaitingReceipt,
  type WaitingRequest, type WaitingState, type WaitingReceipt} from "./waiting-lifecycle-contract";

type StateRequest=Extract<WaitingRequest,{action:"state"}>;
type ActionRequest=Extract<WaitingRequest,{action:"heartbeat"|"leave"|"recover"}>;
type Fence=Extract<WaitingState,{enrolled:true}>;
type Snapshot={
  roomId:string;revision:number;status:string;matchStart?:unknown;
  participants:readonly {participantId:string;kind:string;role:string}[];
};
// Local trusted adapter abstractions, NOT new wire response fields.
// No raw bearer, provider token or credential stored. The stable opaque
// verified session scope and entry operation binding are NOT available in V2.
export type MountedScope={roomId:string;actorId:string;sessionScope:string;entryOperationId:string;bindingEpoch:number};
export type OwnPin=MountedScope&{incarnation:string};
type ClearedWitness={prior:OwnPin;clearedEpoch:number};
export type GateView<S>=
  |{kind:"blocked"|"unknown"|"checking"|"closed"|"left"}
  |{kind:"pending-host"}
  |{kind:"active";snapshot:S};
export type ReadOutcome={kind:"verified";raw:unknown}|{kind:"unknown"}|{kind:"failure";code:string};
type Ports<S extends Snapshot>={
  // Must resolve verified current account session and exact local entry scope
  // first. Missing/denied storage and invalid identity produce null.
  readVerifiedScope():Promise<MountedScope|null>;
  readOwnPin(scope:MountedScope):Promise<OwnPin|null>;
  // Required coherent synchronous generation check at every use/commit.
  // Adapter invalidates its verified identity/entry/pin generation
  // synchronously on session, entry-op, pin or mount-owner change. If its
  // proof cannot be current synchronously it MUST return false. No wire field.
  isCurrentBinding(scope:MountedScope,pin:OwnPin):boolean;
  // Must scope same authenticated session on transport and use no-store.
  readPrivate(request:StateRequest,scope:MountedScope):Promise<ReadOutcome>;
  readPublic(roomId:string):Promise<S>;
  // Existing canonical snapshot + own authenticated saved avatar checks.
  validateOwnSnapshot(snapshot:S,scope:MountedScope):boolean;
  // A mounted owner uses this to stop old transport, actions, stage and any
  // obsolete in-flight callbacks before EACH private transition/check.
  hideAndDetach():void;
  // CAS clear only exact own persisted pin (including local session/op scope).
  // Synchronous compare-and-clear of exact current verified owner+pin;
  // must share the adapter's coherent generation, never an async blind CAS.
  clearExactPin(pin:OwnPin):ClearedWitness|null;
  // A successful CAS invalidates the pin generation. Before publishing the
  // receipt, check the precise post-CAS witness in the SAME synchronous turn.
  // A new session/entry/mount/issuance must fail this witness.
  isCurrentClearedBinding(witness:ClearedWitness):boolean;
};
const sameScope=(a:MountedScope|null,b:MountedScope)=>!!a&&a.roomId===b.roomId&&a.actorId===b.actorId
  &&a.sessionScope===b.sessionScope&&a.entryOperationId===b.entryOperationId&&a.bindingEpoch===b.bindingEpoch;
const sameFence=(a:Fence,b:Fence)=>a.incarnation===b.incarnation&&a.lifecycle===b.lifecycle
  &&a.revision===b.revision&&a.generation===b.generation&&a.version===b.version;
const validScope=(s:MountedScope|null):s is MountedScope=>!!s&&
  typeof s.roomId==="string"&&typeof s.actorId==="string"&&s.actorId.length>0&&
  typeof s.sessionScope==="string"&&s.sessionScope.length>0&&
  typeof s.entryOperationId==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s.entryOperationId)&&Number.isSafeInteger(s.bindingEpoch)&&s.bindingEpoch>=0;

export function createDormantMountedWaitingGate<S extends Snapshot>(ports:Ports<S>){
  let stamp=0;
  let view:GateView<S>={kind:"blocked"};
  let terminalWitness:ClearedWitness|null=null;
  let bound:{scope:MountedScope;pin:OwnPin;fence:Fence}|null=null;
  // A single explicit write intent. No write function exists in these ports.
  // Unknown outcomes can only be reconciled via read-only state; V2 lacks a
  // session-bound read-only original receipt lookup, so never auto-enable.
  let operation:{request:ActionRequest;scope:MountedScope;pin:OwnPin;stamp:number;state:"awaiting"|"verifying"|"unknown"}|null=null;
  const invalidate=(kind:"checking"|"blocked"|"unknown"|"closed"|"left")=>{
    const value=++stamp; bound=null; terminalWitness=null; view={kind}; ports.hideAndDetach(); return value;
  };
  const activeStamp=(value:number)=>value===stamp;
  const bindingCurrent=(value:number,scope:MountedScope,pin:OwnPin)=>
    activeStamp(value)&&ports.isCurrentBinding(scope,pin);
  const ownPinMatches=(a:OwnPin|null,b:OwnPin)=>!!a&&sameScope(a,b)&&a.incarnation===b.incarnation;
  async function stillOwn(value:number,scope:MountedScope,pin:OwnPin){
    if(!activeStamp(value))return false;
    const identity=await ports.readVerifiedScope();
    if(!activeStamp(value)||!sameScope(identity,scope))return false;
    const stored=await ports.readOwnPin(scope);
    return ownPinMatches(stored,pin)&&bindingCurrent(value,scope,pin);
  }
  const hideUnknown=(value:number)=>{if(activeStamp(value)){bound=null;view={kind:"unknown"};}};
  const hideBlocked=(value:number)=>{if(activeStamp(value)){bound=null;view={kind:"blocked"};}};
  async function checkState(value:number,scope:MountedScope,pin:OwnPin):Promise<Fence|null>{
    const req=parseWaitingRequest({action:"state",roomId:scope.roomId,incarnation:pin.incarnation});
    if(!req||req.action!=="state"||!req.incarnation){hideBlocked(value);return null;}
    if(!bindingCurrent(value,scope,pin)){hideBlocked(value);return null;}
    const response=await ports.readPrivate(req,scope);
    if(!await stillOwn(value,scope,pin)||!bindingCurrent(value,scope,pin)){hideBlocked(value);return null;}
    if(response.kind==="unknown"){hideUnknown(value);return null;}
    // V2 failure "not-found"/"membership-required" cannot prove specifically closed.
    if(response.kind!=="verified"){hideBlocked(value);return null;}
    const parsed=parseWaitingState(response.raw,req);
    if(!parsed||!parsed.enrolled){hideBlocked(value);return null;}
    return parsed;
  }
  async function readOnlyReconcile(){
    // A read cannot resolve a prior write's exact historical outcome, even if
    // it now sees open/pending. Keep the exact operation frozen and UI hidden.
    const pending=operation;
    const value=invalidate(pending?"unknown":"checking");
    try{
      const scope=await ports.readVerifiedScope();
      if(!activeStamp(value))return;
      if(!validScope(scope)){hideBlocked(value);return;}
      const pin=await ports.readOwnPin(scope);
      if(!activeStamp(value))return;
      if(!pin||!sameScope(pin,scope)||!pin.incarnation||!bindingCurrent(value,scope,pin)){hideBlocked(value);return;}
      if(pending&&(!sameScope(scope,pending.scope)||!ownPinMatches(pin,pending.pin))){
        hideBlocked(value);return;
      }
      const before=await checkState(value,scope,pin);
      if(!activeStamp(value)||!before)return;
      if(!bindingCurrent(value,scope,pin)){hideBlocked(value);return;}
      if(pending){hideUnknown(value);return;}
      if(before.lifecycle==="pending-host"){
        bound={scope,pin,fence:before};view={kind:"pending-host"};return;
      }
      // Only an exact enrolled/open private fence can begin public GET.
      const snapshot=await ports.readPublic(scope.roomId);
      if(!await stillOwn(value,scope,pin)||!bindingCurrent(value,scope,pin)){hideBlocked(value);return;}
      if(snapshot.roomId!==scope.roomId||snapshot.status!=="waiting"||snapshot.matchStart!==null
        ||snapshot.revision!==before.revision||!snapshot.participants.some(p=>p.participantId===scope.actorId
          &&p.kind==="human"&&(p.role==="host"||p.role==="guest"))||!ports.validateOwnSnapshot(snapshot,scope)){
        hideUnknown(value);return;
      }
      // A close/pending transition can leave the public revision unchanged.
      // Re-read exact private own-inc fence before mounting the active roster.
      const after=await checkState(value,scope,pin);
      if(!activeStamp(value)||!after)return;
      if(!bindingCurrent(value,scope,pin)){hideBlocked(value);return;}
      if(after.lifecycle==="pending-host"){
        bound={scope,pin,fence:after};view={kind:"pending-host"};return;
      }
      if(!sameFence(before,after)){hideUnknown(value);return;}
      bound={scope,pin,fence:after};view={kind:"active",snapshot};
    }catch{hideUnknown(value);}
  }
  function planExplicit(action:"leave"|"recover",requestId:string):ActionRequest|null{
    if(!bound||operation||!(view.kind==="active"||view.kind==="pending-host")
      ||(action==="recover"&&view.kind!=="pending-host"))return null;
    const {scope,pin,fence}=bound;
    if(!bindingCurrent(stamp,scope,pin)){invalidate("blocked");return null;}
    const raw={action,roomId:scope.roomId,incarnation:pin.incarnation,revision:fence.revision,
      generation:fence.generation,version:fence.version,requestId};
    const request=parseWaitingRequest(raw);
    if(!request||!(request.action==="leave"||request.action==="recover"))return null;
    const value=invalidate("unknown");
    operation={request:Object.freeze({...request}),scope,pin,stamp:value,state:"awaiting"};
    return operation.request;
  }
  // The dispatcher may abandon ONLY its exact never-sent Leave while the
  // read-only authorization is pending. No receipt or pin change is created.
  function abandonUnsentLeave(exact:ActionRequest){
    const op=operation;
    if(!op||op.request!==exact||exact.action!=="leave"||op.state!=="awaiting"||!activeStamp(op.stamp))return false;
    operation=null;invalidate("blocked");return true;
  }
  function markUnknown(exact:ActionRequest){
    if(operation?.request===exact){
      operation.state="unknown";
      if(activeStamp(operation.stamp))invalidate("unknown");
    }
  }
  // ONLY an original receipt from a future authenticated same-session
  // authorized dispatcher may use this. No dispatcher here, no route import.
  // Unknown recheck cannot fabricate or consume a receipt.
  async function acceptOriginalReceipt(exact:ActionRequest,raw:unknown){
    const op=operation;
    if(!op||op.request!==exact||op.state!=="awaiting"||!activeStamp(op.stamp))return false;
    const receipt:WaitingReceipt|null=parseWaitingReceipt(raw,exact);
    if(!receipt){markUnknown(exact);return false;}
    op.state="verifying"; // one original receipt consumer across awaits
    try{
      if(!await stillOwn(op.stamp,op.scope,op.pin)||operation!==op||!bindingCurrent(op.stamp,op.scope,op.pin)){markUnknown(exact);return false;}
      if(exact.action==="leave"){
        // Never clear a new incarnation from a late receipt.
        const cleared=ports.clearExactPin(op.pin);
        if(!activeStamp(op.stamp)||operation!==op)return false;
        if(!cleared||!ownPinMatches(cleared.prior,op.pin)
          ||!Number.isSafeInteger(cleared.clearedEpoch)||cleared.clearedEpoch<=op.pin.bindingEpoch
          ||!ports.isCurrentClearedBinding(cleared)){markUnknown(exact);return false;}
        // Already detached/hidden by explicit plan; no callback/await between
        // coherent post-CAS witness and publishing the terminal local view.
        operation=null;stamp++;bound=null;terminalWitness=cleared;view={kind:receipt.decision==="closed"?"closed":"left"};return true;
      }
      // Recover's restored receipt is not merely permission to re-enter any
      // currently open room. Keep this original operation, scope and pin and
      // require its exact revision/generation/version on BOTH private reads.
      // An older coherent open snapshot or a newer unrelated episode cannot
      // consume this original receipt. Later state requires an explicitly
      // reviewed read-only reconciliation of the original operation.
      if(exact.action!=="recover"||receipt.decision!=="restored"){markUnknown(exact);return false;}
      const value=invalidate("checking");
      op.stamp=value;
      const currentOperation=()=>operation===op&&op.state==="verifying"&&bindingCurrent(value,op.scope,op.pin);
      const exactRestoredFence=(f:Fence|null):f is Fence=>!!f&&f.lifecycle==="open"&&
        f.incarnation===op.pin.incarnation&&f.revision===receipt.revision&&
        f.generation===receipt.generation&&f.version===receipt.version;
      if(!currentOperation()){markUnknown(exact);return false;}
      const before=await checkState(value,op.scope,op.pin);
      if(!currentOperation()||!exactRestoredFence(before)){markUnknown(exact);return false;}
      const snapshot=await ports.readPublic(op.scope.roomId);
      if(!await stillOwn(value,op.scope,op.pin)||!currentOperation()
        ||snapshot.roomId!==op.scope.roomId||snapshot.status!=="waiting"||snapshot.matchStart!==null
        ||snapshot.revision!==receipt.revision||!snapshot.participants.some(p=>p.participantId===op.scope.actorId
          &&p.kind==="human"&&(p.role==="host"||p.role==="guest"))||!ports.validateOwnSnapshot(snapshot,op.scope)){
        markUnknown(exact);return false;
      }
      const after=await checkState(value,op.scope,op.pin);
      if(!currentOperation()||!exactRestoredFence(after)){markUnknown(exact);return false;}
      // No asynchronous gap between exact own binding and mounted view.
      operation=null;bound={scope:op.scope,pin:op.pin,fence:after};view={kind:"active",snapshot};return true;
    }catch{markUnknown(exact);return false;}
  }
  const getView=()=>{
    // A rendering adapter must also synchronously invalidate/detach on
    // ownership change; never hand it an already-stale cached view.
    if((bound&&!bindingCurrent(stamp,bound.scope,bound.pin))
      ||(terminalWitness&&!ports.isCurrentClearedBinding(terminalWitness)))invalidate("blocked");
    return view;
  };
  return {getView,readOnlyReconcile,planExplicit,abandonUnsentLeave,markUnknown,acceptOriginalReceipt,
    pendingRequest:()=>operation?.request??null,invalidate:()=>invalidate("blocked")};
}
