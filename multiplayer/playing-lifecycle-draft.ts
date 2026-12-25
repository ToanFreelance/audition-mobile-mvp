/** LOCAL dormant Playing document lifecycle. Actual DM43 authority port is
 * unavailable: never infer episode/session/role from public room or Presence. */
import {activeBindingDraftEnabled,acceptPreLossPin,newKnownPlayingScope,observePlayingLoss,sameActiveScope,type ActiveBindingScope,type ActiveBindingPin,type ActiveBindingReadResult} from "./active-binding-draft";
import {PlayingRecoveryDraft,type PlayingCurrentScope,type RecoveryAttemptResult} from "./playing-recovery-draft";
import {waitingRoomSyncRetryDelay} from "./waiting-room-auto-sync";
import type {PlayingReplacementOwner} from "./supabase-realtime-transport";
import {readMountedPlayingAuthorityDraft} from "./mounted-waiting-dispatcher";

export type PlayingEpisodeAuthority = Readonly<{roomId:string;actorParticipantId:string;role:"host"|"guest";incarnation:string;sessionScope:string;entryOperationId:string;bindingEpoch:number;episode:number}>;
export type PlayingObservation={scope:ActiveBindingScope;roomRevision:number;role:"host"|"guest";authority:PlayingEpisodeAuthority;verifiedSocket:boolean;visibleOnline:boolean;active:boolean};
type Ports={
 current:()=>PlayingObservation|null;
 read:(scope:ActiveBindingScope,signal:AbortSignal)=>Promise<ActiveBindingReadResult>;
 connect:(owner:PlayingReplacementOwner)=>Promise<void>;
 admit:(owner:PlayingReplacementOwner)=>boolean;
 commit:(owner:PlayingReplacementOwner,eligible:()=>boolean)=>boolean;
 cancel:(owner:PlayingReplacementOwner)=>void;
};
const scopeKey=(s:ActiveBindingScope)=>JSON.stringify([s.roomId,s.actorParticipantId,s.matchId,s.startRevision,s.epochMs]);
const sameAuthority=(a:PlayingEpisodeAuthority,b:PlayingEpisodeAuthority)=>a.roomId===b.roomId&&a.actorParticipantId===b.actorParticipantId
 &&a.role===b.role&&a.incarnation===b.incarnation&&a.sessionScope===b.sessionScope&&a.entryOperationId===b.entryOperationId&&a.bindingEpoch===b.bindingEpoch&&a.episode===b.episode;
const validAuthority=(o:PlayingObservation)=>o.authority.roomId===o.scope.roomId&&o.authority.actorParticipantId===o.scope.actorParticipantId
 &&o.authority.role===o.role&&o.scope.role===o.authority.role&&o.scope.sessionScope===o.authority.sessionScope
 &&o.scope.entryOperationId===o.authority.entryOperationId&&o.scope.episode===o.authority.episode
 &&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(o.authority.incarnation)
 &&/^[0-9a-f]{64}$/.test(o.authority.sessionScope)&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(o.authority.entryOperationId)&&Number.isSafeInteger(o.authority.bindingEpoch)&&o.authority.bindingEpoch>=0
 &&Number.isSafeInteger(o.authority.episode)&&o.authority.episode>=0;

/** Placeholder is deliberately fail-closed. Future sole DM43 mounted adapter
 * supplies coherent signed session/prior-pin/role/episode; no second writer. */
export function readPlayingEpisodeAuthorityDraft():PlayingEpisodeAuthority|null{return readMountedPlayingAuthorityDraft();}

export class PlayingLifecycleDraft {
 private pin:ActiveBindingPin|null=null;
 private authority:PlayingEpisodeAuthority|null=null;
 private scopeGeneration=0;
 private pinRead:AbortController|null=null;
 private resumePromise:Promise<RecoveryAttemptResult|undefined>|null=null;
 private retryTimer:ReturnType<typeof setTimeout>|null=null;
 private retryAttempt=0;
 private retryNotBefore:number|null=null;
 private canceledGeneration:number|null=null;
 // Dormant conservative ceiling; reuse the existing capped Waiting backoff.
 private readonly maximumAutomaticRetries=3;
 private readonly retired=new Set<string>();
 private readonly recovery:PlayingRecoveryDraft;
 private readonly ports:Ports;
 constructor(ports:Ports){this.ports=ports;this.recovery=new PlayingRecoveryDraft({...ports,current:()=>this.recoveryScope()});}
 observeNormalPlayingEntry():void{if(activeBindingDraftEnabled())this.observeEntryCore();}
 observeLoss(kind:"transport"|"environment"):void{if(activeBindingDraftEnabled())this.lossCore(kind);}
 observeInvalidation():void{if(activeBindingDraftEnabled())this.invalidateCore();}
 resume():void{if(activeBindingDraftEnabled())void this.resumeCore();}
 private current():PlayingObservation|null{
   const o=this.ports.current();
   return this.pin&&this.authority&&o?.active&&validAuthority(o)&&sameActiveScope(this.pin.scope,o.scope)&&sameAuthority(this.authority,o.authority)?o:null;
 }
 private recoveryScope():PlayingCurrentScope|null{
   const o=this.current();
   return o?{scope:o.scope,scopeGeneration:this.scopeGeneration,roomRevision:o.roomRevision,eligible:o.visibleOnline}:null;
 }
 private observeEntryCore():void{
   const o=this.ports.current();
   if(!o?.active||!o.visibleOnline||!o.verifiedSocket||!validAuthority(o)||this.retired.has(scopeKey(o.scope)))return;
   if(this.pin&&sameActiveScope(this.pin.scope,o.scope))return; // never remint same match
   this.invalidateCore();
   const state=newKnownPlayingScope(o.scope,o.roomRevision);
   this.pin=state;this.authority=o.authority;
   const generation=this.scopeGeneration,control=new AbortController();this.pinRead=control;
   void this.ports.read(o.scope,control.signal).then(result=>{
     const now=this.current();
     if(this.pin!==state||this.pinRead!==control||control.signal.aborted||generation!==this.scopeGeneration
       ||!now?.visibleOnline||!now.verifiedSocket||result.kind!=="valid"||result.binding.incarnation!==o.authority.incarnation)return;
     this.pin=acceptPreLossPin(state,state.generation,{ok:true,binding:result.binding},now.scope,now.roomRevision,true);
   }).catch(()=>{/* Unknown pin fails closed, no retry or mutation. */}).finally(()=>{if(this.pinRead===control)this.pinRead=null;});
 }
 private clearRetry():void{
   if(this.retryTimer!==null){clearTimeout(this.retryTimer);this.retryTimer=null;}
 }
 private lossCore(kind:"transport"|"environment"):void{
   if(!this.pin)return;
   // The online event may have observed the old socket still connected.
   // Its later authoritative retirement is an independent eligible trigger,
   // even when environmental loss already latched this exact pin.
   if(kind==="transport"&&this.pin.lossObserved){void this.resumeCore();return;}
   this.scopeGeneration++;
   this.pinRead?.abort();this.pinRead=null;
   this.clearRetry();
   this.recovery.cancel();this.resumePromise=null;
   this.pin=observePlayingLoss(this.pin);
   if(kind==="transport")void this.resumeCore();
 }
 private invalidateCore():void{
   if(this.pin)this.retired.add(scopeKey(this.pin.scope));
   this.scopeGeneration++;
   this.pinRead?.abort();this.pinRead=null;
   this.clearRetry();this.retryAttempt=0;this.retryNotBefore=null;this.canceledGeneration=null;
   this.recovery.cancel();this.resumePromise=null;this.pin=null;this.authority=null;
 }
 private resumeCore():Promise<RecoveryAttemptResult|undefined>{
   if(this.resumePromise)return this.resumePromise;
   const now=this.current();
   if(!this.pin?.pin||!this.pin.lossObserved||!now?.visibleOnline||now.verifiedSocket
     ||this.retryTimer!==null||this.canceledGeneration===this.scopeGeneration
     ||this.retryAttempt>this.maximumAutomaticRetries)return Promise.resolve(undefined);
   const pin=this.pin,generation=this.scopeGeneration;
   const stillCurrent=()=>this.pin===pin&&this.scopeGeneration===generation&&Boolean(this.current());
   // A typed failure consumes its budget even if visibility goes away before
   // settlement. Preserve the deadline while ineligible; foreground cannot
   // start early or reset the budget.
   if(this.retryNotBefore!==null){
     const remaining=this.retryNotBefore-Date.now();
     if(remaining>0){
       const timer=setTimeout(()=>{
         if(this.retryTimer!==timer)return;
         this.retryTimer=null;
         if(stillCurrent())void this.resumeCore();
       },remaining);
       this.retryTimer=timer;
       return Promise.resolve(undefined);
     }
     this.retryNotBefore=null;
   }
   const promise= this.recovery.run(pin,generation).then(result=>{
     if(!stillCurrent())return result;
     if(result.kind==="admitted"&&this.current()?.verifiedSocket){
       this.pin={...pin,lossObserved:false};this.retryAttempt=0;this.retryNotBefore=null;this.canceledGeneration=null;this.clearRetry();
     }else if(result.kind==="terminal"){
       this.invalidateCore();
     }else if(result.kind==="canceled"){
       this.canceledGeneration=generation;
     }else if(result.kind==="retryable"){
       const latest=this.current();
       if(this.retryAttempt<this.maximumAutomaticRetries){
         const delay=waitingRoomSyncRetryDelay(this.retryAttempt++);
         this.retryNotBefore=Date.now()+delay;
         if(latest?.visibleOnline&&!latest.verifiedSocket){
           const timer=setTimeout(()=>{
             if(this.retryTimer!==timer)return;
             this.retryTimer=null;
             if(stillCurrent())void this.resumeCore();
           },delay);
           this.retryTimer=timer;
         }
       }else{
         this.retryAttempt=this.maximumAutomaticRetries+1;this.retryNotBefore=null;
       }
     }
     return result;
   }).catch(()=>{
     // Unexpected coordinator contract failure is terminal, not a retry.
     if(stillCurrent())this.invalidateCore();
     return undefined;
   }).finally(()=>{if(this.resumePromise===promise)this.resumePromise=null;});
   this.resumePromise=promise;
   return promise;
 }
}
