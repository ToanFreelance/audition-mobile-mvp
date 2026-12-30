// Dormant RoomBrowser original admission producer. No client actor/session
// in the server request. Unknown operation persists locally; only explicit
// read-only reconcile may use that exact original. No blind retry/new UUID.
import {BOSS_ROOM_MODE,BOSS_ROOM_PROTOCOL,type BossRoomMode,type BossRoomProtocol} from "./boss-room-contract";
import {mountedAdmissionRequested,persistIssuedMountedPin} from "./mounted-waiting-dispatcher";
type Intent={displayName:string;characterAssetId:string;m3Appearance:unknown;roomName?:string;modeId?:"solo-easy-battle"|BossRoomMode;slotIndex?:number;bossProtocol?:BossRoomProtocol};
type Draft={operation:"create"|"join";roomId:string|null;expectedRevision:number;intent:Intent};
type Original=Draft&{actorId:string;requestId:string;sessionScope:string};
type Result={kind:"verified";roomId:string}|{kind:"unknown"|"canceled"|"held"|"released"};
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
const keys=(x:Record<string,unknown>,ks:string[])=>Object.keys(x).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(x,k));
function parseOriginal(x:unknown,actorId:string):Original|null{
 if(!object(x)||!keys(x,["actorId","requestId","operation","roomId","expectedRevision","intent","sessionScope"])
 ||typeof x.sessionScope!=="string"||!/^[a-f0-9]{64}$/.test(x.sessionScope)||x.actorId!==actorId||!actorId.startsWith("player-")||!uuid(actorId.slice(7))||!uuid(x.requestId)
 ||(x.operation!=="create"&&x.operation!=="join")||typeof x.expectedRevision!=="number"||!Number.isSafeInteger(x.expectedRevision)||!object(x.intent))return null;
 const i=x.intent,hasBossMarker=Object.prototype.hasOwnProperty.call(i,"bossProtocol"),isBossCreate=x.operation==="create"&&i.modeId===BOSS_ROOM_MODE;
 const expected=(x.operation==="create"?["displayName","characterAssetId","m3Appearance","roomName","modeId"]:["displayName","characterAssetId","m3Appearance","slotIndex"]).concat(hasBossMarker?["bossProtocol"]:[]);
 if((hasBossMarker&&i.bossProtocol!==BOSS_ROOM_PROTOCOL)||(x.operation==="create"&&hasBossMarker!==isBossCreate))return null;
 if(!keys(i,expected)||typeof i.displayName!=="string"||i.displayName.trim()!==i.displayName||!i.displayName||i.displayName.length>14||typeof i.characterAssetId!=="string"||!object(i.m3Appearance)
 ||!keys(i.m3Appearance,["hairStyle","hairColor","skinTone","m3Outfit"])||!object(i.m3Appearance.m3Outfit)||!keys(i.m3Appearance.m3Outfit,["top","bottom"]))return null;
 if(x.operation==="create"?(x.roomId!==null||x.expectedRevision!==0||typeof i.roomName!=="string"||!i.roomName||i.roomName.trim()!==i.roomName||i.roomName.length>32||(i.modeId!=="solo-easy-battle"&&i.modeId!==BOSS_ROOM_MODE)):
  (typeof x.roomId!=="string"||!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(x.roomId)||x.expectedRevision<1||typeof i.slotIndex!=="number"||!Number.isInteger(i.slotIndex)||i.slotIndex<1||i.slotIndex>4||(hasBossMarker&&i.slotIndex<2)))return null;
 return x as Original;
}
type Ports={read:()=>{kind:"empty"}|{kind:"held";raw:unknown}|{kind:"unavailable"};reserve:(original:Original)=>boolean;clearExact:(original:Original)=>boolean;
 readScope:()=>Promise<unknown>;send:(wire:unknown)=>Promise<unknown>;persist:(original:Original,raw:unknown,current:()=>boolean)=>Promise<boolean>;requestId:()=>string;current:()=>boolean};
function parseFreshScope(raw:unknown,actorId:string):string|null{
 if(!object(raw)||!keys(raw,["ok","actorParticipantId","sessionScope"])||raw.ok!==true||raw.actorParticipantId!==actorId
   ||typeof raw.sessionScope!=="string"||!/^[a-f0-9]{64}$/.test(raw.sessionScope))return null;
 return raw.sessionScope;
}
function sameValue(a:unknown,b:unknown):boolean{
 if(a===b)return true;
 if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>sameValue(v,b[i]));
 return object(a)&&object(b)&&keys(a,Object.keys(b))&&Object.keys(b).every(k=>sameValue(a[k],b[k]));
}
function isExactClosedJoin(raw:unknown,original:Original):boolean{
 if(original.operation!=="join"||!object(raw)||!keys(raw,["ok","disposition","actorParticipantId","sessionScope","original","closure"])||raw.ok!==true||raw.disposition!=="closed-join-no-commit"||raw.actorParticipantId!==original.actorId||raw.sessionScope!==original.sessionScope||!object(raw.original)||!object(raw.closure))return false;
 const o=raw.original,c=raw.closure;
 const int=(n:unknown,min:number)=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=min;
 return keys(c,["revision","generation","version"])&&int(c.revision,original.expectedRevision)&&int(c.generation,0)&&int(c.version,1)
 &&keys(o,["roomId","operation","requestId","expectedRevision","intent"])&&o.roomId===original.roomId&&o.operation==="join"&&o.requestId===original.requestId&&o.expectedRevision===original.expectedRevision&&sameValue(o.intent,original.intent);
}
export function createOriginalAdmissionOwner(actorId:string,ports:Ports){
 let busy=false,epoch=0,retired=false;
 const isCurrent=()=>!retired&&ports.current();
 const invalidate=()=>{retired=true;epoch++;busy=false;};
 async function perform(original:Original,mode:"mutate"|"reconcile"):Promise<Result>{
   if(busy||!isCurrent())return {kind:"canceled"};
   const stamp=++epoch;busy=true;const current=()=>epoch===stamp&&isCurrent();
   try{
     // Exact strict wire, actor stays local. No retries, no random new id.
     const {actorId,...body}=original;
     const raw=await ports.send({action:"waiting-admission",...body,mode});
     if(!current())return {kind:"canceled"};
     if(mode==="reconcile"&&isExactClosedJoin(raw,original)){
       if(!current()||!ports.clearExact(original))return {kind:"unknown"};
       return current()?{kind:"released"}:{kind:"canceled"};
     }
     if(!await ports.persist(original,raw,current)||!current())return {kind:"unknown"};
     if(!object(raw)||!object(raw.receipt)||typeof raw.receipt.roomId!=="string"||!ports.clearExact(original))return {kind:"unknown"};
     return current()?{kind:"verified",roomId:raw.receipt.roomId}:{kind:"canceled"};
   }catch{return current()?{kind:"unknown"}:{kind:"canceled"};}
   finally{if(epoch===stamp)busy=false;}
 }
 async function begin(draft:Draft):Promise<Result>{
   if(busy||!isCurrent())return {kind:"canceled"};
   const held=ports.read();if(held.kind!=="empty")return {kind:"held"};
   // Read-only verified own scope immediately before the first exact fresh
   // original; no scope lookup/initialization on read-only reconciliation.
   const stamp=++epoch;busy=true;let original:Original|null=null;
   try{
     const sessionScope=parseFreshScope(await ports.readScope(),actorId);
     if(epoch!==stamp||!isCurrent()||!sessionScope)return {kind:"canceled"};
     if(ports.read().kind!=="empty")return {kind:"held"};
     original=parseOriginal({...draft,actorId,requestId:ports.requestId(),sessionScope},actorId);
     if(!original||!isCurrent())return {kind:"canceled"};
     // Reserve same scope/request before first possibly committing send.
     if(!ports.reserve(original))return {kind:"held"};
   }catch{return isCurrent()?{kind:"unknown"}:{kind:"canceled"};}
   finally{if(epoch===stamp)busy=false;}
   if(!original||epoch!==stamp||!isCurrent())return {kind:"canceled"};
   return perform(original,"mutate");
 }
 async function reconcile():Promise<Result>{
   if(busy||!isCurrent())return {kind:"canceled"};
   const held=ports.read();if(held.kind!=="held")return {kind:"held"};
   const original=parseOriginal(held.raw,actorId);return original?perform(original,"reconcile"):{kind:"held"};
 }
 // Never bypass a held signed original by choosing a separate legacy route.
 const mayBegin=()=>!busy&&isCurrent()&&ports.read().kind==="empty";
 return {begin,reconcile,invalidate,isCurrent,mayBegin};
}
export function createBrowserAdmissionOwner(actorId:string,current:()=>boolean){
 if(!mountedAdmissionRequested()||!current())return null;
 const key="danceup-admission-original-v1:"+actorId;
 const read=():ReturnType<Ports["read"]>=>{try{const v=sessionStorage.getItem(key);return v===null?{kind:"empty"}:{kind:"held",raw:JSON.parse(v)}}catch{return {kind:"unavailable"}}};
 return createOriginalAdmissionOwner(actorId,{
  current,read,requestId:()=>crypto.randomUUID(),
  readScope:async()=>{
   if(!mountedAdmissionRequested()||!current())return null;
   const res=await fetch("/api/multiplayer/room",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"waiting-admission-scope"})});
   return res.ok?await res.json():null;
  },
  reserve:original=>{try{if(!current()||sessionStorage.getItem(key)!==null)return false;sessionStorage.setItem(key,JSON.stringify(original));return sessionStorage.getItem(key)===JSON.stringify(original)}catch{return false;}},
  clearExact:original=>{try{if(!current()||sessionStorage.getItem(key)!==JSON.stringify(original))return false;sessionStorage.removeItem(key);return sessionStorage.getItem(key)===null}catch{return false;}},
  send:async wire=>{
   if(!mountedAdmissionRequested()||!current())return null;
   const res=await fetch("/api/multiplayer/room",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(wire)});
   return res.ok?await res.json():null;
  },
  persist:(original,raw,valid)=>persistIssuedMountedPin(original,raw,valid),
 });
}
