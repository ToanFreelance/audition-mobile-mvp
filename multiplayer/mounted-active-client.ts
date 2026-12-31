// Dormant same-document phase port; no transport, clock, asset loading or
// mutation invented by this module. Signed server read is authority, public
// snapshot only supplies presentation after an exact second signed read.
import {MOUNTED_ACTIVE_CONTROL_RELEASED,type ActiveAdmissionProof} from "./mounted-active-wire";
import type {OwnPin} from "./mounted-waiting-gate";
import type {NaturalResultReadScope} from "./results-return-contract";
export const mountedActiveClientReleased=()=>Boolean(MOUNTED_ACTIVE_CONTROL_RELEASED);
type Phase=ActiveAdmissionProof["phase"];
type Match=NonNullable<ActiveAdmissionProof["match"]>;
type Content=NonNullable<ActiveAdmissionProof["loadedContent"]>;
type Member={participantId:string;kind:string;role:string;loadState?:string};
type ActiveSnapshot={modeId?:unknown;roomId:string;revision:number;status:string;participants:readonly Member[];matchStart?:unknown};
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,ks:string[])=>Object.keys(v).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const int=(v:unknown,min:number,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const i32=(v:unknown,min:number)=>int(v,min,2147483647);
const labels=["audioVersion","audioHash","chartVersion","chartHash","gameplayConfigVersion","gameplayConfigHash","characterRuntimeVersion","animationReleaseHash"];
const contentKeys=["manifestVersion","animationReleaseVersion",...labels];
function parseMatch(v:unknown,phase:Phase,gen:number):Match|null{
 if(!obj(v)||!exact(v,["matchId","roomRevision","startRevision","epochMs"])||!uuid(v.matchId)
 ||!i32(v.roomRevision,1)||!i32(v.startRevision,1)||v.startRevision!==gen
 ||(phase==="preloading"?v.epochMs!==null:!int(v.epochMs,1)))return null;
 return v as Match;
}
function parseContent(v:unknown):Content|null{
 if(!obj(v)||!(exact(v,contentKeys)||(exact(v,[...contentKeys,"scoringVersion"])&&v.scoringVersion==="danceup-scoring-v2"))||v.manifestVersion!==1||!int(v.animationReleaseVersion,1)||!labels.every(k=>typeof v[k]==="string"&&(v[k] as string).length>0))return null;
 return v as Content;
}
export function makeMountedPhaseRead(pin:OwnPin){return {action:"mounted-phase",roomId:pin.roomId,incarnation:pin.incarnation,entryOperationId:pin.entryOperationId,sessionScope:pin.sessionScope};}
export function parseMountedPhaseResponse(v:unknown,pin:OwnPin):ActiveAdmissionProof|null{
 if(!obj(v)||!exact(v,["ok","proof","sessionScope"])||v.ok!==true||v.sessionScope!==pin.sessionScope||!obj(v.proof))return null;
 const p=v.proof;
 if(!exact(p,["roomId","incarnation","entryOperationId","role","revision","generation","version","phase","match","loadedContent","allLoaded"])
 ||p.roomId!==pin.roomId||p.incarnation!==pin.incarnation||p.entryOperationId!==pin.entryOperationId
 ||(p.role!=="host"&&p.role!=="guest")||!i32(p.revision,1)||!i32(p.generation,0)||!i32(p.version,0)||typeof p.allLoaded!=="boolean")return null;
 if(p.phase==="waiting"){if(p.match!==null||p.loadedContent!==null||p.allLoaded!==false)return null;}
 else{
  if(p.phase!=="preloading"&&p.phase!=="countdown"&&p.phase!=="playing")return null;
  if(p.phase!=="preloading"&&p.allLoaded!==true)return null;
  if(!parseMatch(p.match,p.phase,p.generation as number)||!parseContent(p.loadedContent))return null;
 }
 return {...p,sessionScope:pin.sessionScope} as ActiveAdmissionProof;
}
// Only a verified canonical snapshot can select the distinct Boss mutation wire.
// Ordinary Solo keeps the exact historical shape (no undefined marker key).
export function mountedBossProtocolFields(snapshot:{modeId?:unknown}):{bossProtocol?:"boss-room-v1"}{
 return snapshot.modeId==="boss-easy-battle"?{bossProtocol:"boss-room-v1"}:{};
}
const sameRecord=(a:unknown,b:unknown)=>a===null||b===null?a===b:obj(a)&&obj(b)&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k]);
export function sameMountedPhase(a:ActiveAdmissionProof,b:ActiveAdmissionProof){
 return a.bossProtocol===b.bossProtocol&&a.roomId===b.roomId&&a.incarnation===b.incarnation&&a.entryOperationId===b.entryOperationId&&a.sessionScope===b.sessionScope
 &&a.role===b.role&&a.revision===b.revision&&a.generation===b.generation&&a.version===b.version&&a.phase===b.phase&&a.allLoaded===b.allLoaded
 &&sameRecord(a.match,b.match)&&sameRecord(a.loadedContent,b.loadedContent);
}
function contentFromSnapshot(binding:Record<string,unknown>):Content|null{
 const m=binding.manifest;if(!obj(m)||!obj(m.content)||!obj(m.gameplay))return null;
 return parseContent({manifestVersion:m.manifestVersion,animationReleaseVersion:m.content.animationReleaseVersion,
 audioVersion:m.content.audioVersion,audioHash:m.content.audioHash,chartVersion:m.content.chartVersion,chartHash:m.content.chartHash,
 gameplayConfigVersion:m.gameplay.configVersion,gameplayConfigHash:m.gameplay.configHash,characterRuntimeVersion:m.content.characterRuntimeVersion,animationReleaseHash:m.content.animationReleaseHash,...("scoringVersion" in m.gameplay?{scoringVersion:m.gameplay.scoringVersion}:{})});
}
export function mountedPhaseMatchesSnapshot(p:ActiveAdmissionProof,s:ActiveSnapshot,pin:OwnPin){
 if(mountedBossProtocolFields(s).bossProtocol!==p.bossProtocol||s.roomId!==p.roomId||s.revision!==p.revision||s.status!==p.phase||!s.participants.some(m=>m.participantId===pin.actorId&&m.kind==="human"&&m.role===p.role))return false;
 if(p.phase==="waiting")return s.matchStart===null&&p.match===null;
 const b=s.matchStart;if(!obj(b)||!p.match||b.matchId!==p.match.matchId||b.roomRevision!==p.match.roomRevision||b.startRevision!==p.match.startRevision
 ||(b.startAtServerMs??null)!==p.match.epochMs||b.phase!==(p.phase==="preloading"?"preloading":"countdown")||!sameRecord(contentFromSnapshot(b),p.loadedContent))return false;
 const m=b.manifest;if(!obj(m)||!Array.isArray(m.participants)||!m.participants.some(x=>obj(x)&&x.participantId===pin.actorId&&x.kind==="human"&&x.role===p.role))return false;
 // Server allLoaded is authoritative, and must agree with exact snapshot.
 return s.participants.length>0&&p.allLoaded===s.participants.every(y=>y.loadState==="loaded");
}
type Ports<S extends ActiveSnapshot>={
 pin:()=>OwnPin|null;current:(p:OwnPin)=>boolean;readPrivate:(p:OwnPin,signal?:AbortSignal)=>Promise<unknown>;readPublic:(p:OwnPin,signal?:AbortSignal)=>Promise<S>;
 // Optional transport optimization only: private A then the same public
 // read in one response. Private B is still an independent fresh request.
 readPair?:(p:OwnPin,signal?:AbortSignal)=>Promise<unknown>;
 canonical:(s:S,p:OwnPin)=>boolean;denied?:()=>void;
};
type Verified<S>={snapshot:S;proof:ActiveAdmissionProof};
export function createMountedPhaseReader<S extends ActiveSnapshot>(ports:Ports<S>){
 let epoch=0,pending:Promise<Verified<S>|null>|null=null;
 const invalidate=()=>{epoch++;pending=null;};
 async function readCore(signal?:AbortSignal):Promise<Verified<S>|null>{
  const pin=ports.pin();if(!pin||!ports.current(pin)||signal?.aborted)return null;
  const serial=epoch;
  const current=()=>serial===epoch&&!signal?.aborted&&ports.current(pin);
  try{
   let rawA:unknown,pairedSnapshot:unknown;
   if(ports.readPair){
    const pair=await ports.readPair(pin,signal);
    if(!current())return null;
    if(pair===null)return null; // transient failure; no fallback or write
    if(!obj(pair)||!exact(pair,["ok","proof","sessionScope","snapshot"])){
     ports.denied?.();return null;
    }
    rawA={ok:pair.ok,proof:pair.proof,sessionScope:pair.sessionScope};
    pairedSnapshot=pair.snapshot;
   }else rawA=await ports.readPrivate(pin,signal);
   if(!current())return null;
   const a=parseMountedPhaseResponse(rawA,pin);
   if(!a){if(rawA!==null)ports.denied?.();return null;}
   if(ports.readPair&&!obj(pairedSnapshot))return null;
   const snapshot=ports.readPair?pairedSnapshot as unknown as S:await ports.readPublic(pin,signal);
   if(!current()||!ports.canonical(snapshot,pin)||!mountedPhaseMatchesSnapshot({...a,...mountedBossProtocolFields(snapshot)},snapshot,pin))return null;
   const rawB=await ports.readPrivate(pin,signal);
   if(!current())return null;
   const b=parseMountedPhaseResponse(rawB,pin);
   if(!b){if(rawB!==null)ports.denied?.();return null;}
   if(!sameMountedPhase(a,b))return null;
   return {snapshot,proof:{...b,...mountedBossProtocolFields(snapshot)}};
  }catch{return null;}
 }
 function read():Promise<Verified<S>|null>{
  if(pending)return pending;
  const promise=readCore().finally(()=>{if(pending===promise)pending=null;});
  pending=promise;return promise;
 }
 // A heartbeat read is cancellable and must not share an unrelated unbounded
 // ordinary stage/mutation read. Existing normal read coalescing stays intact.
 const readScoped=(signal:AbortSignal)=>readCore(signal);
 return {read,readScoped,invalidate};
}

import {parseActiveControlOriginal,authorizeActiveMutation} from "./mounted-active-wire";
export type MountedActiveRequest=NonNullable<ReturnType<typeof parseActiveControlOriginal>>;
/** Adapt only the already existing Panel operation. No LOADED construction:
 * checked content must be the actual ACK handed by the reviewed preloader.
 * START envelope uses exact current generation, not a locally guessed epoch.
 */
export function makeMountedActiveRequest(payload:Record<string,unknown>,p:ActiveAdmissionProof,pin:OwnPin,requestId:string,validateManifest:(manifest:unknown)=>boolean):MountedActiveRequest|null{
 if(payload.expectedRevision!==p.revision||p.roomId!==pin.roomId||p.incarnation!==pin.incarnation||p.entryOperationId!==pin.entryOperationId||p.sessionScope!==pin.sessionScope)return null;
 if(payload.actorParticipantId!==undefined&&payload.actorParticipantId!==pin.actorId)return null;
 const operation=payload.action;let intent:Record<string,unknown>={};
 if(operation==="start-preload")intent={startRevision:p.generation+1,manifest:payload.manifest};
 else{
  if(!p.match||payload.matchId!==p.match.matchId||payload.roomRevision!==p.match.roomRevision||payload.startRevision!==p.match.startRevision)return null;
  if(operation==="loaded"){
   const a=payload.ack;if(!obj(a)||!exact(a,["protocolVersion","roomId","matchId","roomRevision","startRevision","participantId","content"])
   ||a.protocolVersion!==1||a.roomId!==pin.roomId||a.matchId!==p.match.matchId||a.roomRevision!==p.match.roomRevision||a.startRevision!==p.match.startRevision||a.participantId!==pin.actorId)return null;
   intent={content:a.content};
  }
 }
 const w=parseActiveControlOriginal({action:"mounted-control",mode:"mutate",roomId:p.roomId,incarnation:p.incarnation,entryOperationId:p.entryOperationId,sessionScope:p.sessionScope,
 revision:p.revision,generation:p.generation,version:p.version,role:p.role,requestId,operation,match:p.match,intent,...(p.bossProtocol?{bossProtocol:p.bossProtocol}:{})},validateManifest);
 return w&&authorizeActiveMutation(w,p)?w:null;
}
export type MountedActiveReceipt={operation:MountedActiveRequest["operation"];requestId:string;revision:number;generation:number;version:number;role:"host"|"guest";incarnation:string;phase:Phase;match:Match|null};
export function parseMountedActiveReceipt(v:unknown,q:MountedActiveRequest):{disposition:"active"|"historical";receipt:MountedActiveReceipt;results?:unknown}|null{
 if(!obj(v)||v.ok!==true||v.sessionScope!==q.sessionScope||(v.disposition!=="active"&&v.disposition!=="historical")||!obj(v.receipt))return null;
 const base=["ok","disposition","receipt","sessionScope",...(q.bossProtocol?["bossProtocol"]:[])];
 if(v.bossProtocol!==q.bossProtocol)return null;
 const isResult=q.operation.startsWith("results-");
 if(!exact(v,base)&&!(isResult&&q.mode==="mutate"&&exact(v,[...base,"results"])))return null;
 const r=v.receipt;
 if(!exact(r,["operation","requestId","revision","generation","version","role","incarnation","phase","match"])||r.operation!==q.operation||r.requestId!==q.requestId||r.incarnation!==q.incarnation||r.role!==q.role
 ||!i32(r.revision,1)||(r.revision!==q.revision&&r.revision!==q.revision+1)||!i32(r.generation,0)||r.generation!==(q.operation==="start-preload"?q.generation+1:q.generation)||!i32(r.version,0)||r.version!==q.version)return null;
 if(r.phase!=="waiting"&&r.phase!=="preloading"&&r.phase!=="countdown"&&r.phase!=="playing")return null;
 if(r.phase==="waiting"){if(r.match!==null)return null;}
 else if(!parseMatch(r.match,r.phase,r.generation as number))return null;
 if(q.operation==="start-preload"){
  if(r.phase!=="preloading"||r.revision!==q.revision+1||(r.match as Match).roomRevision!==q.revision)return null;
 }else{
  const m=q.match;
  if(!m)return null;
  if(r.phase==="waiting"){
   if(!["cancel-preload","leave-preload","results-return","results-reconcile"].includes(q.operation)||r.revision!==q.revision+1)return null;
  }else{
    const n=r.match as Match;
    if(n.matchId!==m.matchId||n.roomRevision!==m.roomRevision||n.startRevision!==m.startRevision)return null;
    if(q.operation==="issue-countdown"){if(r.phase!=="countdown"||n.epochMs===null||r.revision!==q.revision+1)return null;}
    else if(n.epochMs!==m.epochMs)return null;
    if((q.operation==="enter-playing"||q.operation.startsWith("results-"))&&r.phase!=="playing")return null;
    if(["preload-loading","loaded","preload-failed"].includes(q.operation)&&r.phase!=="preloading")return null;
    if(["cancel-preload","leave-preload"].includes(q.operation))return null;
  }
 }
 return {disposition:v.disposition,receipt:r as MountedActiveReceipt,...("results" in v?{results:v.results}:{})};
}
// Exact signed missing-original lookup, never inferred from HTTP failures.
function missingNaturalOriginal(v:unknown,q:MountedActiveRequest){
 if(q.mode!=="reconcile"||!q.operation.startsWith("results-")||!obj(v)||!exact(v,["ok","code","sessionScope","original"])
  ||v.ok!==false||v.code!=="receipt-unknown"||v.sessionScope!==q.sessionScope||!obj(v.original))return false;
 const o=v.original;
 return exact(o,["roomId","incarnation","entryOperationId","revision","generation","version","role","requestId","operation","match",...(q.bossProtocol?["bossProtocol"]:[])])
  &&o.bossProtocol===q.bossProtocol&&o.roomId===q.roomId&&o.incarnation===q.incarnation&&o.entryOperationId===q.entryOperationId
  &&o.revision===q.revision&&o.generation===q.generation&&o.version===q.version&&o.role===q.role
  &&o.requestId===q.requestId&&o.operation===q.operation&&sameRecord(o.match,q.match);
}
// Recovery requires a same-revision live P2 read witness from the scoped route,
 // not merely the membership/phase proof or a generic HTTP 409.
export function parseLoadedRecovery(raw:unknown,q:MountedActiveRequest){
 if(q.mode!=="reconcile"||q.operation!=="loaded"||!obj(raw)||!exact(raw,["outcome","eligibilityRevision"])||!i32(raw.eligibilityRevision,1))return null;
 const value=raw.outcome;
 const receipt=parseMountedActiveReceipt(value,q);
 if(receipt)return {receipt:receipt.receipt,revision:raw.eligibilityRevision};
 if(!obj(value)||!exact(value,["ok","code","sessionScope","original"])||value.ok!==false||value.code!=="receipt-unknown"||value.sessionScope!==q.sessionScope||!obj(value.original))return null;
 const o=value.original;
 if(!exact(o,["roomId","incarnation","entryOperationId","revision","generation","version","role","requestId","operation","match","intent",...(q.bossProtocol?["bossProtocol"]:[])])||o.bossProtocol!==q.bossProtocol||!obj(o.intent)||!obj(q.intent)||!exact(o.intent,["content"])||!exact(q.intent,["content"])||!sameRecord(o.intent.content,q.intent.content)||!sameRecord(o.match,q.match))return null;
 if(!["roomId","incarnation","entryOperationId","revision","generation","version","role","requestId","operation"].every(k=>o[k]===(q as unknown as Record<string,unknown>)[k]))return null;
 return {receipt:null,revision:raw.eligibilityRevision};
}
export type LoadedRecoveryScope={matchId:string;roomRevision:number;startRevision:number;actorId:string};
export function parseCountdownRecovery(raw:unknown,q:MountedActiveRequest){
 if(q.mode!=="reconcile"||q.operation!=="issue-countdown"||!q.match||q.match.epochMs!==null
  ||!obj(q.intent)||!exact(q.intent,[])||!obj(raw)||!exact(raw,["outcome","eligibilityRevision"])||!i32(raw.eligibilityRevision,1))return null;
 const value=raw.outcome,r=parseMountedActiveReceipt(value,q);
 if(r)return {receipt:r.receipt,revision:raw.eligibilityRevision};
 if(!obj(value)||!exact(value,["ok","code","sessionScope","original"])||value.ok!==false||value.code!=="receipt-unknown"||value.sessionScope!==q.sessionScope||!obj(value.original))return null;
 const o=value.original;
 if(!exact(o,["roomId","incarnation","entryOperationId","revision","generation","version","role","requestId","operation","match","intent",...(q.bossProtocol?["bossProtocol"]:[])])
   ||o.bossProtocol!==q.bossProtocol||!obj(o.intent)||!exact(o.intent,[])||!sameRecord(o.match,q.match)
   ||!["roomId","incarnation","entryOperationId","revision","generation","version","role","requestId","operation"].every(k=>o[k]===(q as unknown as Record<string,unknown>)[k]))return null;
 return {receipt:null,revision:raw.eligibilityRevision};
}
export function countdownRecoveryPhase<S extends ActiveSnapshot>(q:MountedActiveRequest,pin:OwnPin,v:Verified<S>,r:MountedActiveReceipt|null,eligibleRevision:number){
 const p=v.proof,m=q.match;
 if(q.bossProtocol!==p.bossProtocol||q.operation!=="issue-countdown"||!m||m.epochMs!==null||!obj(q.intent)||!exact(q.intent,[])
   ||!p.match||(p.phase!=="countdown"&&p.phase!=="playing")||p.allLoaded!==true
   ||!int(p.match.epochMs,1)||p.revision!==eligibleRevision||p.revision<q.revision+(p.phase==="playing"?2:1)
   ||p.roomId!==q.roomId||p.incarnation!==q.incarnation||p.entryOperationId!==q.entryOperationId
   ||p.sessionScope!==q.sessionScope||p.role!==q.role||p.generation!==q.generation||p.version!==q.version
   ||p.match.matchId!==m.matchId||p.match.roomRevision!==m.roomRevision||p.match.startRevision!==m.startRevision
   ||!mountedPhaseMatchesSnapshot(p,v.snapshot,pin))return false;
 if(r&&(r.phase!=="countdown"||r.revision!==q.revision+1||!sameRecord(r.match,p.match)
   ||p.revision<r.revision+(p.phase==="playing"?1:0)))return false;
 const own=v.snapshot.participants.filter(x=>x.participantId===pin.actorId&&x.kind==="human"&&x.role===q.role);
 return own.length===1&&own[0].loadState==="loaded";
}
function loadedRecoveryPhase<S extends ActiveSnapshot>(q:MountedActiveRequest,pin:OwnPin,v:Verified<S>,r:MountedActiveReceipt|null,eligibleRevision:number){
 const p=v.proof;
 if(q.bossProtocol!==p.bossProtocol||!p.match||p.revision!==eligibleRevision||
   !(r?p.revision>=r.revision:p.revision>q.revision)||!mountedPhaseMatchesSnapshot(p,v.snapshot,pin))return null;
 if(p.phase==="countdown"||p.phase==="playing"){
   // Only the verified positive original may cross the phase boundary.
   // No new mutation authorization, retry or synthetic epoch is created.
   const m=q.match,c=q.intent.content,f=p.loadedContent;
   if(!r||!m||m.epochMs!==null||!int(p.match.epochMs,1)||!p.allLoaded
     ||p.revision<r.revision+(p.phase==="playing"?2:1)
     ||p.roomId!==q.roomId||p.incarnation!==q.incarnation||p.entryOperationId!==q.entryOperationId
     ||p.sessionScope!==q.sessionScope||p.role!==q.role||p.generation!==q.generation||p.version!==q.version
     ||p.match.matchId!==m.matchId||p.match.roomRevision!==m.roomRevision||p.match.startRevision!==m.startRevision
     ||!obj(c)||!f||![...contentKeys,"scoringVersion"].every(k=>c[k]===(f as unknown as Record<string,unknown>)[k]))return null;
   const own=v.snapshot.participants.filter(x=>x.participantId===pin.actorId&&x.kind==="human"&&x.role===q.role);
   return own.length===1&&own[0].loadState==="loaded"?"loaded" as const:null;
 }
 if(p.phase!=="preloading"||p.match.epochMs!==null)return null;
 // The exact preloader's content is checked by the existing mutation authorization
 // predicate at the verified current revision; no new request is sent here.
 if(!authorizeActiveMutation({...q,mode:"mutate",revision:p.revision},p))return null;
 const own=v.snapshot.participants.filter(m=>m.participantId===pin.actorId&&m.kind==="human"&&m.role===q.role);
 if(own.length!==1)return null;
 return r?own[0].loadState==="loaded"?"loaded":null:
   own[0].loadState==="idle"||own[0].loadState==="loading"?"retry":null;
}
function naturalRecoveryPhase(q:MountedActiveRequest,p:ActiveAdmissionProof,r:MountedActiveReceipt|null){
 return p.bossProtocol===q.bossProtocol&&p.roomId===q.roomId&&p.incarnation===q.incarnation&&p.entryOperationId===q.entryOperationId
  &&p.sessionScope===q.sessionScope&&p.role===q.role&&p.generation===q.generation&&p.version===q.version
  &&(r?p.revision>=r.revision:p.revision>q.revision)
  &&(p.phase==="playing"&&sameRecord(p.match,q.match)||p.phase==="waiting"&&p.match===null);
}
export function receiptMatchesPhase(r:MountedActiveReceipt,p:ActiveAdmissionProof){
 return r.incarnation===p.incarnation&&r.role===p.role&&r.revision===p.revision&&r.generation===p.generation&&r.version===p.version&&r.phase===p.phase&&sameRecord(r.match,p.match);
}

type ActiveMutationPorts<S extends ActiveSnapshot>={
 pin:()=>OwnPin|null;current:(pin:OwnPin)=>boolean;readVerified:(signal?:AbortSignal)=>Promise<Verified<S>|null>;
 send:(q:MountedActiveRequest,signal?:AbortSignal)=>Promise<unknown>;
 // Only real active-stage owner can enable this. It is false in current
 // mounted WAITING-only Entry, so START cannot strand a frozen match.
 ready:()=>boolean;
 // Read-only positive original LOADED reconciliation, never missing-original retry.
 readyForPositiveLoadedRecovery?:()=>boolean;
 readyForCountdownRecovery?:()=>boolean;
 validateManifest:(manifest:unknown,snapshot:S)=>boolean;
 validateNatural?:(request:MountedActiveRequest,receipt:MountedActiveReceipt,results:unknown)=>boolean;
};
export function createMountedActiveMutation<S extends ActiveSnapshot>(ports:ActiveMutationPorts<S>){
 let generation=0,busy=false,original:MountedActiveRequest|null=null,owner:OwnPin|null=null;
 const invalidate=()=>{generation++;busy=false;original=null;owner=null};
 const current=(n:number,pin:OwnPin)=>n===generation&&ports.current(pin);
 type Commit=(result:{snapshot:S;proof:ActiveAdmissionProof;receipt:MountedActiveReceipt;results?:unknown})=>boolean;
 type NaturalWitness={proof:ActiveAdmissionProof;current:()=>boolean};
 type DetachedNatural=NaturalWitness&{operation:"results-report"|"results-return"};
 async function mutateCore(payload:Record<string,unknown>,requestId:string,commit:Commit|undefined,signal:AbortSignal|undefined,onNotSent:(()=>void)|undefined,detachedNatural?:DetachedNatural){
  // Only the distinct own natural REPORT/RETURN entry points may use
  // their exact authenticated Results witness. Generic controls remain
  // socket-fenced, and SQL still requires current P2 and natural END.
  const ready=detachedNatural?()=>payload.action===detachedNatural.operation&&detachedNatural.current():ports.ready;
  if(signal?.aborted||!ready()||busy||original||payload.action==="leave-preload")return null;
  const pin=ports.pin();if(!pin||!ports.current(pin))return null;
  const n=++generation;busy=true;let retainedForSend=false;
  try{
   const before=await ports.readVerified(signal);
   if(signal?.aborted||!current(n,pin)||!ready()||!before
      ||detachedNatural&&!sameMountedPhase(before.proof,detachedNatural.proof))return null;
   const request=makeMountedActiveRequest(payload,before.proof,pin,requestId,m=>ports.validateManifest(m,before.snapshot));
   if(!request)return null;
   // Save immutable original before any potentially committing request.
   const retained=structuredClone(request);original=retained;owner=pin;retainedForSend=true;
   const raw=await ports.send(retained,signal);
   if(signal?.aborted||!current(n,pin)||original!==retained||!ready())return null;
   const receipt=parseMountedActiveReceipt(raw,retained);
   if(!receipt||receipt.disposition!=="active")return null;
   if(retained.operation.startsWith("results-")&&!ports.validateNatural?.(retained,receipt.receipt,receipt.results))return null;
   const after=await ports.readVerified(signal);
   if(signal?.aborted||!current(n,pin)||original!==retained||!ready()||!after||retained.bossProtocol!==after.proof.bossProtocol||!receiptMatchesPhase(receipt.receipt,after.proof))return null;
   const result={snapshot:after.snapshot,proof:after.proof,receipt:receipt.receipt,results:receipt.results};
   if(commit&&!commit(result))return null;
   if(!current(n,pin)||original!==retained)return null;
   original=null;owner=null;
   return result;
  }catch{return null;}finally{
   if(n===generation){busy=false;if(!retainedForSend&&payload.action==="loaded"&&current(n,pin)){try{onNotSent?.()}catch{}}}
  }
 }
 const mutate=(payload:Record<string,unknown>,requestId:string,commit?:Commit,signal?:AbortSignal,onNotSent?:()=>void)=>
  mutateCore(payload,requestId,commit,signal,onNotSent);
 const mutatePendingReport=(payload:Omit<Record<string,unknown>,"action">,requestId:string,pending:NaturalWitness,commit:Commit,signal:AbortSignal)=>
  mutateCore({...payload,action:"results-report"},requestId,commit,signal,undefined,{...pending,operation:"results-report"});
 const mutateReportedReturn=(payload:Omit<Record<string,unknown>,"action">,requestId:string,reported:NaturalWitness,commit:Commit,signal:AbortSignal)=>
  mutateCore({...payload,action:"results-return"},requestId,commit,signal,undefined,{...reported,operation:"results-return"});
 /** Exact confirmed guest exit is the only active operation that must not
  * demand a subsequent active-member read: its successful write removes
  * the caller from that authority. Receipt-only terminal compare-clear. */
 async function leavePreload(payload:Record<string,unknown>,requestId:string,confirm:(request:MountedActiveRequest,receipt:MountedActiveReceipt,pin:OwnPin)=>boolean){
  if(!ports.ready()||busy||original||payload.action!=="leave-preload")return false;
  const pin=ports.pin();if(!pin||!ports.current(pin))return false;
  const n=++generation;busy=true;
  try{
   const before=await ports.readVerified();
   if(!current(n,pin)||!ports.ready()||!before)return false;
   const request=makeMountedActiveRequest(payload,before.proof,pin,requestId,m=>ports.validateManifest(m,before.snapshot));
   if(!request||request.operation!=="leave-preload"||request.role!=="guest")return false;
   const retained=structuredClone(request);original=retained;owner=pin;
   const raw=await ports.send(retained);
   if(!current(n,pin)||original!==retained)return false;
   const result=parseMountedActiveReceipt(raw,retained);
   if(!result||result.disposition!=="active"||!confirm(retained,result.receipt,pin))return false;
   // confirm is synchronous and owns the exact post-clear generation witness.
   // Do not require an active pin now (successful exit deliberately cleared
   // it), or erase unrelated newer work after a reentrant callback.
   if(n!==generation||original!==retained)return false;
   original=null;owner=null;return true;
  }catch{return false;}finally{if(n===generation)busy=false;}
 }
 // A shared, monotone enter-playing operation has no per-actor effect. Its
 // exact desired canonical state can converge without claiming an own receipt.
 function retainedPlayingPayload(){
  const q=original,pin=owner;
  if(!q||q.operation!=="enter-playing"||!pin||!ports.current(pin)||!q.match||q.match.epochMs===null)return null;
  return {action:"enter-playing",expectedRevision:q.revision,actorParticipantId:pin.actorId,matchId:q.match.matchId,roomRevision:q.match.roomRevision,startRevision:q.generation};
 }
 function playingOriginal(payload:Record<string,unknown>){
  const q=original,pin=owner;
  if(busy||!q||q.operation!=="enter-playing"||!pin||!ports.current(pin)||!q.match
   ||payload.action!=="enter-playing"||payload.actorParticipantId!==pin.actorId||payload.expectedRevision!==q.revision
   ||payload.matchId!==q.match.matchId||payload.roomRevision!==q.match.roomRevision||payload.startRevision!==q.generation
   ||q.match.startRevision!==q.generation||q.match.epochMs===null)return null;
  return {q,pin};
 }
 function convergePlaying(payload:Record<string,unknown>,verified:Verified<S>,accept:()=>boolean):boolean{
  const retained=playingOriginal(payload);if(!retained||!ports.ready())return false;
  const {q,pin}=retained,p=verified.proof;
  if(p.bossProtocol!==q.bossProtocol||p.roomId!==q.roomId||p.incarnation!==q.incarnation||p.entryOperationId!==q.entryOperationId||p.sessionScope!==q.sessionScope
   ||p.role!==q.role||p.version!==q.version||p.generation!==q.generation||p.phase!=="playing"||!p.allLoaded
   ||p.revision<q.revision+1||!sameRecord(q.match,p.match)||verified.snapshot.status!=="playing"||verified.snapshot.roomId!==q.roomId
   ||verified.snapshot.revision!==p.revision)return false;
  const n=generation;
  if(!accept()||!current(n,pin)||original!==q||owner!==pin||!ports.ready())return false;
  original=null;owner=null;return true;
 }
 // Same natural journey may resolve only an exact active retained original.
 // A diagnostic lookup is read-only; historical/unknown stays blocked.
 function naturalOriginal(scope:NaturalResultReadScope){
  const q=original,pin=owner,c=scope.recovery;
  if(busy||!q||!pin||!c||!ports.current(pin)||!q.match||q.roomId!==scope.roomId||pin.actorId!==scope.actorParticipantId
   ||q.incarnation!==c.incarnation||pin.incarnation!==c.incarnation||q.match.matchId!==scope.matchId
   ||q.generation!==scope.startRevision||q.match.startRevision!==scope.startRevision||q.match.epochMs!==scope.epochMs)return null;
  const expected=q.operation==="results-report"?c.reportId:q.operation==="results-return"?c.returnId:q.operation==="results-reconcile"?c.reconcileId:null;
  return expected===q.requestId?{q,pin}:null;
 }
 async function recoverNatural<T>(scope:NaturalResultReadScope,signal:AbortSignal,
   inspect:(q:MountedActiveRequest,r:MountedActiveReceipt|null)=>Promise<{value:T;verified:Verified<S>}|null>,
   accept:(x:{value:T;verified:Verified<S>})=>boolean):Promise<T|null>{
  const retained=naturalOriginal(scope);if(!retained||signal.aborted)return null;
  const {q,pin}=retained,n=++generation;busy=true;
  const valid=()=>!signal.aborted&&current(n,pin)&&original===q&&owner===pin;
  try{
   const lookup={...q,mode:"reconcile" as const};const raw=await ports.send(lookup,signal);
   if(!valid())return null;
   const result=parseMountedActiveReceipt(raw,lookup);
   if(!result&&!missingNaturalOriginal(raw,lookup))return null;
   const receipt=result?.receipt??null;
   const inspected=await inspect(q,receipt);
   if(!valid()||!inspected||!naturalRecoveryPhase(q,inspected.verified.proof,receipt))return null;
   if(!accept(inspected)||!valid())return null;
   original=null;owner=null;return inspected.value;
  }catch{return null;}finally{if(n===generation)busy=false;}
 }
 function loadedOriginal(scope:LoadedRecoveryScope){
  const q=original,pin=owner,m=q?.match;
  return !busy&&q?.operation==="loaded"&&pin&&ports.current(pin)&&m&&m.epochMs===null&&pin.actorId===scope.actorId&&m.matchId===scope.matchId&&m.roomRevision===scope.roomRevision&&m.startRevision===scope.startRevision?{q,pin}:null;
 }
 async function recoverLoaded(scope:LoadedRecoveryScope,signal:AbortSignal,stillOwner:()=>boolean,accept:(v:Verified<S>)=>boolean,installed:(v:Verified<S>)=>boolean,positiveOnly=false,onLookupStart?:()=>boolean){
  const retained=loadedOriginal(scope);
  const recoveryReady=()=>ports.ready()||(positiveOnly&&ports.readyForPositiveLoadedRecovery?.()===true);
  if(!retained||signal.aborted||!recoveryReady()||!stillOwner())return null;
  const {q,pin}=retained,n=++generation;busy=true;
  const valid=()=>!signal.aborted&&current(n,pin)&&original===q&&owner===pin&&recoveryReady()&&stillOwner();
  try{
   const lookup={...q,mode:"reconcile" as const};
   // Only acknowledge an automatic one-shot at the actual retained lookup.
   if(!valid()||onLookupStart&&!onLookupStart())return null;
   const raw=await ports.send(lookup,signal);
   if(!valid())return null;
   const result=parseLoadedRecovery(raw,lookup);if(!result||positiveOnly&&!result.receipt)return null;
   const verified=await ports.readVerified(signal);
   if(!valid()||!verified)return null;
   const outcome=loadedRecoveryPhase(q,pin,verified,result.receipt,result.revision);
   if(!outcome||!valid()||!accept(verified))return null;
   // A preloading->playing observation deliberately suspends verifiedSocket.
   // Compare-clear the same retained original only after exact installation.
   if(signal.aborted||!current(n,pin)||original!==q||owner!==pin||!installed(verified))return null;
   original=null;owner=null;return outcome;
  }catch{return null;}finally{if(n===generation)busy=false;}
 }
 function retainedCountdown(scope:LoadedRecoveryScope){
  const q=original,pin=owner,m=q?.match;
  return !busy&&q?.operation==="issue-countdown"&&pin&&ports.current(pin)&&m&&m.epochMs===null
   &&pin.actorId===scope.actorId&&m.matchId===scope.matchId&&m.roomRevision===scope.roomRevision
   &&m.startRevision===scope.startRevision&&obj(q.intent)&&exact(q.intent,[])?{q,pin}:null;
 }
 async function recoverCountdown(scope:LoadedRecoveryScope,signal:AbortSignal,stillOwner:()=>boolean,
   accept:(v:Verified<S>)=>boolean,installed:(v:Verified<S>)=>boolean,onLookupStart:()=>boolean):Promise<S|null>{
  const retained=retainedCountdown(scope),ready=()=>ports.readyForCountdownRecovery?.()===true;
  if(!retained||signal.aborted||!ready()||!stillOwner())return null;
  const {q,pin}=retained,n=++generation;busy=true;
  const valid=()=>!signal.aborted&&current(n,pin)&&original===q&&owner===pin&&ready()&&stillOwner();
  try{
   const lookup={...q,mode:"reconcile" as const};
   if(!valid()||!onLookupStart())return null;
   const raw=await ports.send(lookup,signal);if(!valid())return null;
   const result=parseCountdownRecovery(raw,lookup);if(!result)return null;
   const verified=await ports.readVerified(signal);
   if(!valid()||!verified||!countdownRecoveryPhase(q,pin,verified,result.receipt,result.revision)||!accept(verified))return null;
   if(signal.aborted||!current(n,pin)||original!==q||owner!==pin||!installed(verified))return null;
   // Canonical same-epoch convergence (may be peer's receipt), never a replay.
   original=null;owner=null;return verified.snapshot;
  }catch{return null;}finally{if(n===generation)busy=false;}
 }
 async function reconcile(){
  if(busy||!original||!owner||!ports.current(owner))return null;
  const q=original,pin=owner,n=++generation;busy=true;
  try{
   const lookup={...q,mode:"reconcile" as const};const raw=await ports.send(lookup);
   if(!current(n,pin)||original!==q)return null;
   // Historical OR current receipt is diagnostic only; no new stage mint.
   return q.operation==="loaded"||q.operation==="issue-countdown"?parseMountedActiveReceipt(obj(raw)?raw.outcome:null,lookup):parseMountedActiveReceipt(raw,lookup);
  }catch{return null;}finally{if(n===generation)busy=false;}
 }
 return {mutate,mutatePendingReport,mutateReportedReturn,leavePreload,reconcile,convergePlaying,retainedPlayingPayload,canConvergePlaying:(payload:Record<string,unknown>)=>!!playingOriginal(payload),recoverLoaded,canRecoverLoaded:(scope:LoadedRecoveryScope)=>!!loadedOriginal(scope),recoverCountdown,countdownRecoveryKey:(scope:LoadedRecoveryScope)=>retainedCountdown(scope)?.q.requestId??null,recoverNatural,canRecoverNatural:(scope:NaturalResultReadScope)=>!!naturalOriginal(scope),invalidate,unknown:()=>original!==null,blocked:()=>busy||original!==null};
}
