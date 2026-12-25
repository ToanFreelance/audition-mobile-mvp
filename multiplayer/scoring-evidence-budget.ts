/** Shared pure reviewed-media V2 preflight, no peer or server authority.
 * Keep separate from validator to avoid scoring pin/validator import cycle. */
import { turnDurationMs } from "../game/solo-easy";
import { isReviewedAudioIdentity,type MatchManifest,type ReviewedAudioIdentity } from "./types";
export const MAX_V2_EVIDENCE_TURNS=512;
export const MAX_V2_WIRE_BYTES=64*1024;
const safe=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const id=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=128;
/** Bound before replay and reject charts beyond evidence capacity rather than
 * truncate. Timing budget uses frozen reviewed media length, not local claims. */
export function turnBudget(manifest:MatchManifest,duration:number):number|null{
 const g=manifest.gameplay,turnMs=turnDurationMs(g.bpmExact);
 if(!safe(duration)||duration===0||!Number.isFinite(turnMs)||turnMs<=0||!Number.isFinite(g.spaceStartMs)||g.spaceStartMs<=0
   ||!safe(g.seed)||g.seed>0xffffffff||g.finishRestTurns!==4
   ||g.sequenceCounts.length!==9||g.commandLengths.length!==9
   ||!g.sequenceCounts.every(x=>safe(x)&&x>=1&&x<=MAX_V2_EVIDENCE_TURNS)||g.sequenceCounts[8]<2
   ||g.sequenceCounts.reduce((n,x)=>n+x,0)>MAX_V2_EVIDENCE_TURNS||!g.commandLengths.every(x=>safe(x)&&x>=1&&x<=9))return null;
 const max=Math.max(0,Math.ceil((duration-g.spaceStartMs)/turnMs)+1);
 return safe(max)&&max<MAX_V2_EVIDENCE_TURNS?max:null;
}
/** Server START preflight must use the reviewed media/policy, before
 * selecting V2; reserve worst-case wire size rather than truncating evidence. */
export function isV2WirePreflightEligible(manifest:MatchManifest,reviewedAudio:ReviewedAudioIdentity):boolean{
 if(!isReviewedAudioIdentity(reviewedAudio)||!id(manifest.matchId)||!id(manifest.roomId)
   ||! /^[A-Za-z0-9_-]+$/.test(manifest.matchId)||! /^[A-Za-z0-9_-]+$/.test(manifest.roomId)
   ||manifest.participants.length<1||manifest.participants.length>5||!manifest.participants.every(p=>id(p.participantId)&&p.participantId.length<=96&&/^[A-Za-z0-9_-]+$/.test(p.participantId)))return false;
 const budget=turnBudget(manifest,reviewedAudio.durationMs);
 // Conservative worst case per exact evidence record: 24 bytes of numeric
 // time spelling, eight-byte hash, max judgement spelling, comma overhead.
 const entry=new TextEncoder().encode(JSON.stringify({absoluteTurn:MAX_V2_EVIDENCE_TURNS,judgement:"perfect",commandHash:"ffffffff",atSongTimeMs:0})).length+24;
 // 2KiB covers exact bounded outer IDs (up to 4 UTF-8 bytes/code unit),
 // fixed keys, stats, streaks and envelope. Do not permit truncation.
 return budget!==null&&2048+(budget+1)*entry<=MAX_V2_WIRE_BYTES;
}
