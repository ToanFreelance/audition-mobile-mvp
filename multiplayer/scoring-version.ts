import type {MatchManifest,RoomState} from "./types";
import type {ActiveAdmissionProof} from "./mounted-active-wire";
import {matchesReviewedScoringPolicy,scoringPinDraftEnabled,deriveCanonicalFrozenScoringPin,type CanonicalFrozenScoringPin} from "./scoring-pin";
import {BOSS_ROOM_MODE,isOfficialBossFrozenRoster} from "./boss-room-contract";
import {REVIEWED_SCORING_POLICIES_V2,REVIEWED_BOSS_SCORING_POLICIES_V2} from "./reviewed-scoring-policy";
import {isV2WirePreflightEligible} from "./scoring-evidence-budget";
export type ScoringVersion="danceup-scoring-v1"|"danceup-scoring-v2";
declare const capabilityBrand:unique symbol;
export type FrozenScoringCapability=Readonly<{[capabilityBrand]:true}>;
type Evidence={snapshot:RoomState;proof:ActiveAdmissionProof;actorId:string};
type ReviewedTransport={durationMs:number;matchesReviewedTransportIdentity(identity:{sha256:string;durationMs:number;audioVersion:string}):boolean};
type Seal={manifest:string;owner:string;match:string;actor:string;epoch:number|null;media:string;pin:CanonicalFrozenScoringPin|null};
const issued=new WeakMap<FrozenScoringCapability,Seal>();
const own=(x:object,k:string)=>Object.prototype.hasOwnProperty.call(x,k);
const stable=(v:unknown):unknown=>Array.isArray(v)?v.map(stable):v&&typeof v==="object"?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>[k,stable(x)])):v;
const key=(v:unknown)=>JSON.stringify(stable(v));
function marker(m:MatchManifest){return own(m.gameplay,"scoringVersion")?m.gameplay.scoringVersion:undefined;}
/** Server canonical snapshot is trusted through the current mounted private/public/private
 * reader, not from an arbitrary manifest. Local opaque handle is a composition
 * fence, not cryptographic attestation or an authorization credential. */
export function mintMountedScoringCapability(input:{read:()=>Evidence|null;current:RoomState;actorId:string;transport:ReviewedTransport;previous?:FrozenScoringCapability|null}):FrozenScoringCapability|null{
 if(!scoringPinDraftEnabled())return null;
 try{
 const v=input.read(),s=input.current,b=s.matchStart;
 if(!v||v.snapshot!==s||v.actorId!==input.actorId||!b||!b.reviewedAudio||marker(b.manifest)!=="danceup-scoring-v2")return null;
 const p=v.proof,m=b.manifest,media=b.reviewedAudio,phase=s.status;
 if(phase!=="preloading"&&phase!=="countdown"&&phase!=="playing")return null;
 if(!/^[a-f0-9]{64}$/.test(p.sessionScope)||!Number.isSafeInteger(p.version)||p.version<0||!Number.isSafeInteger(p.generation)||p.generation<1||!Number.isSafeInteger(p.revision)||p.revision<1||p.roomId!==s.roomId||m.roomId!==s.roomId||p.revision!==s.revision||p.phase!==phase||!p.match||p.match.matchId!==b.matchId||p.match.matchId!==m.matchId||p.match.roomRevision!==b.roomRevision||m.roomRevision!==b.roomRevision||p.match.startRevision!==b.startRevision||p.generation!==b.startRevision||p.match.epochMs!==(b.startAtServerMs??null)||
 !p.loadedContent||p.loadedContent.scoringVersion!=="danceup-scoring-v2"||
 !s.participants.some(x=>x.participantId===input.actorId&&x.kind==="human"&&x.role===p.role)||!m.participants.some(x=>x.participantId===input.actorId&&x.kind==="human"&&x.role===p.role))return null;
 const c=m.content,g=m.gameplay,loaded=p.loadedContent;
 if(loaded.manifestVersion!==m.manifestVersion||loaded.audioVersion!==c.audioVersion||loaded.audioHash!==c.audioHash||loaded.chartVersion!==c.chartVersion||loaded.chartHash!==c.chartHash||loaded.gameplayConfigVersion!==g.configVersion||loaded.gameplayConfigHash!==g.configHash||loaded.characterRuntimeVersion!==c.characterRuntimeVersion||loaded.animationReleaseVersion!==c.animationReleaseVersion||loaded.animationReleaseHash!==c.animationReleaseHash)return null;
 const bossMode=m.gameplay.modeId===BOSS_ROOM_MODE;
 if(bossMode&&!isOfficialBossFrozenRoster(m))return null;
 if(!(bossMode?REVIEWED_BOSS_SCORING_POLICIES_V2:REVIEWED_SCORING_POLICIES_V2).some(policy=>matchesReviewedScoringPolicy(m,media,policy))||!isV2WirePreflightEligible(m,media)||!input.transport.matchesReviewedTransportIdentity({...media,audioVersion:c.audioVersion})||!Number.isFinite(input.transport.durationMs)||Math.abs(input.transport.durationMs-media.durationMs)>1)return null;
 const pre=phase==="preloading",epoch=b.startAtServerMs??null;
 if(pre?(epoch!==null||b.phase!=="preloading"):(typeof epoch!=="number"||!Number.isSafeInteger(epoch)||epoch<=0||b.phase!=="countdown"||!p.allLoaded))return null;
 const seal:Seal={manifest:key(m),owner:key([p.roomId,p.sessionScope,p.incarnation,p.entryOperationId,p.role,p.version]),match:key([b.matchId,b.roomRevision,b.startRevision]),actor:input.actorId,epoch,media:key(media),pin:null};
 const previous=input.previous?issued.get(input.previous):undefined;
 // Countdown/Playing must descend from the actual preloader under the same
 // document owner. No post-loss mint, no new epoch from refreshed public data.
 if(input.previous&&!previous)return null;
 if(!pre&&!previous)return null;
 if(previous&&(previous.manifest!==seal.manifest||previous.owner!==seal.owner||previous.match!==seal.match||previous.actor!==seal.actor||previous.media!==seal.media||(previous.epoch!==null&&previous.epoch!==epoch)))return null;
 if(!pre){seal.pin=deriveCanonicalFrozenScoringPin(b,s.roomId);if(!seal.pin)return null;}
 const now=input.read();if(!now||now.snapshot!==v.snapshot||now.actorId!==v.actorId||key(now.proof)!==key(p))return null;
 const token=Object.freeze({}) as FrozenScoringCapability;issued.set(token,seal);return token;
 }catch{return null}
}
/** Historical absent marker remains V1. A marker, stale/forged token, wrong
 * actor, or incompatible phase is never enough to select V2. */
export function selectFrozenScoringVersion(manifest:MatchManifest,capability?:FrozenScoringCapability|null,expected?:{actorId:string;phase:"preloading"|"countdown";epochMs?:number|null}):ScoringVersion{
 const marked=own(manifest.gameplay,"scoringVersion");
 if(!marked&&"scoringVersion" in manifest.gameplay)throw new Error("Inherited scoring marker is unverified.");
 if(!marked&&!capability)return "danceup-scoring-v1";
 const s=capability&&issued.get(capability);
 if(marked&&marker(manifest)==="danceup-scoring-v2"&&scoringPinDraftEnabled()&&s&&s.manifest===key(manifest)
   &&(!expected||(s.actor===expected.actorId&&(expected.phase==="preloading"?s.epoch===null:s.epoch!==null&&expected.epochMs===s.epoch))))return "danceup-scoring-v2";
 throw new Error("Unrecognized or unverified frozen scoring version.");
}
export function sealedScoringPin(capability:FrozenScoringCapability|null|undefined):CanonicalFrozenScoringPin|null{
 return capability?issued.get(capability)?.pin??null:null;
}
