/** LOCAL DORMANT coordinator draft. Not wired to WaitingRoomPanel or Gameplay. */
import {activeBindingDraftEnabled,checkPlayingRecoveryRead,sameActiveScope,type ActiveBindingScope,type ActiveBindingPin,type ActiveBindingReadResult} from "./active-binding-draft";
import {PlayingReplacementNetworkError,type PlayingReplacementOwner} from "./supabase-realtime-transport";

export type PlayingCurrentScope={scope:ActiveBindingScope;scopeGeneration:number;roomRevision:number;eligible:boolean};
type RecoveryDeps={
  current:()=>PlayingCurrentScope|null;
  read:(scope:ActiveBindingScope,signal:AbortSignal)=>Promise<ActiveBindingReadResult>;
  connect:(owner:PlayingReplacementOwner)=>Promise<void>;
  admit:(owner:PlayingReplacementOwner)=>boolean;
  commit:(owner:PlayingReplacementOwner,eligible:()=>boolean)=>boolean;
  cancel:(owner:PlayingReplacementOwner)=>void;
};
export type RecoveryAttemptResult=ActiveBindingReadResult|{kind:"admitted"}|{kind:"canceled"};
type Attempt={owner:PlayingReplacementOwner;scopeKey:string;abort:AbortController;promise:Promise<RecoveryAttemptResult>};
// Stable per-document match+actor identity. Deliberately omit incarnation from
// the key: a newly supplied incarnation must not resurrect a denied actor in
// the same frozen match. Transient generation changes never clear this latch.
const terminalScopeKey=(scope:ActiveBindingScope)=>JSON.stringify([scope.roomId,scope.actorParticipantId,scope.matchId,scope.startRevision,scope.epochMs]);

/** One current owner; callers must supply actual same-document current scope,
 * eligibility and preloss pin, not recreate them from public GET after loss. */
export class PlayingRecoveryDraft {
 private attempt:Attempt|null=null;
 private attemptGeneration=0;
 private readonly terminalScopes=new Set<string>();
 private readonly deps:RecoveryDeps;
 constructor(deps:RecoveryDeps){this.deps=deps;}
 run(pin:ActiveBindingPin,scopeGeneration:number):Promise<RecoveryAttemptResult>{
   if(!activeBindingDraftEnabled())return Promise.resolve({kind:"terminal",reason:"disabled"});
   return this.runCore(pin,scopeGeneration);
 }
 /** Caller invalidates on scope/loss/leave/logout/end/visibility as appropriate,
  * before any new attempt. Cancel exact owner only; stale finally cannot touch new. */
 cancel():void{
   const attempt=this.attempt;
   if(!attempt)return;
   this.attempt=null;
   attempt.abort.abort();
   this.deps.cancel(attempt.owner);
 }
 private runCore(pin:ActiveBindingPin,scopeGeneration:number):Promise<RecoveryAttemptResult>{
   const initial=this.deps.current();
   if(!initial?.eligible||initial.scopeGeneration!==scopeGeneration||!sameActiveScope(pin.scope,initial.scope))return Promise.resolve({kind:"canceled"});
   const scopeKey=terminalScopeKey(pin.scope);
   if(this.terminalScopes.has(scopeKey))return Promise.resolve({kind:"terminal",reason:"scope-denied"});
   if(this.attempt){
     if(this.attempt.owner.scopeGeneration===scopeGeneration&&this.attempt.scopeKey===scopeKey)return this.attempt.promise;
     this.cancel();
   }
   if(!pin.lossObserved||!pin.pin){this.terminalScopes.add(scopeKey);return Promise.resolve({kind:"terminal",reason:"scope-denied"});}
   const owner=Object.freeze({scopeGeneration,attemptGeneration:++this.attemptGeneration});
   const abort=new AbortController();
   const current=()=>{
     const value=this.deps.current();
     return this.attempt?.owner===owner&&!abort.signal.aborted&&value?.eligible&&value.scopeGeneration===scopeGeneration
       &&sameActiveScope(pin.scope,value.scope)?value:null;
   };
   // Set owner before asynchronous work starts; coalesced calls share promise.
   const promise=Promise.resolve().then(async():Promise<RecoveryAttemptResult>=>{
     try{
       let now=current();if(!now)return {kind:"canceled"};
       const pre=await this.deps.read(pin.scope,abort.signal);
       now=current();if(!now)return {kind:"canceled"};
       if(pre.kind!=="valid")return this.classify(owner,pre);
       const before=checkPlayingRecoveryRead(pin,now.scope,now.roomRevision,{ok:true,binding:pre.binding});
       if(!before)return this.classify(owner,{kind:"terminal",reason:"scope-denied"});
       try { await this.deps.connect(owner); }
       catch(error){
         if(!current())return {kind:"canceled"};
         if(error instanceof PlayingReplacementNetworkError)return {kind:"retryable",reason:"network"};
         return this.classify(owner,{kind:"terminal",reason:"untrusted-response"});
       }
       now=current();if(!now)return {kind:"canceled"};
       const post=await this.deps.read(pin.scope,abort.signal);
       now=current();if(!now)return {kind:"canceled"};
       if(post.kind!=="valid")return this.classify(owner,post);
       if(!checkPlayingRecoveryRead(pin,now.scope,now.roomRevision,{ok:true,binding:post.binding},before.roomRevision))
         return this.classify(owner,{kind:"terminal",reason:"scope-denied"});
       const admitted=this.deps.admit(owner);
       if(!current())return {kind:"canceled"};
       if(!admitted)return this.classify(owner,{kind:"terminal",reason:"untrusted-response"});
       const committed=this.deps.commit(owner,()=>Boolean(current()));
       if(!current())return {kind:"canceled"};
       if(!committed)return this.classify(owner,{kind:"terminal",reason:"untrusted-response"});
       // A synchronous admission listener can invalidate/cancel/reenter.
       // Only a still-current owner may report admission.
       this.attempt=null;
       return {kind:"admitted"};
     }catch{
       return current()?this.classify(owner,{kind:"terminal",reason:"untrusted-response"}):{kind:"canceled"};
     }finally{
       if(this.attempt?.owner===owner){
         this.attempt=null;
         abort.abort();
         this.deps.cancel(owner);
       }
     }
   });
   this.attempt={owner,scopeKey,abort,promise};
   return promise;
 }
 private classify(owner:PlayingReplacementOwner,result:Exclude<ActiveBindingReadResult,{kind:"valid"}>):RecoveryAttemptResult{
   if(result.kind==="terminal"&&this.attempt?.owner===owner)this.terminalScopes.add(this.attempt.scopeKey);
   return result;
 }
}
