// Same mounted Entry owner only. Does NOT create a transport or recover; it
// supplies a signed active authority to existing I29 preloss owner after an
// actual canonical normal countdown->playing transition on verified live socket.
import {sameActiveScope,type ActiveBindingScope,type ActiveBindingReadResult} from "./active-binding-draft";
import type {OwnPin} from "./mounted-waiting-gate";
type Role="host"|"guest";
type Binding={matchId:string;startRevision:number;startAtServerMs:number|null;manifest:{participants:readonly {participantId:string;kind:string;role:string}[]}};
export type PlayingSnapshot={roomId:string;status:string;revision:number;matchStart?:Binding|null;participants:readonly {participantId:string;kind:string;role:string}[]};
type Authority=Readonly<{roomId:string;actorParticipantId:string;role:Role;incarnation:string;sessionScope:string;entryOperationId:string;bindingEpoch:number;episode:number}>;
type Ports={pin:()=>OwnPin|null;signedWaitingRole:()=>{role:Role;episode:number}|null;
 current:()=>{snapshot:PlayingSnapshot;verifiedSocket:boolean;socketOwner:object|null}|null;canonical:(snapshot:PlayingSnapshot)=>boolean;
 read:(scope:ActiveBindingScope,signal:AbortSignal)=>Promise<ActiveBindingReadResult>;detachAndCancel:()=>void};
const exactMatch=(a:PlayingSnapshot,b:PlayingSnapshot)=>a.roomId===b.roomId&&!!a.matchStart&&!!b.matchStart&&a.matchStart.matchId===b.matchStart.matchId&&a.matchStart.startRevision===b.matchStart.startRevision&&a.matchStart.startAtServerMs===b.matchStart.startAtServerMs;
const samePin=(a:OwnPin|null,b:OwnPin)=>!!a&&a.roomId===b.roomId&&a.actorId===b.actorId&&a.incarnation===b.incarnation&&a.sessionScope===b.sessionScope&&a.entryOperationId===b.entryOperationId&&a.bindingEpoch===b.bindingEpoch;
const matchKey=(s:ActiveBindingScope)=>JSON.stringify([s.roomId,s.actorParticipantId,s.matchId,s.startRevision,s.epochMs]);
function scopeFor(snapshot:PlayingSnapshot,pin:OwnPin,role:Role,episode:number):ActiveBindingScope|null{
 const b=snapshot.matchStart;
 if(snapshot.status!=="playing"||snapshot.roomId!==pin.roomId||!b||!b.matchId||!Number.isSafeInteger(b.startRevision)||b.startRevision<1
  ||typeof b.startAtServerMs!=="number"||!Number.isSafeInteger(b.startAtServerMs)||b.startAtServerMs<=0
  ||!snapshot.participants.some(p=>p.participantId===pin.actorId&&p.kind==="human"&&p.role===role)
  ||!b.manifest.participants.some(p=>p.participantId===pin.actorId&&p.kind==="human"&&p.role===role))return null;
 return {roomId:pin.roomId,actorParticipantId:pin.actorId,sessionScope:pin.sessionScope,entryOperationId:pin.entryOperationId,role,episode,
  matchId:b.matchId,startRevision:b.startRevision,epochMs:b.startAtServerMs};
}
export function createMountedPlayingObservation(ports:Ports){
 let epoch=0,read:AbortController|null=null,authority:{scope:ActiveBindingScope;pin:OwnPin;value:Authority}|null=null;
 let started:ActiveBindingScope|null=null;const retired=new Set<string>();const losses=new Set<string>();
 function invalidate(){
   if(started)retired.add(matchKey(started));
   epoch++;read?.abort();read=null;authority=null;started=null;ports.detachAndCancel();
 }
 function currentProof(pin:OwnPin,scope:ActiveBindingScope,requireSocket:boolean){
   const role=ports.signedWaitingRole(),now=ports.current();
   const actual=role&&now&&ports.canonical(now.snapshot)?scopeFor(now.snapshot,pin,role.role,role.episode):null;
   return samePin(ports.pin(),pin)&&!!actual&&sameActiveScope(scope,actual)&&(!requireSocket||!!now?.verifiedSocket)?now:null;
 }
 async function observe(before:PlayingSnapshot,after:PlayingSnapshot){
   if(authority||read||started||before.status!=="countdown"||!exactMatch(before,after)||!ports.canonical(before)||!ports.canonical(after))return false;
   const pin=ports.pin(),role=ports.signedWaitingRole();if(!pin||!role)return false;
   const scope=scopeFor(after,pin,role.role,role.episode);
   const initial=scope?currentProof(pin,scope,true):null;
   if(!scope||retired.has(matchKey(scope))||losses.has(matchKey(scope))||!initial?.socketOwner)return false;
   const initialSocket=initial.socketOwner;
   started=scope;const stamp=++epoch,controller=new AbortController();read=controller;
   let accepted=false;
   try{
     const result=await ports.read(scope,controller.signal);
     const now=currentProof(pin,scope,true);
     if(stamp!==epoch||read!==controller||controller.signal.aborted||!now||now.socketOwner!==initialSocket||result.kind!=="valid"
       ||!sameActiveScope(result.binding,scope)||result.binding.incarnation!==pin.incarnation
       ||result.binding.roomRevision<Math.max(after.revision,now.snapshot.revision))return false;
     authority={scope,pin,value:Object.freeze({roomId:scope.roomId,actorParticipantId:scope.actorParticipantId,role:scope.role,incarnation:pin.incarnation,
       sessionScope:scope.sessionScope,entryOperationId:scope.entryOperationId,bindingEpoch:pin.bindingEpoch,episode:scope.episode})};
     accepted=true;return true;
   }catch{return false;}
   finally{
     if(read===controller){read=null;if(!accepted){retired.add(matchKey(scope));started=null;}}
   }
 }
 function observeLoss(){
   // Never mint from a post-loss read. Existing proven preloss authority
   // remains scoped to actual same current match/role/episode for I29.
   if(!authority){
     const pin=ports.pin(),role=ports.signedWaitingRole(),now=ports.current();
     // Only an exact frozen countdown/playing tuple can latch pre-proof
     // loss; harmless WAITING/ PRELOADING outage must not poison a later match.
     const scope=pin&&role&&now&&ports.canonical(now.snapshot)&&(now.snapshot.status==="countdown"||now.snapshot.status==="playing")
       ?scopeFor({...now.snapshot,status:"playing"},pin,role.role,role.episode):null;
     if(scope)losses.add(matchKey(scope));
     if(read)invalidate();
   }
 }
 function currentAuthority():Authority|null{
   if(authority&&!currentProof(authority.pin,authority.scope,false)){invalidate();return null;}
   return authority?.value??null;
 }
 return {observe,observeLoss,currentAuthority,invalidate};
}
