// Local actual dispatcher and same document owner bridge. No activation until
// server signed state/session/action/lookup contracts and Entry admission pin
// producer, storage lifecycle and actual stage/transport integration reviewed.
import {DM43_MOUNTED_GATE_ENABLED,createDormantMountedWaitingGate,type MountedScope,type OwnPin,type GateView} from "./mounted-waiting-gate";
import {createDetachedBindingOwner} from "./mounted-waiting-adapter";
import {parseSignedWaitingState,parseSignedOriginalReceipt,makeOriginalReconcileRequest,parseSignedReconcileReceipt,validSessionScope,type OriginalAction,type SignedWaitingState} from "./mounted-waiting-wire";
import type {WaitingReceipt} from "./waiting-lifecycle-contract";
import {createMountedPlayingObservation,type PlayingSnapshot} from "./mounted-playing-observation";
import {readOwnActiveBinding} from "./active-binding-draft";
import {createMountedPhaseReader,createMountedActiveMutation,makeMountedPhaseRead,mountedActiveClientReleased,sameMountedPhase,mountedBossProtocolFields,type MountedActiveRequest,type MountedActiveReceipt,type LoadedRecoveryScope} from "./mounted-active-client";
import {parseResultsReturnResponse,parseUnmarkedStartManifestDraft,type ResultsReturnScope,type ResultsReturnState,type NaturalResultReadScope,type NaturalResultReadResponse} from "./results-return-contract";
import {createMountedPersistentStage,type MountedStageConsumer,type NaturalReturnWitness,type WaitingRebindFence} from "./mounted-persistent-stage";
import type {ActiveAdmissionProof} from "./mounted-active-wire";
import {makeMountedControlRequest,parseMountedControlReceipt,type MountedControlRequest,type MountedControlReceipt} from "./mounted-control-wire";
import {terminalRankClientReleased,type RankOwnerPort,type RankOwnerProof} from "./terminal-rank-client";
import type {RankDisplayScope} from "./rank-results-display";
import {P2_ELIGIBILITY_HEARTBEAT_RELEASED,buildActiveEligibilityHeartbeat,parseHeartbeatDisposition,parseSignedWaitingPulseDenial,createEligibilityHeartbeatPulse,type EligibilityHeartbeatWire} from "./eligibility-heartbeat";
export const MOUNTED_PROVIDER_DISPATCH_RELEASED=true as const;
// Current mounted Entry is verified WAITING only. No verified persistent
// active Panel/transport owner exists, so this gate MUST remain false.
const MOUNTED_ACTIVE_STAGE_OWNER_READY=true as const;
const enabled=()=>Boolean(MOUNTED_PROVIDER_DISPATCH_RELEASED&&DM43_MOUNTED_GATE_ENABLED);
export const mountedAdmissionRequested=()=>enabled();
type StageLease<S extends Snapshot>=NonNullable<ReturnType<ReturnType<typeof createMountedPersistentStage<S>>["register"]>>;
type Snapshot={modeId?:unknown;roomId:string;revision:number;status:string;matchStart?:unknown;participants:readonly {participantId:string;kind:string;role:string}[]};
type ScopeProof=Omit<OwnPin,"bindingEpoch">;
type Identity<S extends Snapshot>={actorId:string;validateOwnSnapshot:(snapshot:S)=>boolean};
type IdentityRead<S extends Snapshot>=()=>Promise<Identity<S>|null>;
type StoredPin=ScopeProof;
type DispatcherView<S>=GateView<S>|{kind:"unknown"};
type OriginalDiagnostic={disposition:"active"|"historical";receipt:WaitingReceipt|MountedControlReceipt|MountedActiveReceipt};
export type MountedPanelControlPort<S extends Snapshot>={
 current:()=>{snapshot:S;actorId:string;role:"host"|"guest"}|null;
 verifiedForRender:()=>{snapshot:S;actorId:string;role:"host"|"guest"}|null;
 renderCurrent:()=>{snapshot:S;actorId:string;role:"host"|"guest"}|null;
 observationOnlyPlaying:()=>boolean;
 persistentRequested:()=>boolean;
 registerStage:(consumer:MountedStageConsumer<S>)=>(Omit<StageLease<S>,"accept">&{observeLoss:()=>void;refreshHint:()=>Promise<Awaited<ReturnType<StageLease<S>["refresh"]>>|"deferred">})|null;
 control:(payload:Record<string,unknown>,onLoadedNotSent?:()=>void)=>Promise<S|null>;
 canRecoverLoaded:(scope:LoadedRecoveryScope,validate:(snapshot:S)=>boolean)=>boolean;
 recoverLoaded:(scope:LoadedRecoveryScope,signal:AbortSignal,validate:(snapshot:S)=>boolean,positiveOnly?:boolean,onLookupStart?:()=>boolean)=>Promise<"loaded"|"retry"|"unneeded"|null>;
 playingRecoveryPending:()=>boolean;
 recoverPlaying:()=>Promise<S|null>;
 leave:()=>Promise<boolean>;
 // Current exact mounted canonical phase evidence; not a new read or authority issuer.
 scoringEvidence:()=>{snapshot:S;proof:ActiveAdmissionProof;actorId:string}|null;
 refreshScoringEvidence:()=>Promise<{snapshot:S;proof:ActiveAdmissionProof;actorId:string}|null>;
 // Signed phase read does not mint stage/transport authority.
 readActivePhase:()=>Promise<{snapshot:S;proof:ActiveAdmissionProof}|null>;
 /** Dormant read-only terminal rank owner; no room mutation or new admission. */
 rankOwner:RankOwnerPort;
 readNaturalResult:(scope:NaturalResultReadScope,signal:AbortSignal)=>Promise<NaturalResultReadResponse|null>;
 mutateNaturalResult:(scope:ResultsReturnScope,action:"results-report"|"results-return"|"results-reconcile",incarnation:string,expectedRevision:number,requestId:string,signal:AbortSignal)=>Promise<ReturnType<typeof parseResultsReturnResponse>>;
 refreshStage:()=>Promise<S|null>;
 acquireCountdown:(signal:AbortSignal)=>Promise<S|null>;
 exitPreload:(payload:Record<string,unknown>)=>Promise<"waiting"|"left"|null>;
 reconcilePreloadExit:()=>Promise<void>;
};
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const storageKey=(roomId:string,actorId:string)=>"danceup-waiting-pin-v1:"+roomId+":"+actorId;
function parseStoredPin(raw:string|null,roomId:string,actorId:string):StoredPin|null{
 if(!raw)return null;
 try{
 const v=JSON.parse(raw) as Record<string,unknown>;
 if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).length!==5
  ||v.roomId!==roomId||v.actorId!==actorId||!uuid(v.incarnation)||!uuid(v.entryOperationId)||!validSessionScope(v.sessionScope))return null;
 return {roomId,actorId,incarnation:v.incarnation,sessionScope:v.sessionScope,entryOperationId:v.entryOperationId};
 }catch{return null;}
}
const sameStored=(a:StoredPin|null,b:ScopeProof)=>!!a&&a.roomId===b.roomId&&a.actorId===b.actorId&&a.incarnation===b.incarnation&&a.sessionScope===b.sessionScope&&a.entryOperationId===b.entryOperationId;
type DocumentAuthority=Readonly<{roomId:string;actorParticipantId:string;role:"host"|"guest";incarnation:string;sessionScope:string;entryOperationId:string;bindingEpoch:number;episode:number}>;
type CurrentDocumentOwner={token:object;readPlaying:()=>DocumentAuthority|null;revoke:()=>void};
let currentDocumentOwner:CurrentDocumentOwner|null=null;
let documentAttemptEpoch=0;
// I29 obtains authority only from same actual mounted Entry owner. Waiting
// state is not a proof of Playing episode: until signed active-phase adapter
// exists, mounted owner readPlaying deliberately returns null. No public fallback.
export function readMountedPlayingAuthorityDraft():DocumentAuthority|null{
 return enabled()?currentDocumentOwner?.readPlaying()??null:null;
}
function claimDocument(owner:CurrentDocumentOwner,attempt:number):boolean{
 if(attempt!==documentAttemptEpoch)return false;
 const old=currentDocumentOwner;
 if(old===owner)return true;
 currentDocumentOwner=null;
 if(old)old.revoke();
 if(attempt!==documentAttemptEpoch||currentDocumentOwner!==null)return false; // reentrant newer owner may win, never clobber
 currentDocumentOwner=owner;return true;
}
function releaseDocument(owner:CurrentDocumentOwner){if(currentDocumentOwner===owner)currentDocumentOwner=null;}
type CorePorts<S extends Snapshot>=Parameters<typeof createDormantMountedWaitingGate<S>>[0];
type DispatchDeps<S extends Snapshot>={
 gate:ReturnType<typeof createDormantMountedWaitingGate<S>>;
 verifiedCurrent:()=>boolean;
 // fresh signed state must still equal exact original action fence.
 checkOriginal:(request:OriginalAction)=>Promise<boolean>;
 allowLeaveDispatch?:()=>boolean;
 sendOriginal:(request:OriginalAction)=>Promise<WaitingReceipt|null>;
 lookupOriginal:(request:OriginalAction)=>Promise<OriginalDiagnostic|null>;
 publish:(view:DispatcherView<S>,diagnostic?:OriginalDiagnostic)=>void;
 makeControl?:(payload:Record<string,unknown>)=>MountedControlRequest|null;
 checkControl?:(request:MountedControlRequest)=>Promise<boolean>;
 sendControl?:(request:MountedControlRequest)=>Promise<{disposition:"active"|"historical";receipt:MountedControlReceipt}|null>;
 verifyControl?:(receipt:MountedControlReceipt,request:MountedControlRequest)=>boolean;
};
export function createMountedDispatcherCore<S extends Snapshot>(deps:DispatchDeps<S>){
 let serial=0,busy=false,pendingControl:MountedControlRequest|null=null;
 const invalidate=()=>{serial++;busy=false;deps.gate.invalidate();deps.publish(deps.gate.getView());};
 const current=(n:number)=>n===serial&&deps.verifiedCurrent();
 async function refresh(){
   if(busy||pendingControl||!deps.verifiedCurrent())return;
   const n=++serial;busy=true;
   try{await deps.gate.readOnlyReconcile();if(current(n)){busy=false;deps.publish(deps.gate.getView());}}
   finally{if(n===serial)busy=false;}
 }
 // Read-only pre-dispatch work has one bounded deadline; do not turn a
 // late private/public read into permission for a stale Leave.
 const LEAVE_PREFLIGHT_MS=8_000;
 async function beforeLeaveDeadline<T>(deadline:number,read:()=>Promise<T>):Promise<{ok:true;value:T}|{ok:false}>{
   if(!Number.isFinite(deadline)||performance.now()>=deadline)return {ok:false};
   let timer:ReturnType<typeof setTimeout>|undefined;
   try{
     const result=await Promise.race([
       Promise.resolve().then(read).then(value=>({ok:true as const,value}),()=>({ok:false as const})),
       new Promise<{ok:false}>(resolve=>{timer=setTimeout(()=>resolve({ok:false}),Math.max(0,deadline-performance.now()));}),
     ]);
     return result.ok&&performance.now()<deadline?result:{ok:false};
   }finally{if(timer!==undefined)clearTimeout(timer);}
 }
 async function refreshForLeave(deadline:number){
   if(busy||pendingControl||deps.gate.pendingRequest()||!deps.verifiedCurrent())return false;
   const n=++serial;busy=true;
   try{
     const result=await beforeLeaveDeadline(deadline,()=>deps.gate.readOnlyReconcile());
     if(!result.ok){if(n===serial)invalidate();return false;}
     if(!current(n))return false;
     busy=false;deps.publish(deps.gate.getView());
     return current(n)&&deps.gate.getView().kind==="active";
   }finally{if(n===serial)busy=false;}
 }
 async function explicit(action:"leave"|"recover",requestId:string,leaveDeadline=performance.now()+LEAVE_PREFLIGHT_MS){
   if(busy||pendingControl||!deps.verifiedCurrent())return false;
   const request=deps.gate.planExplicit(action,requestId);
   if(!request)return false;
   const n=++serial;busy=true;deps.publish(deps.gate.getView());
   try{
     if(action==="leave"){
       const verified=await beforeLeaveDeadline(leaveDeadline,()=>deps.checkOriginal(request));
       if(!verified.ok||!verified.value||!current(n)||deps.allowLeaveDispatch?.()===false){
         // No send has occurred. Only the exact planned, awaiting Leave may
         // be discarded; never clear a sent or uncertain original.
         if(n===serial){if(!deps.gate.abandonUnsentLeave(request))deps.gate.markUnknown(request);}
         return false;
       }
     }else if(!await deps.checkOriginal(request)||!current(n)){if(n===serial)deps.gate.markUnknown(request);return false;}
     const receipt=await deps.sendOriginal(request); // once; NEVER replay automatically
     if(!current(n))return false;
     if(!receipt){deps.gate.markUnknown(request);return false;}
     const accepted=await deps.gate.acceptOriginalReceipt(request,receipt);
     if(n===serial)deps.publish(deps.gate.getView());
     return accepted;
   }catch{if(n===serial)deps.gate.markUnknown(request);return false;}
   finally{if(n===serial){busy=false;deps.publish(deps.gate.getView());}}
 }
 async function control(payload:Record<string,unknown>):Promise<S|null>{
   if(busy||pendingControl||deps.gate.pendingRequest()||!deps.verifiedCurrent()||deps.gate.getView().kind!=="active")return null;
   const request=deps.makeControl?.(payload);if(!request||!deps.checkControl||!deps.sendControl||!deps.verifyControl)return null;
   const n=++serial;busy=true;pendingControl=request;deps.gate.invalidate();deps.publish({kind:"unknown"});
   try{
     if(!current(n)||!await deps.checkControl(request)||!current(n))return null;
     const result=await deps.sendControl(request);
     if(!current(n)||!result||result.disposition!=="active")return null;
     await deps.gate.readOnlyReconcile();
     const view=deps.gate.getView();
     if(!current(n)||view.kind!=="active"||view.snapshot.revision!==result.receipt.revision||!deps.verifyControl(result.receipt,request)){
       if(n===serial)deps.gate.invalidate();return null;
     }
     pendingControl=null;busy=false;deps.publish(view);return view.snapshot;
   }catch{if(n===serial)deps.gate.invalidate();return null;}
   finally{if(n===serial){busy=false;if(pendingControl)deps.publish({kind:"unknown"});}}
 }
 async function reconcileUnknown(){
   if(pendingControl){
     if(busy||!deps.verifiedCurrent()||!deps.sendControl)return null;
     const request=pendingControl,n=++serial;busy=true;
     try{
       const result=await deps.sendControl({...request,mode:"reconcile"});
       if(!current(n)||pendingControl!==request||!result)return null;
       deps.publish({kind:"unknown"},result);return result;
     }catch{return null;}finally{if(n===serial)busy=false;}
   }
   const request=deps.gate.pendingRequest();
   if(busy||!request||deps.gate.getView().kind!=="unknown"||!deps.verifiedCurrent())return null;
   const n=++serial;busy=true;
   try{
     // Explicit lookup only; historical OR active proof is diagnostic and
     // never remints, clears or mounts from a newer uncertain episode.
     const receipt=await deps.lookupOriginal(request);
     if(!current(n)||deps.gate.pendingRequest()!==request||!receipt)return null;
     deps.publish(deps.gate.getView(),receipt);
     return receipt;
   }catch{return null;}
   finally{if(n===serial)busy=false;}
 }
 return {refresh,refreshForLeave,explicit,control,reconcileUnknown,invalidate,controlsBlocked:()=>busy||pendingControl!==null};
}

// Browser network operations, literal release guard above; no raw actor/session
// from JS in request. Credentials same origin and no-store.
async function postSigned(payload:unknown, distinguishDenial=false,signal?:AbortSignal):Promise<unknown>{
 if(!enabled()||signal?.aborted)return null;
 try{
   const response=await fetch("/api/multiplayer/waiting-lifecycle",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),signal});
   if(signal?.aborted)return null;
   return response.ok?await response.json():distinguishDenial&&[400,401,403,404,409].includes(response.status)?{ok:false}:null;
 }catch{return null;}
}
async function postMountedControl(request:MountedControlRequest){
 if(!enabled())return null;
 try{const response=await fetch("/api/multiplayer/room",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(request)});
  return response.ok?parseMountedControlReceipt(await response.json(),request):null;
 }catch{return null;}
}
async function postMountedActive(request:MountedActiveRequest,signal?:AbortSignal):Promise<unknown>{
 if(!enabled()||!mountedActiveClientReleased()||!MOUNTED_ACTIVE_STAGE_OWNER_READY||signal?.aborted)return null;
 try{const response=await fetch("/api/multiplayer/room",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(request),signal});
 if(signal?.aborted)return null;
 return response.ok?await response.json():null;}catch{return null;}
}
async function signedState(roomId:string,incarnation:string,signal?:AbortSignal):Promise<SignedWaitingState|null>{
 const req={action:"state" as const,roomId,incarnation};
 const raw=await postSigned(req,false,signal);
 return signal?.aborted?null:parseSignedWaitingState(raw,req);
}
/** Read-only private classifier for an already issued own stored pin. A local
 * pin merely chooses which signed state to ask; denial/unavailability must
 * never fall through to public/legacy admission. */
export async function probeOwnMountedEntryMode(roomId:string,actorId:string,current:()=>boolean):Promise<"absent"|"mounted"|"blocked">{
 if(!enabled()||!current())return "blocked";
 try{
   const k=storageKey(roomId,actorId),raw=sessionStorage.getItem(k);
   if(raw===null)return "absent";
   const pin=parseStoredPin(raw,roomId,actorId);if(!pin)return "blocked";
   const proof=await signedState(pin.roomId,pin.incarnation);
   return current()&&sameStored(parseStoredPin(sessionStorage.getItem(k),roomId,actorId),pin)&&proof?.sessionScope===pin.sessionScope?"mounted":"blocked";
 }catch{return "blocked";}
}
type MountedPlayingSource={current:()=>{snapshot:PlayingSnapshot;verifiedSocket:boolean;socketOwner:object|null}|null;canonical:(snapshot:PlayingSnapshot)=>boolean;cancelRecovery:()=>void};
export type BrowserMountedDispatcher<S extends Snapshot>=Omit<ReturnType<typeof createMountedDispatcherCore<S>>,"reconcileUnknown">&{
 reconcileUnknown:()=>Promise<OriginalDiagnostic|null>;
 panelControl:MountedPanelControlPort<S>;
 attachPlayingObservation:(source:MountedPlayingSource)=>ReturnType<typeof createMountedPlayingObservation>|null;
};
export async function createBrowserMountedDispatcher<S extends Snapshot>(input:{
 roomId:string;resolveIdentity:IdentityRead<S>;active:()=>boolean;
 publish:(view:DispatcherView<S>,diagnostic?:OriginalDiagnostic)=>void;
 detach:()=>void;
 rebindFence?:WaitingRebindFence;
 onWaitingRebind?:(fence:WaitingRebindFence)=>void;
}):Promise<BrowserMountedDispatcher<S>|null>{
 if(!enabled()||!input.active())return null; // even before identity, storage, fetch or claim
 // The actual admission receipt producer is not integrated. An unavailable
 // storage pin cannot mint from public room or state without prior inc.
 const attempt=++documentAttemptEpoch;
 const old=currentDocumentOwner;currentDocumentOwner=null;try{if(old)old.revoke();}catch{return null;}
 if(!input.active()||attempt!==documentAttemptEpoch||currentDocumentOwner)return null;
 const identity=await input.resolveIdentity();
 if(!input.active()||attempt!==documentAttemptEpoch||!identity||!identity.actorId.startsWith("player-")||!uuid(identity.actorId.slice(7)))return null;
 let storage:Storage,stored:StoredPin|null,key=storageKey(input.roomId,identity.actorId);
 try{storage=sessionStorage;stored=parseStoredPin(storage.getItem(key),input.roomId,identity.actorId);}catch{return null;}
 if(!stored)return null;
 const rebind=input.rebindFence;
 let awaitingRebindRegistration=!!rebind;
 const exactRebindState=(proof:SignedWaitingState)=>!rebind||proof.sessionScope===rebind.proof.sessionScope
  &&proof.role===rebind.proof.role&&proof.state.incarnation===rebind.proof.incarnation&&proof.state.lifecycle==="open"
  &&proof.state.generation===rebind.proof.generation&&proof.state.version===rebind.proof.version&&proof.state.revision>=rebind.proof.revision;
 if(rebind&&(!sameStored(stored,{actorId:rebind.actorId,roomId:rebind.proof.roomId,incarnation:rebind.proof.incarnation,
   entryOperationId:rebind.proof.entryOperationId,sessionScope:rebind.proof.sessionScope})||rebind.proof.phase!=="waiting"))return null;
 const initial=await signedState(stored.roomId,stored.incarnation);
 if(!input.active()||attempt!==documentAttemptEpoch||!initial||initial.sessionScope!==stored.sessionScope||!exactRebindState(initial))return null;
 let disposed=false,role=initial.role,episode=initial.state.version,lastSigned=initial,currentIdentity=identity;
 let cancelCore:()=>void=()=>{};
 let eligibilityPulse:{start:()=>void;stop:()=>void;invalidateAttempt:()=>void;tick:()=>Promise<void>}|null=null;
 let stopEligibilityPulse:()=>void=()=>{};
 let playingObserver:ReturnType<typeof createMountedPlayingObservation>|null=null;
 const owner=createDetachedBindingOwner(input.detach);
 const seeded=owner.acceptSyntheticVerifiedSeed(stored);
 if(!seeded)return null;
 const currentPin=()=>{try{return parseStoredPin(storage.getItem(key),input.roomId,identity.actorId)}catch{return null;}};
 const sameStoredPin=()=>sameStored(currentPin(),seeded);
 const documentOwner:CurrentDocumentOwner={token:{},readPlaying:()=>playingObserver?.currentAuthority()??null,revoke:()=>{
   disposed=true;playingObserver?.invalidate();owner.invalidate();cancelCore();input.publish({kind:"blocked"});
 }};
 if(!input.active()||attempt!==documentAttemptEpoch){owner.invalidate();return null;}
 if(!claimDocument(documentOwner,attempt))return null;
 if(!input.active()||attempt!==documentAttemptEpoch||currentDocumentOwner!==documentOwner){
   releaseDocument(documentOwner);documentOwner.revoke();return null;
 }
 const bindingCurrent=(scope:MountedScope,pin:OwnPin)=>input.active()&&!disposed&&currentDocumentOwner===documentOwner&&sameStoredPin()&&owner.isCurrentBinding(scope,pin);
 const readScope=async()=>{
   const now=await input.resolveIdentity();
   if(now?.actorId!==seeded.actorId||!input.active()||disposed||!sameStoredPin())return null;
   currentIdentity=now;return owner.observedScope();
 };
 const readMountedPublic=async(roomId:string,signal?:AbortSignal)=>{
   if(disposed||!sameStoredPin()||signal?.aborted)throw Error("Mounted binding unavailable.");
   const response=await fetch("/api/multiplayer/room?roomId="+encodeURIComponent(roomId),{credentials:"same-origin",cache:"no-store",signal});
   const raw=await response.json();
   if(signal?.aborted||!response.ok||raw?.ok!==true||!raw.snapshot)throw Error("Mounted room unavailable.");
   return raw.snapshot as S;
 };
 const ports:CorePorts<S>={
   readVerifiedScope:readScope,readOwnPin:async()=>sameStoredPin()?owner.observedPin():null,
   isCurrentBinding:bindingCurrent,
   readPrivate:async(req,scope)=>{
     const raw=await postSigned(req);
     const proof=parseSignedWaitingState(raw,req);
     if(!proof||proof.sessionScope!==scope.sessionScope||!bindingCurrent(scope,seeded)||(awaitingRebindRegistration&&!exactRebindState(proof)))return {kind:"unknown"};
     // Actual role only from signed state; a role/episode switch blocks old
     // owner and must be reconciled explicitly before new stage activation.
     if(proof.role!==role&&proof.state.revision===lastSigned.state.revision
       &&proof.state.generation===lastSigned.state.generation&&proof.state.version===lastSigned.state.version)return {kind:"unknown"};
     if(proof.role!==role||proof.state.version!==episode){
       // Signed phase/role transition detaches old stage/transport before
       // adoption. No Playing authority is minted here; actual active-phase
       // proof and synchronous provider-revocation adapter still absent.
       playingObserver?.invalidate();input.detach();if(!bindingCurrent(scope,seeded))return {kind:"unknown"};
       role=proof.role;episode=proof.state.version;
     }
     lastSigned=proof;
     return {kind:"verified",raw:proof.state};
   },
   readPublic:readMountedPublic,
   validateOwnSnapshot:(snapshot,scope)=>scope.actorId===currentIdentity.actorId&&currentIdentity.validateOwnSnapshot(snapshot)
     &&snapshot.participants.some(p=>p.participantId===scope.actorId&&p.kind==="human"&&p.role===role),
   hideAndDetach:input.detach,
   clearExactPin:pin=>{
     if(!bindingCurrent(pin,pin))return null;
     // Same JS turn exact compare-clear; no storage write/mutation/async gap.
     try{if(!sameStoredPin())return null;storage.removeItem(key);if(storage.getItem(key)!==null)return null;}
     catch{return null;}
     return owner.compareClear(pin);
   },
   isCurrentClearedBinding:w=>{
     try{return !disposed&&currentDocumentOwner===documentOwner&&storage.getItem(key)===null&&owner.isCurrentClearedBinding(w)}
     catch{return false;}
   },
 };
 const phaseReader=createMountedPhaseReader<S>({
   pin:()=>bindingCurrent(seeded,seeded)?owner.observedPin():null,
   current:pin=>bindingCurrent(pin,pin),
   readPrivate:(pin,signal)=>postSigned(makeMountedPhaseRead(pin),true,signal),
   readPair:(pin,signal)=>postSigned({...makeMountedPhaseRead(pin),action:"mounted-phase-pair"},true,signal),
   denied:()=>{phaseReader.invalidate();invalidate();},
   readPublic:(pin,signal)=>readMountedPublic(pin.roomId,signal),
   canonical:(snapshot,pin)=>ports.validateOwnSnapshot(snapshot,pin),
 });
 const persistentStage=createMountedPersistentStage<S>({
   currentOwner:()=>bindingCurrent(seeded,seeded),
   read:phaseReader.read,
   readProof:async()=>{
     const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12_000);
     try{return await phaseReader.readScoped(controller.signal);}
     finally{controller.abort();clearTimeout(timer);}
   },
   requestWaitingRebind:fence=>{
     // Only the tracked read path, never a mutation's accept continuation.
     if(!input.onWaitingRebind||!stageRegistration?.current()||!stageBusy||!stageRead||persistentRevoked
       ||!authorityAvailable()||gate.pendingRequest()||gate.getView().kind!=="active"||readyAwaiting||playingAwaiting
       ||fence.actorId!==seeded.actorId||!sameStoredPin())return false;
     // Revoke old document, stop pulse, detach stage/socket synchronously.
     // Do not clear the persisted pin, adopt the new snapshot or replay anything.
     invalidate();
     input.onWaitingRebind(fence);
     return true;
   },
 });
 let stageRegistration:StageLease<S>|null=null;
 // Ephemeral, action-specific, single-use witness from the immediately
 // preceding signed own Results read + canonical phase adoption. Not socket
 // authority. Pending may REPORT only; reported may RETURN only.
 let naturalMutationProof:{registered:StageLease<S>;snapshot:S;proof:ActiveAdmissionProof;scope:ResultsReturnScope;at:number;operation:"results-report"|"results-return"}|null=null;
 let stageBusy=false,readyAwaiting=false,playingAwaiting=false,persistentRevoked=false,waitingOriginal:MountedControlRequest|null=null;
 let stageRead:ReturnType<StageLease<S>["refresh"]>|null=null;
 let dirtyStageHint:StageLease<S>|null=null;
 let nextPlayingRecoveryAt=0;
 const activeMutation=createMountedActiveMutation<S>({
   pin:()=>bindingCurrent(seeded,seeded)?owner.observedPin():null,
   current:pin=>bindingCurrent(pin,pin),
   readVerified:signal=>signal?phaseReader.readScoped(signal):phaseReader.read(),
   send:postMountedActive,
   ready:()=>Boolean(MOUNTED_ACTIVE_STAGE_OWNER_READY&&mountedActiveClientReleased()&&stageRegistration?.verifiedSocket()),
   readyForPositiveLoadedRecovery:()=>Boolean(MOUNTED_ACTIVE_STAGE_OWNER_READY&&mountedActiveClientReleased()&&stageRegistration?.matchesCurrentSnapshot()),
   readyForCountdownRecovery:()=>Boolean(MOUNTED_ACTIVE_STAGE_OWNER_READY&&mountedActiveClientReleased()&&stageRegistration?.matchesCurrentSnapshot()),
   // START manifest freezing remains existing Panel callback. Do not
   // claim its canonical validator until actual persistent owner is wired.
   validateManifest:(manifest,snapshot)=>parseUnmarkedStartManifestDraft(manifest)&&ownObject(manifest)
     &&manifest.roomId===snapshot.roomId&&manifest.roomRevision===snapshot.revision,
   validateNatural:(request,receipt,raw)=>{
     const m=request.match;if(!m||m.epochMs===null)return false;
     const parsed=parseResultsReturnResponse(raw,{roomId:request.roomId,actorParticipantId:seeded.actorId,matchId:m.matchId,startRevision:m.startRevision,epochMs:m.epochMs});
     return !!parsed&&parsed.state.incarnation===seeded.incarnation&&parsed.snapshot.revision===receipt.revision&&parsed.snapshot.status===receipt.phase
       &&(request.operation!=="results-report"||parsed.state.phase!=="pending")&&(request.operation!=="results-return"||parsed.state.phase==="returned");
   },
 });
 const gate=createDormantMountedWaitingGate(ports);
 const core=createMountedDispatcherCore({
  gate,verifiedCurrent:()=>input.active()&&!disposed&&currentDocumentOwner===documentOwner&&sameStoredPin(),
  checkOriginal:async req=>{
   const proof=await signedState(req.roomId,req.incarnation);
   return !!proof&&proof.sessionScope===seeded.sessionScope&&proof.state.revision===req.revision&&proof.state.generation===req.generation&&proof.state.version===req.version
    &&bindingCurrent(seeded,seeded);
  },
  allowLeaveDispatch:()=>document.visibilityState==="visible"&&navigator.onLine!==false&&bindingCurrent(seeded,seeded),
  sendOriginal:async req=>parseSignedOriginalReceipt(await postSigned(req),req,seeded.sessionScope),
  lookupOriginal:async req=>{
   const q=makeOriginalReconcileRequest(req);
   return q?parseSignedReconcileReceipt(await postSigned(q),req,seeded.sessionScope):null;
  },
  makeControl:payload=>{const view=gate.getView();return view.kind==="active"?makeMountedControlRequest(payload,{roomId:seeded.roomId,incarnation:seeded.incarnation,entryOperationId:seeded.entryOperationId,sessionScope:seeded.sessionScope,
    role,revision:lastSigned.state.revision,generation:lastSigned.state.generation,version:lastSigned.state.version,...mountedBossProtocolFields(view.snapshot)},crypto.randomUUID()):null;},
  checkControl:async req=>{
    const proof=await signedState(req.roomId,req.incarnation);
    return !!proof&&proof.sessionScope===req.sessionScope&&proof.role===req.role&&proof.state.lifecycle==="open"&&proof.state.revision===req.revision
      &&proof.state.generation===req.generation&&proof.state.version===req.version&&bindingCurrent(seeded,seeded);
  },
  sendControl:postMountedControl,
  verifyControl:(r,q)=>{const view=gate.getView();return view.kind==="active"&&mountedBossProtocolFields(view.snapshot).bossProtocol===q.bossProtocol&&bindingCurrent(seeded,seeded)&&lastSigned.state.lifecycle==="open"&&lastSigned.state.revision===r.revision
    &&lastSigned.state.generation===r.generation&&lastSigned.state.version===r.version&&lastSigned.role===r.role&&lastSigned.state.incarnation===r.incarnation;},
  publish:(view,diagnostic)=>{
    // On every attempted active paint, require exact latest signed role and
    // same owner. Current shell intentionally does not mount legacy stage.
    if(view.kind==="active"&&(!bindingCurrent(seeded,seeded)||
      !view.snapshot.participants.some(p=>p.participantId===seeded.actorId&&p.kind==="human"&&p.role===role))){
      input.detach();input.publish({kind:"blocked"});return;
    }
    input.publish(view,diagnostic);
  },
 });
 cancelCore=()=>{stopEligibilityPulse();stageRegistration=null;persistentStage.invalidate();activeMutation.invalidate();phaseReader.invalidate();core.invalidate();};
 // Only a future actual mounted Panel owned by THIS Entry may register
 // its canonical/live-socket observation. The current blocked Panel is not
 // that adapter and supplies none. No network/observer created otherwise.
 const attachPlayingObservation=(source:MountedPlayingSource)=>{
   if(!bindingCurrent(seeded,seeded)||playingObserver)return null;
   playingObserver=createMountedPlayingObservation({
     pin:()=>bindingCurrent(seeded,seeded)?owner.observedPin():null,
     signedWaitingRole:()=>bindingCurrent(seeded,seeded)?{role,episode}:null,
     current:source.current,canonical:source.canonical,read:readOwnActiveBinding,
     detachAndCancel:source.cancelRecovery,
   });
   return playingObserver;
 };
 const invalidate=()=>{releaseDocument(documentOwner);if(!disposed){disposed=true;playingObserver?.invalidate();owner.invalidate();cancelCore();}};
 const renderCurrent=()=>{
   if(persistentRevoked||!bindingCurrent(seeded,seeded))return null;
   const phase=persistentStage.state();
   if(phase&&stageRegistration?.current())return {snapshot:phase.snapshot,actorId:seeded.actorId,role:phase.proof.role};
   const view=gate.getView();return view.kind==="active"?{snapshot:view.snapshot,actorId:seeded.actorId,role}:null;
 };
 // Render proof is independent from temporary background read occupancy.
 const authorityAvailable=()=>!core.controlsBlocked()&&!activeMutation.blocked()&&!waitingOriginal&&bindingCurrent(seeded,seeded);
 const available=()=>authorityAvailable()&&!stageBusy&&!readyAwaiting&&!playingAwaiting;
 const sameRegistered=(registered:StageLease<S>)=>bindingCurrent(seeded,seeded)&&stageRegistration===registered&&registered.current();
 const trackStageRead=(registered:StageLease<S>,read:()=>ReturnType<StageLease<S>["refresh"]>)=>{
   stageBusy=true;
   const pending=read().finally(()=>{
     if(stageRead!==pending)return;
     stageRead=null;stageBusy=false;
     const dirty=dirtyStageHint;dirtyStageHint=null;
     // Only a same-owner read hint during occupied read is retained. Never
     // queue a mutation, cross an owner fence or refresh while hidden.
     if(dirty===registered&&sameRegistered(registered)&&available()&&document.visibilityState==="visible")
       deferDirtyStageRead(registered);
   });
   stageRead=pending;return pending;
 };
 const refreshRegistered=(registered:StageLease<S>,hint=false)=>{
   if(!sameRegistered(registered))return Promise.resolve(null);
   if(stageRead){if(hint)dirtyStageHint=registered;return stageRead;}
   if(!available())return Promise.resolve(null);
   return hint?boundedHintRefresh(registered):trackStageRead(registered,()=>registered.refresh());
 };
 let dirtyStageDrainTimer:ReturnType<typeof setTimeout>|null=null;
 const deferDirtyStageRead=(registered:StageLease<S>)=>{
   if(dirtyStageDrainTimer!==null)return;
   // A macrotask gives the fulfilled read's waiting continuations first
   // chance to claim their normal mutation fence. Never queue behind one.
   dirtyStageDrainTimer=setTimeout(()=>{
     dirtyStageDrainTimer=null;
     if(sameRegistered(registered)&&available()&&document.visibilityState==="visible")
       void boundedHintRefresh(registered).catch(()=>{});
   },0);
 };
 const boundedHintRefresh=(registered:StageLease<S>)=>{
   if(!sameRegistered(registered)||!available()||document.visibilityState!=="visible")return Promise.resolve(null);
   const origin=persistentStage.state();if(!origin)return Promise.resolve(null);
   const proofSocket=registered.connectedSocketOwner();
   const controller=new AbortController(),signal=controller.signal;
   const cancelled=new Promise<null>(resolve=>signal.addEventListener("abort",()=>resolve(null),{once:true}));
   const deadline=setTimeout(()=>controller.abort(),12_000);
   const visibilityChanged=()=>{if(document.visibilityState!=="visible")controller.abort();};
   if(typeof document.addEventListener==="function")document.addEventListener("visibilitychange",visibilityChanged);
   const current=()=>!signal.aborted&&document.visibilityState==="visible"&&sameRegistered(registered)
     &&persistentStage.state()===origin&&authorityAvailable()&&!readyAwaiting&&!playingAwaiting;
   const run=async()=>{
     const fresh=await phaseReader.readScoped(signal);
     return fresh&&current()&&registered.accept(fresh,undefined,{proofSocket})?fresh:null;
   };
   return trackStageRead(registered,()=>Promise.race([run(),cancelled])).finally(()=>{
     controller.abort();clearTimeout(deadline);
     if(typeof document.removeEventListener==="function")document.removeEventListener("visibilitychange",visibilityChanged);
   });
 };
 let countdownRecoveryAttempt:{key:string;count:number}|null=null;
 const recoverObsoleteCountdown=async(signal:AbortSignal):Promise<S|null>=>{
   const registered=stageRegistration,origin=persistentStage.state();
   if(!MOUNTED_ACTIVE_STAGE_OWNER_READY||!mountedActiveClientReleased()||!registered||!origin
     ||!sameRegistered(registered)||!registered.matchesCurrentSnapshot()||stageBusy||readyAwaiting||playingAwaiting||waitingOriginal
     ||core.controlsBlocked()||signal.aborted||document.visibilityState!=="visible"||navigator.onLine===false
     ||origin.proof.phase!=="preloading"||!origin.proof.allLoaded||!origin.proof.match||origin.proof.match.epochMs!==null
     ||!origin.snapshot.participants.some(p=>p.participantId===seeded.actorId&&p.kind==="human"&&p.role===origin.proof.role&&(p as {loadState?:unknown}).loadState==="loaded"))return null;
   const scope={actorId:seeded.actorId,matchId:origin.proof.match.matchId,roomRevision:origin.proof.match.roomRevision,startRevision:origin.proof.match.startRevision};
   const key=activeMutation.countdownRecoveryKey(scope);if(!key)return null;
   if(countdownRecoveryAttempt?.key!==key)countdownRecoveryAttempt={key,count:0};
   const attempt=countdownRecoveryAttempt;if(attempt.count>=2)return null;
   const socket=registered.connectedSocketOwner(),detached=!socket;
   const current=()=>!signal.aborted&&document.visibilityState==="visible"&&navigator.onLine!==false&&sameRegistered(registered)
     &&registered.matchesCurrentSnapshot()&&(detached||registered.connectedSocketOwner()===socket)&&!waitingOriginal&&!core.controlsBlocked();
   stageBusy=true;
   try{
     const snapshot=await activeMutation.recoverCountdown(scope,signal,current,verified=>{
       const a=persistentStage.state(),b=verified.proof;
       if(!current()||a!==origin||!sameMountedPhase({...origin.proof,revision:b.revision,phase:b.phase,match:b.match,allLoaded:b.allLoaded},b))return false;
       return registered.accept(verified,undefined,detached?{detached:true}:undefined);
     },verified=>{
       const installed=persistentStage.state();
       return current()&&!!installed&&installed.snapshot===verified.snapshot&&sameMountedPhase(installed.proof,verified.proof)
         &&(detached?registered.verifiedSocket()===null:registered.connectedSocketOwner()===socket);
     },()=>{
       if(!current()||persistentStage.state()!==origin||countdownRecoveryAttempt!==attempt||attempt.count>=2)return false;
       attempt.count++;return true;
     });
     if(snapshot&&current()&&persistentStage.state()?.snapshot===snapshot)input.publish({kind:"active",snapshot});
     return snapshot;
   }finally{if(stageRegistration===registered)stageBusy=false;}
 };
 const acquireCountdown=async(signal:AbortSignal):Promise<S|null>=>{
   // A losing countdown CAS can leave its immutable original held. Resolve
   // only via exact canonical phase/eligibility, never another issue request.
   if(activeMutation.unknown())return recoverObsoleteCountdown(signal);
   const registered=stageRegistration,origin=persistentStage.state(),socket=registered?.connectedSocketOwner();
   if(!registered||!origin||!socket||!available()||signal.aborted||document.visibilityState!=="visible"
     ||origin.proof.phase!=="preloading"||origin.proof.match?.epochMs!==null
     ||!origin.snapshot.participants.some(p=>p.participantId===seeded.actorId&&p.kind==="human"&&p.role===origin.proof.role&&(p as {loadState?:unknown}).loadState==="loaded"))return null;
   const current=()=>!signal.aborted&&document.visibilityState==="visible"&&sameRegistered(registered)
     &&registered.connectedSocketOwner()===socket&&persistentStage.state()===origin&&authorityAvailable()&&!readyAwaiting&&!playingAwaiting;
   let cancel:()=>void=()=>{};
   const cancelled=new Promise<null>(resolve=>{cancel=()=>resolve(null);signal.addEventListener("abort",cancel,{once:true});});
   const run=async()=>{
     const fresh=await phaseReader.readScoped(signal);if(!fresh||!current())return null;
     const a=origin.proof,b=fresh.proof;
     // Exact same frozen owner/content. No cross-session/epoch adoption and
     // no lease renewal here; existing signed server pulse owns eligibility.
     if(b.revision<a.revision||!sameMountedPhase({...a,revision:b.revision,phase:b.phase,match:b.match,allLoaded:b.allLoaded},b)
       ||!a.match||!b.match||a.match.matchId!==b.match.matchId||a.match.roomRevision!==b.match.roomRevision||a.match.startRevision!==b.match.startRevision
       ||(b.phase!=="preloading"&&b.phase!=="countdown"&&b.phase!=="playing"))return null;
     return registered.accept(fresh,undefined,{proofSocket:socket})?fresh:null;
   };
   try{const fresh=await trackStageRead(registered,()=>Promise.race([run(),cancelled]));return fresh?.snapshot??null;}
   finally{signal.removeEventListener("abort",cancel);}
 };

 // One visible cadence per mounted document owner; never use transport state
 // as liveness authority. Active signed proof read is private/public/private.
 type PulseWire={kind:"waiting";request:OriginalAction}|{kind:"active";request:EligibilityHeartbeatWire}|{kind:"waiting-blocked"};
 const pulseScope=()=>{
   // An exact registered snapshot refresh is read-only. It must not starve
   // the signed lease cadence; other busy work or an unresolved write still
   // blocks renewal, and every continuation rechecks the exact pulse key.
   if(!P2_ELIGIBILITY_HEARTBEAT_RELEASED||!authorityAvailable()||readyAwaiting||playingAwaiting
     ||(stageBusy&&stageRead===null)||!bindingCurrent(seeded,seeded))return null;
   const own=renderCurrent(),phase=persistentStage.state();
   if(!own||own.actorId!==seeded.actorId)return null;
   if(own.snapshot.status==="waiting"){
     const version=phase?.proof.phase==="waiting"?phase.proof.version:lastSigned.state.version;
     const generation=phase?.proof.phase==="waiting"?phase.proof.generation:lastSigned.state.generation;
     return {key:JSON.stringify([seeded.roomId,seeded.incarnation,seeded.entryOperationId,seeded.sessionScope,own.role,version,"waiting",generation]),phase:"waiting" as const,role:own.role,version,generation};
   }
   if(!stageRegistration?.current()||!phase||phase.snapshot!==own.snapshot||phase.proof.phase!==own.snapshot.status||!phase.proof.match)return null;
   const p=phase.proof,m=p.match;if(!m)return null;
   return {key:JSON.stringify([seeded.roomId,seeded.incarnation,seeded.entryOperationId,seeded.sessionScope,p.role,p.version,p.phase,p.generation,m.matchId,m.epochMs]),phase:p.phase,role:p.role,version:p.version,generation:p.generation};
 };
 const visibilityChanged=()=>{if(document.visibilityState!=="visible")eligibilityPulse?.invalidateAttempt();};
 const stopPulse=()=>{eligibilityPulse?.stop();document.removeEventListener("visibilitychange",visibilityChanged);};
 eligibilityPulse=createEligibilityHeartbeatPulse<PulseWire>({
   enabled:()=>P2_ELIGIBILITY_HEARTBEAT_RELEASED&&enabled()&&mountedActiveClientReleased()&&MOUNTED_ACTIVE_STAGE_OWNER_READY,
   visible:()=>document.visibilityState==="visible",
   currentKey:()=>pulseScope()?.key??null,
   read:async(key,signal)=>{
     const cur=pulseScope();if(!cur||cur.key!==key||signal.aborted)return null;
     if(cur.phase==="waiting"){
       // Read-only signed state can establish a blocked current owner if an
       // earlier heartbeat committed closure but its response was lost.
       const req={action:"state" as const,roomId:seeded.roomId,incarnation:seeded.incarnation};
       const response=await fetch("/api/multiplayer/waiting-lifecycle",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(req),signal});
       const raw:unknown=await response.json();
       if(signal.aborted||pulseScope()?.key!==key)return null;
       if(!response.ok)return parseSignedWaitingPulseDenial(response.status,raw,seeded.sessionScope)?{kind:"waiting-blocked"}:null;
       const proof=parseSignedWaitingState(raw,req);
       if(!proof||proof.sessionScope!==seeded.sessionScope||proof.state.incarnation!==seeded.incarnation
         ||proof.role!==cur.role||proof.state.version!==cur.version||proof.state.generation!==cur.generation)return null;
       return {kind:"waiting",request:{action:"heartbeat",roomId:seeded.roomId,incarnation:seeded.incarnation,revision:proof.state.revision,generation:proof.state.generation,version:proof.state.version,requestId:null}};
     }
     const fresh=await phaseReader.readScoped(signal);
     if(signal.aborted||pulseScope()?.key!==key||!fresh||fresh.proof.phase!==cur.phase||fresh.proof.generation!==cur.generation)return null;
     const current=persistentStage.state()?.proof,m=current?.match,n=fresh.proof.match;
     if(!m||!n||m.matchId!==n.matchId||m.startRevision!==n.startRevision||m.epochMs!==n.epochMs)return null;
     const wire=buildActiveEligibilityHeartbeat({roomId:seeded.roomId,incarnation:seeded.incarnation,entryOperationId:seeded.entryOperationId,sessionScope:seeded.sessionScope,role:cur.role,version:cur.version},fresh.proof);
     return wire?{kind:"active",request:wire}:null;
   },
   send:async(wire,signal)=>{
     try{
       if(wire.kind==="waiting-blocked")return "blocked"; // already signed read, no second mutation
       const url=wire.kind==="active"?"/api/multiplayer/room":"/api/multiplayer/waiting-lifecycle";
       const response=await fetch(url,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(wire.request),signal});
       if(signal.aborted)return null;
       const raw:unknown=await response.json();
       if(signal.aborted)return null;
       if(wire.kind==="active")return response.ok?parseHeartbeatDisposition(raw):null;
       if(!response.ok)return parseSignedWaitingPulseDenial(response.status,raw,seeded.sessionScope);
       return parseSignedOriginalReceipt(raw,wire.request,seeded.sessionScope)?"eligible":null;
     }catch{return null;}
   },
   onClosed:()=>invalidate(),
   onBlocked:()=>invalidate(), // hide/detach blocked, keep exact admission pin, no fabricated closure
   interval:(callback,ms)=>window.setInterval(callback,ms),clear:handle=>window.clearInterval(handle as number),
 });
 if(P2_ELIGIBILITY_HEARTBEAT_RELEASED)document.addEventListener("visibilitychange",visibilityChanged);
 const liveResultWitness=(parsed:NonNullable<ReturnType<typeof parseResultsReturnResponse>>,scope:ResultsReturnScope):NaturalReturnWitness|undefined=>
   parsed.state.phase==="returned"&&parsed.snapshot.status==="waiting"&&parsed.snapshot.matchStart===null?
   {roomId:scope.roomId,incarnation:seeded.incarnation,matchId:scope.matchId,startRevision:scope.startRevision,epochMs:scope.epochMs,revision:parsed.snapshot.revision,phase:"returned"}:undefined;
 const resultReadOptions=(registered:StageLease<S>,socket:object|null)=>
   socket&&registered.connectedSocketOwner()===socket?{proofSocket:socket}:{detached:true as const};
 const acceptResultProjection=async(parsed:NonNullable<ReturnType<typeof parseResultsReturnResponse>>,scope:ResultsReturnScope,signal:AbortSignal,registered:StageLease<S>,socket:object|null,current:()=>boolean)=>{
   if(!current()||parsed.state.incarnation!==seeded.incarnation)return null;
   const phase=await phaseReader.readScoped(signal);
   if(!current()||!phase||phase.snapshot.revision!==parsed.snapshot.revision||phase.snapshot.status!==parsed.snapshot.status)return null;
   // Projection is exact same signed read witness; retain phaseReader's
   // canonical snapshot object in mounted Panel (no raw result adoption).
   const proof=liveResultWitness(parsed,scope);
   if(!registered.accept(phase,proof,resultReadOptions(registered,socket)))return null;
   return {...parsed,snapshot:phase.snapshot as unknown as typeof parsed.snapshot};
 };
 const rankProof=(scope:RankDisplayScope,phase:ReturnType<typeof persistentStage.state>):RankOwnerProof|null=>{
   if(!terminalRankClientReleased()||!mountedActiveClientReleased()||!MOUNTED_ACTIVE_STAGE_OWNER_READY||!bindingCurrent(seeded,seeded)
     ||!stageRegistration?.current()||!phase||scope.roomId!==seeded.roomId||scope.actorParticipantId!==seeded.actorId
     ||scope.scoringVersion!=="danceup-scoring-v2")return null;
   const own=playingObserver?.currentAuthority(),p=phase.proof,m=p.match;
   if(!own||!m||!bindingCurrent(seeded,seeded)||p.phase!=="playing"||phase.snapshot.status!=="playing"
     ||p.loadedContent?.scoringVersion!==scope.scoringVersion||p.generation!==scope.generation
     ||m.matchId!==scope.matchId||m.startRevision!==scope.generation||m.epochMs!==scope.epochMs
     ||own.roomId!==scope.roomId||own.actorParticipantId!==scope.actorParticipantId
     ||own.incarnation!==p.incarnation||own.incarnation!==seeded.incarnation
     ||own.entryOperationId!==p.entryOperationId||own.entryOperationId!==seeded.entryOperationId
     ||own.sessionScope!==p.sessionScope||own.sessionScope!==seeded.sessionScope
     ||own.role!==p.role||own.episode!==p.version||own.bindingEpoch!==seeded.bindingEpoch)return null;
   return Object.freeze({...scope,incarnation:own.incarnation,entryOperationId:own.entryOperationId,sessionScope:own.sessionScope,
     role:own.role,episode:own.episode,bindingEpoch:own.bindingEpoch});
 };
 const sameRankOwner=(a:RankOwnerProof|null,b:RankOwnerProof)=>
   !!a&&a.roomId===b.roomId&&a.matchId===b.matchId&&a.generation===b.generation&&a.epochMs===b.epochMs
   &&a.actorParticipantId===b.actorParticipantId&&a.scoringVersion===b.scoringVersion&&a.incarnation===b.incarnation
   &&a.entryOperationId===b.entryOperationId&&a.sessionScope===b.sessionScope&&a.role===b.role&&a.episode===b.episode&&a.bindingEpoch===b.bindingEpoch;
 const rankOwner:RankOwnerPort=Object.freeze({
   current:(proof:RankOwnerProof)=>sameRankOwner(rankProof(proof,persistentStage.state()),proof),
   read:async (scope:RankDisplayScope)=>{
     if(!terminalRankClientReleased()||!available())return null;
     const before=rankProof(scope,persistentStage.state());if(!before)return null;
     // Fresh private/public/private signed phase read only. No adoption,
     // stageBusy ownership, socket/clock effects or blocking Results return.
     const fresh=await phaseReader.read();
     const after=rankProof(scope,persistentStage.state()),signed=rankProof(scope,fresh);
     return sameRankOwner(after,before)&&sameRankOwner(signed,before)?before:null;
   },
 });
 // Scoring proof reads do not compete with the same registered read-only
 // stage refresh. They still require the exact verified stage and ACK owner.
 const scoringReadAvailable=()=>authorityAvailable()&&!readyAwaiting&&!playingAwaiting&&(!stageBusy||stageRead!==null);
 const scoringEvidence=()=>{
   const phase=persistentStage.state(),own=renderCurrent();
   return scoringReadAvailable()&&stageRegistration?.verifiedSocket()&&phase&&own?.snapshot===phase.snapshot
     &&own.actorId===seeded.actorId&&own.role===phase.proof.role
     ?{snapshot:phase.snapshot,proof:phase.proof,actorId:seeded.actorId}:null;
 };
 const refreshScoringEvidence=async()=>{
   const registered=stageRegistration,prior=scoringEvidence(),socket=registered?.verifiedSocket();
   if(!registered||!prior||!socket||prior.proof.match===null||prior.proof.phase==="waiting")return null;
   // Coalesce the exact read only, never wait on an unknown committed write.
   const pending=stageRead??refreshRegistered(registered);
   let timer:ReturnType<typeof setTimeout>|undefined;
   try{
     const fresh=await Promise.race([pending,new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),12_000);})]);
     const live=scoringEvidence();
     if(!fresh||!live||stageRegistration!==registered||registered.verifiedSocket()!==socket
       ||live.snapshot!==fresh.snapshot||live.proof!==fresh.proof||fresh.proof.revision<prior.proof.revision
       ||!sameMountedPhase({...prior.proof,revision:fresh.proof.revision,allLoaded:fresh.proof.allLoaded},fresh.proof))return null;
     return live;
   }catch{return null;}finally{if(timer!==undefined)clearTimeout(timer);}
 };
 const enterPlayingControl=async(payload:Record<string,unknown>,recoveryOnly=false)=>{
   const registered=stageRegistration,origin=persistentStage.state(),socket=registered?.verifiedSocket();
   const recovering=activeMutation.canConvergePlaying(payload);
   if(!MOUNTED_ACTIVE_STAGE_OWNER_READY||!mountedActiveClientReleased()||!registered||!origin||!socket||playingAwaiting||readyAwaiting
     ||waitingOriginal||core.controlsBlocked()||!bindingCurrent(seeded,seeded)||(!authorityAvailable()&&!recovering)
     ||(stageBusy&&stageRead===null)||(!recovering&&origin.proof.phase!=="countdown")||(origin.proof.phase!=="countdown"&&origin.proof.phase!=="playing")||!origin.proof.allLoaded||!origin.proof.match
     ||payload.actorParticipantId!==seeded.actorId||(!recovering&&payload.expectedRevision!==origin.proof.revision)
     ||payload.matchId!==origin.proof.match.matchId||payload.roomRevision!==origin.proof.match.roomRevision
     ||payload.startRevision!==origin.proof.generation||recoveryOnly&&!recovering)return null;
   playingAwaiting=true;
   const controller=new AbortController(),signal=controller.signal;
   const cancelled=new Promise<null>(resolve=>signal.addEventListener("abort",()=>resolve(null),{once:true}));
   const timer=setTimeout(()=>controller.abort(),12_000);
   const current=()=>!signal.aborted&&bindingCurrent(seeded,seeded)&&stageRegistration===registered&&registered.verifiedSocket()===socket;
   const exact=(x:Awaited<ReturnType<typeof phaseReader.read>>,phase:"countdown"|"playing")=>!!x&&x.proof.phase===phase&&x.proof.allLoaded
     &&x.snapshot.status===phase&&x.snapshot.revision===x.proof.revision
     &&x.proof.revision>=origin.proof.revision
     &&(phase!=="playing"||typeof payload.expectedRevision==="number"&&x.proof.revision>=payload.expectedRevision+1)
     &&sameMountedPhase({...origin.proof,phase,revision:x.proof.revision},x.proof);
   const adoptPlaying=(fresh:NonNullable<Awaited<ReturnType<typeof phaseReader.read>>>)=>{
     if(!current()||!exact(fresh,"playing"))return null;
     const accepted=()=>current()&&(persistentStage.state()===fresh||registered.accept(fresh));
     if(activeMutation.canConvergePlaying(payload)){
       if(!activeMutation.convergePlaying(payload,fresh,accepted))return null;
     }else if(!authorityAvailable()||!accepted())return null;
     if(!current())return null;
     input.publish({kind:"active",snapshot:fresh.snapshot});return current()?fresh.snapshot:null;
   };
   const run=async()=>{
     // Coalesce only the registered read, or use exact independent signed read.
     const old=stageRead;
     const fresh=await (old??phaseReader.readScoped(signal));
     if(!fresh||!current())return null;
     if(exact(fresh,"playing"))return adoptPlaying(fresh);
     // Retained original is NEVER re-POSTed. A fresh same countdown may
     // dispatch one ordinary transition only while the exact fence remains.
     if(recoveryOnly||recovering||origin.proof.phase!=="countdown"||!authorityAvailable()||!exact(fresh,"countdown")||fresh.proof.revision!==origin.proof.revision)return null;
     const result=await activeMutation.mutate(payload,crypto.randomUUID(),value=>current()&&registered.accept({snapshot:value.snapshot,proof:value.proof}),signal);
     if(result&&current())return result.snapshot;
     if(!current())return null;
     const after=await phaseReader.readScoped(signal);
     return after&&current()?adoptPlaying(after):null;
   };
   try{return await Promise.race([run(),cancelled]);}
   catch{return null;}
   finally{controller.abort();clearTimeout(timer);playingAwaiting=false;
     if(activeMutation.unknown()&&bindingCurrent(seeded,seeded))input.publish({kind:"unknown"});}
 };
 const loadedRecoveryOrigin=(scope:LoadedRecoveryScope,validate:(snapshot:S)=>boolean,positiveOnly=false)=>{
   const registered=stageRegistration,origin=persistentStage.state(),socket=positiveOnly?registered?.connectedSocketOwner():registered?.verifiedSocket();
   const detached=positiveOnly&&!socket;
   if(!MOUNTED_ACTIVE_STAGE_OWNER_READY||!mountedActiveClientReleased()||!registered||!origin||(!socket&&!detached)||!registered.matchesCurrentSnapshot()||stageBusy||readyAwaiting||playingAwaiting||waitingOriginal||core.controlsBlocked()
     ||(positiveOnly&&(document.visibilityState!=="visible"||navigator.onLine===false))||!bindingCurrent(seeded,seeded)||!registered.current()||!activeMutation.canRecoverLoaded(scope)||origin.proof.phase!=="preloading"||!origin.proof.match||origin.proof.match.matchId!==scope.matchId
     ||origin.proof.match.roomRevision!==scope.roomRevision||origin.proof.match.startRevision!==scope.startRevision||scope.actorId!==seeded.actorId
     ||!validate(origin.snapshot))return null;
   return {registered,origin,socket,detached};
 };
 const panelControl:MountedPanelControlPort<S>={
   rankOwner,
   current:()=>available()&&(!stageRegistration||stageRegistration.verifiedSocket())?renderCurrent():null,
   verifiedForRender:()=>authorityAvailable()&&(!stageRegistration||stageRegistration.verifiedSocket())?renderCurrent():null,
   renderCurrent,
   observationOnlyPlaying:()=>bindingCurrent(seeded,seeded)&&Boolean(stageRegistration?.current())&&persistentStage.observationOnlyPlaying(),
   scoringEvidence,refreshScoringEvidence,
   persistentRequested:()=>Boolean(MOUNTED_ACTIVE_STAGE_OWNER_READY&&mountedActiveClientReleased()),
   registerStage:consumer=>{
     if(!MOUNTED_ACTIVE_STAGE_OWNER_READY||!mountedActiveClientReleased()||persistentRevoked||stageRegistration||!available())return null;
     const own=renderCurrent(),initialSigned=lastSigned;
     if(!own||own.snapshot.status!=="waiting"||own.snapshot.matchStart!==null
       ||initialSigned.state.lifecycle!=="open"||initialSigned.state.revision!==own.snapshot.revision
       ||initialSigned.state.incarnation!==seeded.incarnation||initialSigned.sessionScope!==seeded.sessionScope
       ||initialSigned.role!==own.role||initialSigned.role!==role||initialSigned.state.version!==episode)return null;
     const initialProof:ActiveAdmissionProof=Object.freeze({roomId:seeded.roomId,incarnation:seeded.incarnation,
       entryOperationId:seeded.entryOperationId,sessionScope:seeded.sessionScope,role:initialSigned.role,
       revision:initialSigned.state.revision,generation:initialSigned.state.generation,version:initialSigned.state.version,
       phase:"waiting",match:null,loadedContent:null,allLoaded:false,...mountedBossProtocolFields(own.snapshot)});
     let prior:S|null=null;
     const registered=persistentStage.register({...consumer,detach:()=>{persistentRevoked=true;stopEligibilityPulse();consumer.detach();input.detach();input.publish({kind:"blocked"});},adopt:snapshot=>{
       const before=prior;prior=snapshot;consumer.adopt(snapshot);if(before?.status!==snapshot.status)eligibilityPulse?.invalidateAttempt();
       if(!bindingCurrent(seeded,seeded)||consumer.current()!==snapshot)return;
       if(before?.status==="playing"&&snapshot.status!=="playing"){playingObserver?.invalidate();return;}
       if(before?.status==="countdown"&&snapshot.status==="playing"&&playingObserver){
         const observer=playingObserver,prelossToken=consumer.socket()?.owner;
         void observer.observe(before as unknown as PlayingSnapshot,snapshot as unknown as PlayingSnapshot).then(proven=>{
           const authority=observer.currentAuthority();
           const now=persistentStage.state();
           if(proven&&authority&&bindingCurrent(seeded,seeded)&&now&&consumer.current()===now.snapshot&&playingObserver===observer
             &&now.proof.phase==="playing"&&now.proof.role===authority.role&&now.proof.version===authority.episode
             &&prelossToken&&stageRegistration?.verifiedSocket()===prelossToken)consumer.onPlayingVerified?.();
         });
       }
     }},own.snapshot,{actorId:seeded.actorId,proof:initialProof});if(!registered)return null;
     stageRegistration=registered;
     awaitingRebindRegistration=false;
     const observer=attachPlayingObservation({
       current:()=>{const s=consumer.current(),socket=consumer.socket();
         const verified=persistentStage.state();
         return bindingCurrent(seeded,seeded)&&verified?.snapshot===s?{snapshot:s as unknown as PlayingSnapshot,verifiedSocket:socket?.connected===true,socketOwner:socket?.owner??null}:null;
       },
       canonical:s=>bindingCurrent(seeded,seeded)&&ports.validateOwnSnapshot(s as unknown as S,seeded),
       cancelRecovery:()=>consumer.cancelRecovery?.(),
     });
     if(!observer){stageRegistration=null;registered.release();return null;}
     // Refresh coalesced by the stage, but sharing the mutation fence. No
     // concurrent waiting/active write or externally supplied adoption.
     const lease:Omit<StageLease<S>,"accept">&{observeLoss:()=>void;refreshHint:()=>Promise<Awaited<ReturnType<StageLease<S>["refresh"]>>|"deferred">}={current:registered.current,matchesCurrentSnapshot:registered.matchesCurrentSnapshot,connectedSocketOwner:registered.connectedSocketOwner,verifiedSocket:registered.verifiedSocket,observeLoss:()=>observer.observeLoss(),refresh:()=>refreshRegistered(registered),refreshHint:()=>sameRegistered(registered)&&!stageRead&&!available()?Promise.resolve("deferred" as const):refreshRegistered(registered,true),release:()=>{if(stageRegistration===registered){stageRegistration=null;dirtyStageHint=null;observer.invalidate();if(playingObserver===observer)playingObserver=null;registered.release();stopEligibilityPulse();}}};
     return lease;
   },
   canRecoverLoaded:(scope,validate)=>loadedRecoveryOrigin(scope,validate,true)!==null,
   recoverLoaded:async(scope,signal,validate,positiveOnly=false,onLookupStart)=>{
     if(signal.aborted)return null;
     if(!activeMutation.unknown())return activeMutation.blocked()||positiveOnly?null:"unneeded";
     const ready=loadedRecoveryOrigin(scope,validate,positiveOnly);if(!ready)return null;
     const {registered,origin,socket,detached}=ready;
     const current=()=>!signal.aborted&&(!positiveOnly||(document.visibilityState==="visible"&&navigator.onLine!==false))
       &&bindingCurrent(seeded,seeded)&&stageRegistration===registered&&registered.current()&&registered.matchesCurrentSnapshot()
       &&(detached||(positiveOnly?registered.connectedSocketOwner():registered.verifiedSocket())===socket)&&!waitingOriginal&&!core.controlsBlocked();
     if(!current()||!validate(origin.snapshot))return null;
     stageBusy=true;
     try{
       return await activeMutation.recoverLoaded(scope,signal,current,verified=>{
         const live=persistentStage.state();
         if(!current()||!live||live.proof.phase!=="preloading"||live.proof.match?.matchId!==scope.matchId
           ||live.proof.revision>verified.proof.revision||!validate(verified.snapshot))return false;
         return registered.accept(verified,undefined,detached?{detached:true}:undefined);
       },verified=>{
         const installed=persistentStage.state();
         return !signal.aborted&&(!positiveOnly||(document.visibilityState==="visible"&&navigator.onLine!==false))&&bindingCurrent(seeded,seeded)&&stageRegistration===registered
           &&registered.current()&&registered.matchesCurrentSnapshot()&&!waitingOriginal&&!core.controlsBlocked()
           &&!!installed&&installed.snapshot===verified.snapshot&&sameMountedPhase(installed.proof,verified.proof)
           &&(detached?registered.verifiedSocket()===null:positiveOnly?registered.connectedSocketOwner()===socket:(registered.verifiedSocket()===socket||
             (verified.proof.phase==="playing"&&persistentStage.observationOnlyPlaying())));
       },positiveOnly,onLookupStart);
     }finally{if(stageRegistration===registered)stageBusy=false;}
   },
   playingRecoveryPending:()=>activeMutation.retainedPlayingPayload()!==null,
   recoverPlaying:async()=>{
     const payload=activeMutation.retainedPlayingPayload();
     if(!payload||playingAwaiting||!activeMutation.canConvergePlaying(payload)||Date.now()<nextPlayingRecoveryAt)return null;
     nextPlayingRecoveryAt=Date.now()+4_000;
     return enterPlayingControl(payload,true);
   },
   control:async (payload,onLoadedNotSent)=>{
     if(payload.action==="enter-playing")return enterPlayingControl(payload);
     if(["start-preload","preload-loading","loaded","preload-failed","issue-countdown"].includes(String(payload.action))){
       const unsent=payload.action==="loaded"?onLoadedNotSent:undefined;
       if(!MOUNTED_ACTIVE_STAGE_OWNER_READY||!available()||!stageRegistration?.verifiedSocket()){unsent?.();return null;}
       const result=await activeMutation.mutate(payload,crypto.randomUUID(),value=>stageRegistration?.accept({snapshot:value.snapshot,proof:value.proof})??false,undefined,unsent);
       if(!result){if(activeMutation.unknown()&&bindingCurrent(seeded,seeded))input.publish({kind:"unknown"});return null;}
       return result.snapshot;
     }
     // A click on a rendered verified Ready may coincide with a background
     // read. Only that exact read can settle before this single user intent.
     // Unknown writes, another mutation, or changed signed fence never queue.
     let readyProof:ActiveAdmissionProof|null=null,readySocket:object|null=null;
     if(payload.action==="ready"&&stageRegistration){
       const registered=stageRegistration,prior=persistentStage.state();
       if(!authorityAvailable()||readyAwaiting||!prior||prior.proof.phase!=="waiting"
         ||prior.proof.role!=="guest"||payload.expectedRevision!==prior.snapshot.revision
         ||!(readySocket=registered.verifiedSocket()))return null;
       readyProof=prior.proof;
       if(stageBusy){
         const pending=stageRead;if(!pending)return null;
         readyAwaiting=true;
         let timer:ReturnType<typeof setTimeout>|undefined;
         try{
           // Bound only the user intent. A timed-out original background read
           // retains its busy fence until it actually settles; never send later.
           const settled=await Promise.race([pending,new Promise<null>(resolve=>{
             timer=setTimeout(()=>resolve(null),12_000);
           })]);
           if(!settled)return null;
         }catch{return null;}finally{if(timer!==undefined)clearTimeout(timer);readyAwaiting=false;}
       }
       const now=persistentStage.state();
       if(!available()||stageRegistration!==registered||registered.verifiedSocket()!==readySocket
         ||!now||!sameMountedPhase(readyProof,now.proof))return null;
     }
     if(!available())return null;
     if(stageRegistration){
       const registered=stageRegistration;
       stageBusy=true;
       try{
         const before=await phaseReader.read();
         if(!before||before.proof.phase!=="waiting"||!bindingCurrent(seeded,seeded)||stageRegistration!==registered)return null;
         const p=before.proof;
         if(readyProof&&(!sameMountedPhase(readyProof,p)||registered.verifiedSocket()!==readySocket))return null;
         const q=makeMountedControlRequest(payload,{roomId:p.roomId,incarnation:p.incarnation,entryOperationId:p.entryOperationId,sessionScope:p.sessionScope,
           role:p.role,revision:p.revision,generation:p.generation,version:p.version,...(p.bossProtocol?{bossProtocol:p.bossProtocol}:{})},crypto.randomUUID());
         if(!q)return null;
         waitingOriginal=structuredClone(q);
         const receipt=await postMountedControl(waitingOriginal);
         if(!receipt||receipt.disposition!=="active"||!bindingCurrent(seeded,seeded)||stageRegistration!==registered)return null;
         const post=await phaseReader.read(),r=receipt.receipt;
         if(!post||!bindingCurrent(seeded,seeded)||stageRegistration!==registered||post.proof.phase!=="waiting"||post.proof.revision!==r.revision
           ||post.proof.generation!==r.generation||post.proof.version!==r.version||post.proof.incarnation!==r.incarnation||post.proof.role!==r.role||post.proof.bossProtocol!==q.bossProtocol||!registered.accept(post))return null;
         waitingOriginal=null;return post.snapshot;
       }catch{return null;}finally{stageBusy=false;if(waitingOriginal&&bindingCurrent(seeded,seeded))input.publish({kind:"unknown"});}
     }
     return core.control(payload);
   },
   leave:async()=>{
     if(!available())return false;
     const deadline=performance.now()+8_000;
     if(stageRegistration){
       const before=persistentStage.state();if(before?.proof.phase!=="waiting")return false;
       // Explicit leave only: synchronously dispose the actual scene/socket,
       // then recheck private waiting state through the original gate. Never
       // remount/rejoin even if the receipt is unknown.
       const registered=stageRegistration;stageRegistration=null;playingObserver?.invalidate();playingObserver=null;registered.release();persistentRevoked=true;
       if(!await core.refreshForLeave(deadline)||!bindingCurrent(seeded,seeded)||gate.getView().kind!=="active")return false;
     }
     return core.explicit("leave",crypto.randomUUID(),deadline);
   },
   readActivePhase:async()=>{
     if(!mountedActiveClientReleased()||!available())return null;
     // Retain this same owner and no stale rebind. Never publish from this
     // read alone; active transport-stage owner must consume exact proof.
     stageBusy=true;
     try{const verified=await phaseReader.read();
       return verified&&bindingCurrent(seeded,seeded)?verified:null;
     }finally{stageBusy=false;}
   },
   readNaturalResult:async(scope,signal)=>{
     naturalMutationProof=null;
     if(!mountedActiveClientReleased()||!bindingCurrent(seeded,seeded)||scope.roomId!==seeded.roomId||scope.actorParticipantId!==seeded.actorId||signal.aborted)return null;
     const recovering=activeMutation.canRecoverNatural(scope),registered=stageRegistration;
     if(!registered||(!available()&&!(recovering&&!stageBusy&&!readyAwaiting&&!playingAwaiting&&!waitingOriginal&&!core.controlsBlocked())))return null;
     const socket=registered.connectedSocketOwner();
     stageBusy=true;
     const current=()=>!signal.aborted&&document.visibilityState==="visible"&&navigator.onLine!==false&&bindingCurrent(seeded,seeded)&&stageRegistration===registered&&registered.current();
     const readProjection=async()=>{
       const raw=await postSigned({action:"mounted-results-state",roomId:seeded.roomId,incarnation:seeded.incarnation,
         entryOperationId:seeded.entryOperationId,sessionScope:seeded.sessionScope,matchId:scope.matchId,generation:scope.startRevision,epochMs:scope.epochMs},true,signal);
       if(!current()||raw===null)return null;
       // Exact authenticated denial or malformed response fails closed.
       if(!ownObject(raw)||raw.sessionScope!==seeded.sessionScope){if(!recovering)invalidate();return null;}
       const {sessionScope:_,...response}=raw;void _;
       const parsed=parseResultsReturnResponse(response,scope);
       if(!current())return null;
       if(!parsed||parsed.state.incarnation!==seeded.incarnation){if(!recovering)invalidate();return null;}
       return parsed.state.reviewedAudio.sha256===scope.reviewedAudio.sha256&&parsed.state.reviewedAudio.durationMs===scope.reviewedAudio.durationMs?parsed:null;
     };
     try{
       if(recovering){
         const recovered=await activeMutation.recoverNatural(scope,signal,async(q,r)=>{
           const parsed=await readProjection();if(!current()||!parsed)return null;
           // A historical receipt is evidence only of its own action. The
           // fresh signed own projection must confirm that effect; absence
           // instead requires a newer canonical CAS revision (checked below).
           if(r&&((q.operation==="results-report"||q.operation==="results-reconcile")&&parsed.state.phase==="pending"||q.operation==="results-return"&&parsed.state.phase!=="returned"))return null;
           const phase=await phaseReader.readScoped(signal);
           if(!current()||!phase||phase.snapshot.revision!==parsed.snapshot.revision||phase.snapshot.status!==parsed.snapshot.status
            ||phase.proof.roomId!==q.roomId||phase.proof.entryOperationId!==q.entryOperationId||phase.proof.sessionScope!==q.sessionScope)return null;
           const value:NaturalResultReadResponse={...parsed,snapshot:phase.snapshot as unknown as typeof parsed.snapshot,
             ...(q.operation==="results-report"||q.operation==="results-return"||q.operation==="results-reconcile"
               ?{recoveredOriginal:{operation:q.operation,requestId:q.requestId,disposition:r?"receipt" as const:"absent" as const}}:{})};
           return {value,verified:phase};
         },x=>current()&&registered.accept(x.verified,liveResultWitness(x.value,scope),resultReadOptions(registered,socket)));
         if(!current()||!recovered)return null;
         const now=persistentStage.state();if(!now||now.snapshot!==recovered.snapshot as unknown as S)return null;
         input.publish({kind:"active",snapshot:now.snapshot});
         return current()?recovered:null;
       }
       const parsed=await readProjection();
       const verified=parsed&&current()?await acceptResultProjection(parsed,scope,signal,registered,socket,current):null;
       const phase=persistentStage.state();
       const operation=verified?.state.phase==="pending"?"results-report":verified?.state.phase==="reported"?"results-return":null;
       if(verified&&operation&&current()&&phase?.proof.phase==="playing"&&phase.snapshot===verified.snapshot as unknown as S
        &&phase.proof.revision===verified.state.snapshotRevision&&registered.matchesCurrentSnapshot()){
         naturalMutationProof={registered,snapshot:phase.snapshot,proof:phase.proof,scope:{roomId:scope.roomId,actorParticipantId:scope.actorParticipantId,
          matchId:scope.matchId,startRevision:scope.startRevision,epochMs:scope.epochMs},at:performance.now(),operation};
       }
       return verified;
     }finally{stageBusy=false;}
   },
   mutateNaturalResult:async(scope,action,incarnation,expectedRevision,requestId,signal)=>{
     const witness=naturalMutationProof;naturalMutationProof=null;
     if(!MOUNTED_ACTIVE_STAGE_OWNER_READY||!mountedActiveClientReleased()||!available()||signal.aborted||scope.roomId!==seeded.roomId||scope.actorParticipantId!==seeded.actorId
      ||incarnation!==seeded.incarnation)return null;
     const current=persistentStage.state(),match=current?.proof.match;
     if(!current||current.proof.phase!=="playing"||current.snapshot.revision!==expectedRevision||!match
      ||match.matchId!==scope.matchId||match.startRevision!==scope.startRevision||match.epochMs!==scope.epochMs)return null;
     const captured=stageRegistration;
     const initialSocket=captured?.verifiedSocket()??null;
     const naturalCurrent=()=>!!(witness&&action===witness.operation&&captured&&witness.registered===captured&&stageRegistration===captured
       &&!signal.aborted&&document.visibilityState==="visible"&&navigator.onLine!==false&&bindingCurrent(seeded,seeded)
       &&!core.controlsBlocked()&&!waitingOriginal&&!stageBusy&&!readyAwaiting&&!playingAwaiting&&captured.matchesCurrentSnapshot()
       &&performance.now()-witness.at>=0&&performance.now()-witness.at<=12_000
       &&current.snapshot===witness.snapshot&&persistentStage.state()?.snapshot===witness.snapshot&&sameMountedPhase(current.proof,witness.proof)
       &&witness.scope.roomId===scope.roomId&&witness.scope.actorParticipantId===scope.actorParticipantId
       &&witness.scope.matchId===scope.matchId&&witness.scope.startRevision===scope.startRevision&&witness.scope.epochMs===scope.epochMs);
     // The existing locked RPC requires authenticated owner/admission, exact
     // frozen CAS and live P2. REPORT checks server natural END; RETURN
     // requires that actor's accepted report. Socket-independent paths are
     // limited to those two matching signed state transitions, never reconcile,
     // START/LOADED, rank or generic control.
     // Prefer the exact action-specific witness even if an ACK-proven socket
     // is currently healthy. Natural END is an authenticated server mutation;
     // a socket loss in its fresh pre/post read must not prevent the report.
     // Without that witness the generic path remains socket-fenced as before.
     const useWitness=naturalCurrent();
     if(!useWitness&&!initialSocket)return null;
     let accepted:ReturnType<typeof parseResultsReturnResponse>=null;
     const payload={expectedRevision,actorParticipantId:seeded.actorId,matchId:match.matchId,roomRevision:match.roomRevision,startRevision:match.startRevision};
     const commit=(value:{snapshot:S;proof:ActiveAdmissionProof;results?:unknown})=>{
       if(signal.aborted||!bindingCurrent(seeded,seeded)||stageRegistration!==captured)return false;
       const parsed=parseResultsReturnResponse(value.results,scope);
       if(!parsed||parsed.state.incarnation!==incarnation||parsed.snapshot.revision!==value.snapshot.revision||parsed.snapshot.status!==value.snapshot.status
        ||useWitness&&(action==="results-report"?parsed.state.phase!=="reported":parsed.state.phase!=="returned"))return false;
       // Preserve ordinary verified acceptance only if the exact initially
       // verified token survived. Loss/replacement/new connection during a
       // witnessed mutation installs canonical state detached until real sync.
       const detached=useWitness&&(!initialSocket||captured?.verifiedSocket()!==initialSocket);
       if(!captured?.accept({snapshot:value.snapshot,proof:value.proof},liveResultWitness(parsed,scope),
        detached?{detached:true}:undefined))return false;
       accepted={...parsed,snapshot:value.snapshot as unknown as typeof parsed.snapshot};return true;
     };
     const response=useWitness&&witness
       ?action==="results-report"
         ?await activeMutation.mutatePendingReport(payload,requestId,{proof:witness.proof,current:naturalCurrent},commit,signal)
         :await activeMutation.mutateReportedReturn(payload,requestId,{proof:witness.proof,current:naturalCurrent},commit,signal)
       :await activeMutation.mutate({...payload,action},requestId,commit,signal);
     if(!response&&activeMutation.unknown()&&bindingCurrent(seeded,seeded))input.publish({kind:"unknown"});
     return response&&bindingCurrent(seeded,seeded)&&!signal.aborted?accepted:null;
   },
   exitPreload:async payload=>{
     if(!MOUNTED_ACTIVE_STAGE_OWNER_READY||!mountedActiveClientReleased()||!available()||!stageRegistration?.verifiedSocket())return null;
     const registration=stageRegistration,phase=persistentStage.state();
     if(!phase||phase.proof.phase!=="preloading"||!phase.proof.match||payload.expectedRevision!==phase.proof.revision)return null;
     if(payload.action==="cancel-preload"&&phase.proof.role==="host"){
       const result=await activeMutation.mutate(payload,crypto.randomUUID(),value=>stageRegistration===registration
         &&value.proof.phase==="waiting"&&value.proof.match===null&&registration.accept({snapshot:value.snapshot,proof:value.proof}));
       if(!result){if(activeMutation.unknown()&&bindingCurrent(seeded,seeded))input.publish({kind:"unknown"});return null;}
       return "waiting";
     }
     if(payload.action!=="leave-preload"||phase.proof.role!=="guest")return null;
     const left=await activeMutation.leavePreload(payload,crypto.randomUUID(),(request,receipt,pin)=>{
       if(stageRegistration!==registration||!bindingCurrent(pin,pin)||request.incarnation!==seeded.incarnation||request.sessionScope!==seeded.sessionScope
        ||request.entryOperationId!==seeded.entryOperationId||receipt.phase!=="waiting"||receipt.match!==null||receipt.role!=="guest"
        ||receipt.incarnation!==pin.incarnation||receipt.revision!==request.revision+1)return false;
       // Successful direct signed receipt proves THIS guest was removed.
       // Compare-clear exact prior local pin; never fetch a new public room
       // or attempt another signed membership read as the removed actor.
       const witness=ports.clearExactPin(pin);
       if(!witness||!ports.isCurrentClearedBinding(witness))return false;
       stageRegistration=null;playingObserver?.invalidate();playingObserver=null;
       persistentStage.invalidate();persistentRevoked=true;
       // Reentrant detach/role/session switch must not publish old exit.
       if(!ports.isCurrentClearedBinding(witness))return false;
       input.publish({kind:"left"});return true;
     });
     if(left)return "left";
     if(activeMutation.unknown()&&bindingCurrent(seeded,seeded))input.publish({kind:"unknown"});
     return null;
   },
   reconcilePreloadExit:async()=>{
     if(!activeMutation.unknown()||!bindingCurrent(seeded,seeded))return;
     const result=await activeMutation.reconcile();
     if(result&&bindingCurrent(seeded,seeded))input.publish({kind:"unknown"},result);
   },
   refreshStage:async()=>stageRegistration?(await refreshRegistered(stageRegistration))?.snapshot??null:null,
   acquireCountdown,
 };
 stopEligibilityPulse=stopPulse;
 eligibilityPulse.start();
 const reconcileUnknown=()=>activeMutation.unknown()?activeMutation.reconcile():core.reconcileUnknown();
 return {...core,
 refresh:async()=>{if(available()&&!stageRegistration)await core.refresh();},
 explicit:(action,requestId)=>available()&&!stageRegistration?core.explicit(action,requestId):Promise.resolve(false),
 reconcileUnknown:async()=>{
   if(waitingOriginal){
     if(stageBusy||!bindingCurrent(seeded,seeded))return null;
     const exact=waitingOriginal;stageBusy=true;
     try{const result=await postMountedControl({...exact,mode:"reconcile"});
       if(result&&waitingOriginal===exact&&bindingCurrent(seeded,seeded)){input.publish({kind:"unknown"},result);return result;}return null;
     }finally{stageBusy=false;}
   }
   if(activeMutation.unknown()){const result=await reconcileUnknown();if(result){input.publish({kind:"unknown"},result as OriginalDiagnostic);}return result as OriginalDiagnostic|null;}
   return core.reconcileUnknown();
 },panelControl,attachPlayingObservation,invalidate};
}

/** Browser admission pin producer boundary; caller is the future reviewed
 * RoomBrowser exact-original admission owner. Receipt-only /room response
 * is not itself a same-session proof. Do not persist until exact signed state
 * verifies the newly issued prior incarnation and same receipt tuple.
 * No caller here can issue a fresh admission or replay a mutation. */
type AdmissionOriginal={operation:"create"|"join";roomId:string|null;requestId:string;expectedRevision:number;actorId:string;sessionScope:string};
type IssuedAdmission={roomId:string;incarnation:string;revision:number;generation:number;version:number;requestId:string};
const ownObject=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
function parseIssuedAdmission(raw:unknown,original:AdmissionOriginal):IssuedAdmission|null{
 if(!ownObject(raw)||Object.keys(raw).length!==2||raw.ok!==true||!ownObject(raw.receipt))return null;
 const r=raw.receipt;
 if(Object.keys(r).length!==6||typeof r.roomId!=="string"||!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(r.roomId)
  ||!uuid(original.requestId)||r.requestId!==original.requestId||!uuid(r.incarnation)||!Number.isSafeInteger(r.revision)
  ||r.revision!==original.expectedRevision+1||typeof r.generation!=="number"||!Number.isSafeInteger(r.generation)||r.generation<0
  ||typeof r.version!=="number"||!Number.isSafeInteger(r.version)||r.version<0
  ||(original.operation==="create"?(original.roomId!==null||original.expectedRevision!==0):
    (original.operation!=="join"||r.roomId!==original.roomId||original.expectedRevision<1)))return null;
 return r as IssuedAdmission;
}
export function correlateIssuedAdmissionPin(original:AdmissionOriginal,raw:unknown,proof:SignedWaitingState|null):StoredPin|null{
 const receipt=parseIssuedAdmission(raw,original);
 if(!receipt||!proof||!validSessionScope(original.sessionScope)||proof.sessionScope!==original.sessionScope||proof.state.lifecycle!=="open"
  ||proof.state.incarnation!==receipt.incarnation||proof.state.revision!==receipt.revision
  ||proof.state.generation!==receipt.generation||proof.state.version!==receipt.version
  ||!original.actorId.startsWith("player-")||!uuid(original.actorId.slice(7))
  ||proof.role!==(original.operation==="create"?"host":"guest"))return null;
 return {roomId:receipt.roomId,actorId:original.actorId,entryOperationId:receipt.requestId,
  incarnation:receipt.incarnation,sessionScope:proof.sessionScope};
}
export async function persistIssuedMountedPin(original:AdmissionOriginal,raw:unknown,stillCurrent:()=>boolean):Promise<boolean>{
 if(!enabled()||!stillCurrent())return false;
 const receipt=parseIssuedAdmission(raw,original);
 if(!receipt)return false;
 const proof=await signedState(receipt.roomId,receipt.incarnation);
 const pin=correlateIssuedAdmissionPin(original,raw,proof);
 if(!pin||!stillCurrent())return false;
 // Actual sessionStorage access is only in this enabled branch; no overwrite
 // of a different entry/identity/incarnation from a late receipt.
 try{
   const key=storageKey(pin.roomId,pin.actorId),existing=sessionStorage.getItem(key);
   if(!stillCurrent())return false;
   if(existing!==null)return sameStored(parseStoredPin(existing,pin.roomId,pin.actorId),pin);
   sessionStorage.setItem(key,JSON.stringify(pin));
   return sameStored(parseStoredPin(sessionStorage.getItem(key),pin.roomId,pin.actorId),pin);
 }catch{return false;}
}
