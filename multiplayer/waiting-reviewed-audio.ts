import type { MusicConfig } from "../game/music-config";
import type { MatchManifest, ReviewedAudioIdentity } from "./types";
import { matchesFrozenWaitingAudio,parseWaitingReviewedAudioResponse,type WaitingReviewedAudioProjection,type WaitingReviewedAudioRead } from "./waiting-reviewed-audio-contract";

export type WaitingAudioProof={wire:WaitingReviewedAudioRead;actorId:string;songId:string;
 match?:{matchId:string;roomRevision:number;startRevision:number}};
export const waitingAudioOwner=(p:WaitingAudioProof)=>JSON.stringify([
 p.wire.roomId,p.wire.incarnation,p.wire.entryOperationId,p.wire.sessionScope,p.actorId,p.wire.role,p.wire.version]);
export const waitingAudioSelection=(p:WaitingAudioProof)=>JSON.stringify([waitingAudioOwner(p),p.wire.generation,p.songId]);

/** Opaque single-use native receipt. Only the actual optional reader creates it;
 * mandatory transport must still perform real SHA and decode-duration proof. */
const NATIVE_RECEIPT=Symbol("waiting-reviewed-native-receipt");
export class ReviewedEncodedCandidate {
 private bytes:ArrayBuffer|null;
 constructor(private readonly projection:WaitingReviewedAudioProjection,bytes:ArrayBuffer,receipt:typeof NATIVE_RECEIPT){
  if(receipt!==NATIVE_RECEIPT)throw new Error("Waiting audio native receipt required.");
  this.bytes=bytes;
 }
 discard(){this.bytes=null;}
 take(url:string,identity:ReviewedAudioIdentity&{audioVersion:string}):ArrayBuffer|null{
  const bytes=this.bytes;this.bytes=null;
  const p=this.projection;
  return bytes&&bytes.byteLength===p.encodedBytes&&url===p.canonicalUrl&&identity.audioVersion===p.audioVersion
    &&identity.sha256===p.encodedSha256&&identity.durationMs===p.durationMs?bytes:null;
 }
}

type Job={token:object;selection:string;proof:WaitingAudioProof;read:()=>WaitingAudioProof|null;
 controller:AbortController;holder:{buffer:ArrayBuffer|null};reader:ReadableStreamDefaultReader<Uint8Array>|null;
 cancellation:Promise<unknown>|null;timer:ReturnType<typeof setTimeout>|null;eligible:boolean};
type Complete={token:object;proof:WaitingAudioProof;projection:WaitingReviewedAudioProjection;candidate:ReviewedEncodedCandidate};
type Fetcher=typeof fetch;

/** One actual optional encoded lane per document. No optional work may be
 * awaited by mandatory START. Cancellation drops all application-held bytes
 * synchronously; native read/cancel settlement retains the actual lane. */
export class WaitingReviewedAudioLane {
 private active=false;
 private current:Job|null=null;
 private complete:Complete|null=null;
 private attempted:{token:object;selection:string}|null=null;
 constructor(private readonly request:Fetcher=fetch){}
 begin(token:object,proof:WaitingAudioProof,read:()=>WaitingAudioProof|null,delayMs=600):void{
  if(proof.match)return;
  const selection=waitingAudioSelection(proof);
  if(this.attempted?.token===token&&this.attempted.selection===selection)return;
  this.invalidate(token);
  // Only the most recent local document owner is eligible. Old actual work
  // may still settle; it is not an available preparation result.
  if(this.current)this.abort(this.current);
  if(this.complete){this.complete.candidate.discard();this.complete=null;}
  this.attempted={token,selection};
  const job:Job={token,selection,proof,read,controller:new AbortController(),holder:{buffer:null},reader:null,cancellation:null,timer:null,eligible:false};
  this.current=job;
  job.timer=setTimeout(()=>{job.timer=null;job.eligible=true;void this.pump();},delayMs);
 }
 private abort(job:Job){
  if(this.current===job)this.current=null;
  if(job.timer!==null){clearTimeout(job.timer);job.timer=null;}
  job.holder.buffer=null;
  job.controller.abort();
  this.cancelReader(job);
 }
 private cancelReader(job:Job){
  if(job.reader&&!job.cancellation){
   try{job.cancellation=job.reader.cancel().catch(()=>undefined);}catch{job.cancellation=Promise.resolve();}
  }
 }
 /** At transition preserve completed candidate only, cancel incomplete bytes.
  * Exact current signed frozen proof must independently validate adoption. */
 pause(token:object){if(this.current?.token===token)this.abort(this.current);}
 invalidate(token:object){
  this.pause(token);
  if(this.complete?.token===token){this.complete.candidate.discard();this.complete=null;}
  if(this.attempted?.token===token)this.attempted=null;
 }
 private async pump(){
  const job=this.current;
  if(this.active||!job?.eligible)return;
  this.active=true;job.eligible=false;
  const signal=job.controller.signal;
  const valid=()=>{
   if(this.current!==job||signal.aborted)return false;
   try{const live=job.read();return Boolean(live&&!live.match&&waitingAudioSelection(live)===job.selection);}catch{return false;}
  };
  const expire=()=>this.abort(job);
  // Metadata timeout is actual abort; no Promise.race releasing physical slot.
  let timer:ReturnType<typeof setTimeout>|null=setTimeout(expire,750);
  try{
   const live=job.read();
   if(!live||waitingAudioSelection(live)!==job.selection||!valid())return;
   const response=await this.request("/api/multiplayer/room",{method:"POST",cache:"no-store",credentials:"same-origin",
    headers:{"Content-Type":"application/json"},body:JSON.stringify(live.wire),signal});
   if(!response.ok||!valid()){if(response.body)try{await response.body.cancel();}catch{}return;}
   // Small same-origin metadata is separately bounded. Use actual body
   // reader and retain its native cancellation slot like the encoded lane.
   if(!response.body)return;
   job.reader=response.body.getReader();
   const metadataChunks:Uint8Array[]=[];
   let metadataBytes=0;
   for(;;){
    const item=await job.reader.read();
    if(!valid())return;
    if(item.done)break;
    if(!item.value||metadataBytes+item.value.byteLength>32768)return;
    metadataChunks.push(item.value);metadataBytes+=item.value.byteLength;
   }
   job.reader.releaseLock();job.reader=null;
   const small=new Uint8Array(metadataBytes);let metadataOffset=0;
   for(const chunk of metadataChunks){small.set(chunk,metadataOffset);metadataOffset+=chunk.byteLength;}
   const raw:unknown=JSON.parse(new TextDecoder().decode(small));metadataChunks.length=0;
   if(!raw||typeof raw!=="object"||Array.isArray(raw)||!Object.hasOwn(raw,"sessionScope"))return;
   const {sessionScope,...rest}=raw as Record<string,unknown>;
   if(sessionScope!==live.wire.sessionScope)return;
   const parsed=parseWaitingReviewedAudioResponse(rest,live.wire,live.actorId);
   if(!parsed||parsed.projection.songId!==live.songId||!valid())return;
   clearTimeout(timer);timer=setTimeout(expire,30000);
   const projection=parsed.projection;
   const bytesResponse=await this.request(projection.canonicalUrl,{method:"GET",credentials:"omit",redirect:"error",cache:"no-store",signal});
   const encoding=bytesResponse.headers.get("Content-Encoding");
   const declared=bytesResponse.headers.get("Content-Length");
   if(!valid()||!bytesResponse.ok||bytesResponse.status!==200||bytesResponse.redirected||bytesResponse.type==="opaque"
    ||bytesResponse.url!==projection.canonicalUrl||!bytesResponse.body
    ||(encoding!==null&&encoding.toLowerCase()!=="identity")
    ||(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)!==projection.encodedBytes))){
    if(bytesResponse.body)try{await bytesResponse.body.cancel();}catch{}return;
   }
   job.reader=bytesResponse.body.getReader();
   if(!valid())return;
   job.holder.buffer=new ArrayBuffer(projection.encodedBytes);
   let received=0;
   while(valid()){
    const result=await job.reader.read();
    if(!valid()||!job.holder.buffer)return;
    if(result.done){
     if(received!==projection.encodedBytes)return;
     const candidate=new ReviewedEncodedCandidate(projection,job.holder.buffer,NATIVE_RECEIPT);
     job.holder.buffer=null;
     this.complete={token:job.token,proof:live,projection,candidate};
     return;
    }
    if(!result.value||received+result.value.byteLength>projection.encodedBytes)return;
    // No app-owned full-buffer local view survives an await.
    new Uint8Array(job.holder.buffer,received,result.value.byteLength).set(result.value);
    received+=result.value.byteLength;
   }
  }catch{ /* optional unavailable; no automatic retry */ }
  finally{
   if(timer!==null)clearTimeout(timer);
   job.holder.buffer=null;
   if(job.reader){
    // Complete reader has already reached EOF; abort/error/short/overflow
    // keeps physical slot through real native cancel settlement.
    this.cancelReader(job);
    if(job.cancellation)try{await job.cancellation;}catch{}
    try{job.reader.releaseLock();}catch{}
   }
   if(this.current===job)this.current=null;
   this.active=false;
   if(this.current)void this.pump();
  }
 }

 take(token:object,current:WaitingAudioProof|null,manifest:MatchManifest,music:MusicConfig,reviewed:ReviewedAudioIdentity,
  uniqueFresh:boolean):ReviewedEncodedCandidate|null{
  this.pause(token);
  if(this.complete?.token!==token)return null;
  const c=this.complete;this.complete=null;
  // Original WAITING proof and actual current frozen generation/owner are
  // different identities. Human READY/heartbeat revisions may advance.
  const sameOwner=Boolean(current&&waitingAudioOwner(current)===waitingAudioOwner(c.proof)
   &&current.songId===c.proof.songId&&current.wire.generation===c.proof.wire.generation+1
   &&current.match?.matchId===manifest.matchId&&current.match.roomRevision===manifest.roomRevision
   &&current.match.startRevision===current.wire.generation
   &&manifest.roomId===current.wire.roomId&&manifest.roomRevision>=c.proof.wire.revision);
  if(!sameOwner||!matchesFrozenWaitingAudio(c.projection,manifest,music,reviewed,uniqueFresh)){
   c.candidate.discard();return null;
  }
  return c.candidate;
 }
}
