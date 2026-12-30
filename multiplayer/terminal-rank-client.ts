/** Dormant submitted-record rank lane. Never owns gameplay, return, or rewards. */
import {BOSS_ROOM_MODE,BOSS_ROOM_PROTOCOL,type BossRoomProtocol} from "./boss-room-contract";
import type { MatchManifest } from "./types";
import type { LiveScoreSnapshotV2, JudgedTurnV2 } from "./live-score-v2";
import { MAX_V2_EVIDENCE_TURNS, MAX_V2_WIRE_BYTES } from "./scoring-evidence-budget";
import { rankDisplayDraftEnabled, retainAuthenticatedRankProjection, type RankDisplayScope, type ValidatedRankProjection } from "./rank-results-display";

const TERMINAL_RANK_CLIENT_RELEASED = true;
export const terminalRankClientReleased = () => TERMINAL_RANK_CLIENT_RELEASED && rankDisplayDraftEnabled();
export type RankOwnerProof = Readonly<RankDisplayScope & {
  incarnation: string; entryOperationId: string; sessionScope: string;
  role: "host" | "guest"; episode: number; bindingEpoch: number;
}>;
export type RankOwnerPort = Readonly<{
  read: (scope: RankDisplayScope) => Promise<RankOwnerProof | null>;
  current: (proof: RankOwnerProof) => boolean;
}>;
type Submitted = Readonly<{ scoringVersion: "danceup-scoring-v2"; audioEnded: true; judgements: readonly Readonly<JudgedTurnV2>[] }>;
type ScopeWire = Readonly<{roomId:string;matchId:string;generation:number;epochMs:number;incarnation:string;entryOperationId:string;sessionScope:string;bossProtocol?:BossRoomProtocol}>;
type Original = Readonly<ScopeWire & {action:"rank-submit";requestId:string;role:"host"|"guest";episode:number;submitted:Submitted}>;
type RankWire = Original | Readonly<Omit<Original,"action"> & {action:"rank-reconcile"}> | Readonly<ScopeWire & {action:"rank-state"}>;
type RankInput = Readonly<{
  runtime: object; manifest: MatchManifest; expected: RankDisplayScope; owner: RankOwnerPort;
  retainedBindingKey: string; terminal: LiveScoreSnapshotV2; trueNaturalEnd: boolean;
  stillLive: () => boolean;
}>;
type Receipt = Readonly<{requestId:string;ledgerFingerprint:string}>;
type Result = Readonly<{projection:ValidatedRankProjection|null;receipt:Receipt|null}>;
type Attempt = {owner:RankOwnerPort;proof:RankOwnerProof;bindingKey:string;original:Original;receipt:Receipt|null;projection:ValidatedRankProjection|null;state:"ready"|"sent"|"accepted";preflightEarlyRetryUsed:boolean;busy:boolean};
const attempts = new WeakMap<object, Attempt>();
const uuid = (v:unknown):v is string => typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const nat = (v:unknown):v is number => typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const validJudgement=(v:unknown):v is JudgedTurnV2["judgement"]=>v==="perfect"||v==="great"||v==="cool"||v==="bad"||v==="miss";
const record = (v:unknown):v is Record<string,unknown> => !!v&&typeof v==="object"&&!Array.isArray(v);
const exactly = (v:Record<string,unknown>,keys:readonly string[]) => Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const sameScope = (a:RankDisplayScope,b:RankDisplayScope) => a.roomId===b.roomId&&a.matchId===b.matchId&&a.generation===b.generation&&a.epochMs===b.epochMs&&a.actorParticipantId===b.actorParticipantId&&a.scoringVersion===b.scoringVersion;
const sameProof = (a:RankOwnerProof,b:RankOwnerProof) => sameScope(a,b)&&a.incarnation===b.incarnation&&a.entryOperationId===b.entryOperationId&&a.sessionScope===b.sessionScope&&a.role===b.role&&a.episode===b.episode&&a.bindingEpoch===b.bindingEpoch;
function proofValid(p:RankOwnerProof,s:RankDisplayScope):boolean {
  return sameScope(p,s)&&nat(p.generation)&&p.generation>0&&p.generation<=2147483647&&nat(p.epochMs)&&p.epochMs>0&&uuid(p.incarnation)&&uuid(p.entryOperationId)&&typeof p.sessionScope==="string"&&/^[a-f0-9]{64}$/.test(p.sessionScope)&&nat(p.episode)&&p.episode<=2147483647&&nat(p.bindingEpoch)&&(p.role==="host"||p.role==="guest");
}
function copySubmitted(input:RankInput):Submitted|null {
  const {terminal:t,expected:s,manifest:m}=input;
  if(!input.trueNaturalEnd||!input.retainedBindingKey||m.gameplay.scoringVersion!=="danceup-scoring-v2"
    ||m.roomId!==s.roomId||m.matchId!==s.matchId||!m.participants.some(p=>p.kind==="human"&&p.participantId===s.actorParticipantId)
    ||t.scoringVersion!==s.scoringVersion||t.audioEnded!==true||t.matchId!==s.matchId||t.participantId!==s.actorParticipantId
    ||!Array.isArray(t.judgements)||t.judgements.length>MAX_V2_EVIDENCE_TURNS)return null;
  const rows:Readonly<JudgedTurnV2>[]=[];
  for(const j of t.judgements){
    const prior=rows.at(-1);
    if(!record(j)||!exactly(j,["absoluteTurn","judgement","commandHash","atSongTimeMs"])||!nat(j.absoluteTurn)||j.absoluteTurn>=MAX_V2_EVIDENCE_TURNS
      ||!validJudgement(j.judgement)||typeof j.commandHash!=="string"||!/^[0-9a-f]{8}$/.test(j.commandHash)
      ||typeof j.atSongTimeMs!=="number"||!Number.isFinite(j.atSongTimeMs)||j.atSongTimeMs<0||(prior&&(j.absoluteTurn<=prior.absoluteTurn||j.atSongTimeMs<prior.atSongTimeMs)))return null;
    rows.push(Object.freeze({absoluteTurn:j.absoluteTurn,judgement:j.judgement,commandHash:j.commandHash,atSongTimeMs:j.atSongTimeMs}));
  }
  if(t.lastResolvedTurn!==(rows.at(-1)?.absoluteTurn??-1))return null;
  // Deliberately exclude client stats, score, rank, streak, actor IDs, timing or reward claims.
  return Object.freeze({scoringVersion:"danceup-scoring-v2",audioEnded:true,judgements:Object.freeze(rows)});
}
function scopeWire(p:RankOwnerProof,bossProtocol?:BossRoomProtocol):ScopeWire {
  return {roomId:p.roomId,matchId:p.matchId,generation:p.generation,epochMs:p.epochMs,incarnation:p.incarnation,entryOperationId:p.entryOperationId,sessionScope:p.sessionScope,...(bossProtocol?{bossProtocol}:{})};
}
async function requestRank(wire:RankWire):Promise<unknown>{
  if(!terminalRankClientReleased())return null;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),10000);
  try{
    const body=JSON.stringify(wire);
    if(new TextEncoder().encode(body).length>MAX_V2_WIRE_BYTES)return null;
    const response=await fetch("/api/multiplayer/room/rank",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json"},body,signal:controller.signal});
    if(!response.ok&&!(wire.action==="rank-submit"&&response.status===409))return null;
    // Bound even the response (expected <= 5 rows); do not trust provider JSON blindly.
    const text=await response.text();
    if(new TextEncoder().encode(text).length>MAX_V2_WIRE_BYTES)return null;
    const parsed:unknown=JSON.parse(text);
    if(!response.ok){
      // Only the route's authenticated BEFORE-WRITE context failure can reopen the exact original.
      return record(parsed)&&exactly(parsed,["ok","code","sessionScope","requestId"])&&parsed.ok===false
        &&parsed.code==="rank-preflight-too-early"&&parsed.sessionScope===wire.sessionScope
        &&wire.action==="rank-submit"&&parsed.requestId===wire.requestId?parsed:null;
    }
    return record(parsed)&&parsed.ok===true?parsed:null;
  }catch{return null;}
  finally{clearTimeout(timer);}
}
type CorePorts = {request:(wire:RankWire)=>Promise<unknown>; makeId:()=>string; retain:typeof retainAuthenticatedRankProjection};
const activeSteps=new WeakSet<object>();
async function stepCore(input:RankInput,ports:CorePorts):Promise<Result|null>{
  if(!input.stillLive()||activeSteps.has(input.runtime))return null;
  const submitted=copySubmitted(input);
  if(!submitted)return null;
  activeSteps.add(input.runtime);
  try{
    const proof=await input.owner.read(input.expected);
    if(!proof||!proofValid(proof,input.expected)||!input.stillLive()||!input.owner.current(proof))return null;
    let a=attempts.get(input.runtime);
    if(a&&(a.owner!==input.owner||!sameProof(a.proof,proof)||a.bindingKey!==input.retainedBindingKey
      ||JSON.stringify(a.original.submitted)!==JSON.stringify(submitted)))return null; // no new mint across session/episode
    if(!a){
      const requestId=ports.makeId();
      if(!uuid(requestId))return null;
      const original:Original=Object.freeze({...scopeWire(proof,input.manifest.gameplay.modeId===BOSS_ROOM_MODE?BOSS_ROOM_PROTOCOL:undefined),action:"rank-submit",requestId,role:proof.role,episode:proof.episode,submitted});
      if(new TextEncoder().encode(JSON.stringify(original)).length>MAX_V2_WIRE_BYTES)return null;
      a={owner:input.owner,proof:Object.freeze({...proof}),bindingKey:input.retainedBindingKey,original,receipt:null,projection:null,state:"ready",preflightEarlyRetryUsed:false,busy:false};
      attempts.set(input.runtime,a);
    }
    if(a.owner!==input.owner||a.busy||!input.stillLive()||!a.owner.current(a.proof))return null;
    // An immutable terminal projection is retained; never send further traffic.
    if(a.projection&&a.projection.status!=="pending")return {projection:a.projection,receipt:a.receipt};
    a.busy=true;
    try{
      const action=a.state==="ready"?"rank-submit":a.state==="sent"?"rank-reconcile":"rank-state";
      const wire:RankWire=action==="rank-submit"?a.original:action==="rank-reconcile"?{...a.original,action}:{...scopeWire(a.proof,a.original.bossProtocol),action};
      // Once dispatched, no automatic retry of the mutation, even if response is lost.
      if(a.owner!==input.owner||!input.stillLive()||!a.owner.current(a.proof))return null;
      if(action==="rank-submit")a.state="sent";
      const raw=await ports.request(wire);
      // A changed/disposed view does not accept late results; next exact owner
      // may reconcile only the immutable original. No second mutation.
      if(a.owner!==input.owner||!input.stillLive()||!a.owner.current(a.proof))return null;
      const after=await a.owner.read(input.expected);
      if(a.owner!==input.owner||!after||!sameProof(a.proof,after)||!input.stillLive()||!a.owner.current(a.proof))return null;
      if(action==="rank-submit"&&record(raw)&&exactly(raw,["ok","code","sessionScope","requestId"])
        &&raw.ok===false&&raw.code==="rank-preflight-too-early"&&raw.sessionScope===a.proof.sessionScope
        &&raw.requestId===a.original.requestId&&!a.preflightEarlyRetryUsed){
        // Context read explicitly failed before the server replay/write. The existing bounded
        // observer can retry once after 2 s with this SAME immutable original, never a new ID.
        a.preflightEarlyRetryUsed=true;a.state="ready";return null;
      }
      if(!record(raw)||raw.ok!==true||raw.sessionScope!==a.proof.sessionScope)return null;
      let projectionRaw:unknown;
      if(action==="rank-state"){
        const {sessionScope:_,...projection}=raw;void _;
        projectionRaw=projection;
      }else{
        if(!exactly(raw,["ok","receipt","projection","sessionScope"])||!record(raw.receipt)||!exactly(raw.receipt,["requestId","ledgerFingerprint"])
          ||raw.receipt.requestId!==a.original.requestId||typeof raw.receipt.ledgerFingerprint!=="string"||!/^[a-f0-9]{64}$/.test(raw.receipt.ledgerFingerprint))return null;
        projectionRaw=raw.projection;
      }
      const projection=ports.retain({manifest:input.manifest,expected:input.expected,raw:projectionRaw,previous:a.projection});
      if(!projection)return null;
      if(action!=="rank-state"&&record(raw.receipt)){
        a.receipt=Object.freeze({requestId:a.original.requestId,ledgerFingerprint:raw.receipt.ledgerFingerprint as string});
        a.state="accepted";
      }
      a.projection=projection;
      return {projection:a.projection,receipt:a.receipt};
    }finally{a.busy=false;}
  }catch{return null;}
  finally{activeSteps.delete(input.runtime);}
}
export async function stepTerminalRankDraft(input:RankInput):Promise<Result|null>{
  if(!terminalRankClientReleased())return null;
  return stepCore(input,{request:requestRank,makeId:()=>crypto.randomUUID(),retain:retainAuthenticatedRankProjection});
}
