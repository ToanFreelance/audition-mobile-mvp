// LOCAL active transition contract, no runtime wiring. One existing mounted owner; V1 only.
export const MOUNTED_ACTIVE_CONTROL_RELEASED=true as const;
type Phase="waiting"|"preloading"|"countdown"|"playing";
type Role="host"|"guest";
type MatchFence={matchId:string;roomRevision:number;startRevision:number;epochMs:number|null};
type LoadedContent={manifestVersion:1;audioVersion:string;audioHash:string;chartVersion:string;chartHash:string;gameplayConfigVersion:string;gameplayConfigHash:string;characterRuntimeVersion:string;animationReleaseVersion:number;animationReleaseHash:string;characterReadiness:"ready"|"fallback-ready";animationReadiness:"ready"|"fallback-ready";scoringVersion?:"danceup-scoring-v2"};
export type ActiveAdmissionProof={bossProtocol?:"boss-room-v1";roomId:string;incarnation:string;entryOperationId:string;sessionScope:string;role:Role;revision:number;generation:number;version:number;phase:Phase;match:MatchFence|null;loadedContent:Omit<LoadedContent,"characterReadiness"|"animationReadiness">|null;allLoaded:boolean};
type Operation="start-preload"|"preload-loading"|"loaded"|"preload-failed"|"cancel-preload"|"leave-preload"|"issue-countdown"|"enter-playing"|"results-report"|"results-return"|"results-reconcile";
export type ActiveWire={bossProtocol?:"boss-room-v1";action:"mounted-control";mode:"mutate"|"reconcile";roomId:string;incarnation:string;entryOperationId:string;sessionScope:string;revision:number;generation:number;version:number;role:Role;requestId:string;operation:Operation;match:MatchFence|null;intent:Record<string,unknown>};
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const exact=(v:Record<string,unknown>,ks:string[])=>Object.keys(v).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const bossMarkerKey=(v:Record<string,unknown>)=>Object.prototype.hasOwnProperty.call(v,"bossProtocol");
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const int=(v:unknown,min:number,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const id=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=128;
const scope=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const room=(v:unknown):v is string=>typeof v==="string"&&/^mvp-[A-Za-z0-9_-]{1,60}$/.test(v);
const matchKeys=["matchId","roomRevision","startRevision","epochMs"];
function parseMatch(v:unknown):MatchFence|null{
 if(!obj(v)||!exact(v,matchKeys)||!uuid(v.matchId)||!int(v.roomRevision,1,2147483647)||!int(v.startRevision,1,2147483647)||(v.epochMs!==null&&!int(v.epochMs,1)))return null;
 return v as MatchFence;
}
function sameMatch(a:MatchFence|null,b:MatchFence|null){return a===null||b===null?a===b:matchKeys.every(k=>(a as unknown as Record<string,unknown>)[k]===(b as unknown as Record<string,unknown>)[k]);}
const ops=["start-preload","preload-loading","loaded","preload-failed","cancel-preload","leave-preload","issue-countdown","enter-playing","results-report","results-return","results-reconcile"];
const contentKeys=["manifestVersion","audioVersion","audioHash","chartVersion","chartHash","gameplayConfigVersion","gameplayConfigHash","characterRuntimeVersion","animationReleaseVersion","animationReleaseHash"];
const readiness=(v:unknown)=>v==="ready"||v==="fallback-ready";
function loadedAckContent(v:unknown):LoadedContent|null{
 if(!obj(v)||!exact(v,[...contentKeys,"characterReadiness","animationReadiness",...(Object.prototype.hasOwnProperty.call(v,"scoringVersion")?["scoringVersion"]:[])])||(Object.prototype.hasOwnProperty.call(v,"scoringVersion")&&v.scoringVersion!=="danceup-scoring-v2")||v.manifestVersion!==1||!int(v.animationReleaseVersion,1)||!contentKeys.filter(k=>k!=="manifestVersion"&&k!=="animationReleaseVersion").every(k=>id(v[k]))||!readiness(v.characterReadiness)||!readiness(v.animationReadiness))return null;
 return v as LoadedContent;
}
/** Parse immutable original wire. Reconcile cannot mutate; it validates the retained original but does not need current phase. */
export function parseActiveControlOriginal(v:unknown,validateV1DraftManifest:(manifest:unknown)=>boolean):ActiveWire|null{
 if(!obj(v)||!exact(v,["action","mode","roomId","incarnation","entryOperationId","sessionScope","revision","generation","version","role","requestId","operation","match","intent",...(bossMarkerKey(v)?["bossProtocol"]:[])])||(bossMarkerKey(v)&&v.bossProtocol!=="boss-room-v1")||v.action!=="mounted-control"||!(v.mode==="mutate"||v.mode==="reconcile")||!room(v.roomId)||!uuid(v.incarnation)||!uuid(v.entryOperationId)||!uuid(v.requestId)||!scope(v.sessionScope)||!int(v.revision,1,2147483647)||!int(v.generation,0,2147483647)||!int(v.version,0)||!(v.role==="host"||v.role==="guest")||typeof v.operation!=="string"||!ops.includes(v.operation)||!obj(v.intent))return null;
 const i=v.intent;
 if(v.operation==="start-preload"){
  if(v.match!==null||v.role!=="host"||!exact(i,["startRevision","manifest"])||i.startRevision!==v.generation+1||!int(i.startRevision,1,2147483647)||!obj(i.manifest)||!obj(i.manifest.gameplay)||"scoringVersion" in i.manifest.gameplay||(i.manifest.gameplay.modeId==="boss-easy-battle")!==(v.bossProtocol==="boss-room-v1")||!validateV1DraftManifest(i.manifest))return null;
 }else{
  const m=parseMatch(v.match);if(!m||m.startRevision!==v.generation)return null;
  const preload=["preload-loading","loaded","preload-failed","cancel-preload","leave-preload","issue-countdown"].includes(v.operation);
  if(preload?m.epochMs!==null:m.epochMs===null)return null;
  if(v.operation==="loaded"){if(!exact(i,["content"])||!loadedAckContent(i.content))return null;}
  else if(!exact(i,[]))return null; // no client END, score, peer or epoch override 
  if(v.operation==="cancel-preload"&&v.role!=="host"||v.operation==="leave-preload"&&v.role!=="guest")return null;
 }
 return v as ActiveWire;
}
/** Scope must come from same verified server owner; caller strings are not proof.
 * Existing canonical transition then independently validates actual room/binding, actor, loaded states and server time. */
export function authorizeActiveMutation(w:ActiveWire,p:ActiveAdmissionProof):boolean{
 if(w.mode!=="mutate"||w.bossProtocol!==p.bossProtocol||w.roomId!==p.roomId||w.incarnation!==p.incarnation||w.entryOperationId!==p.entryOperationId||w.sessionScope!==p.sessionScope||w.role!==p.role||w.revision!==p.revision||w.generation!==p.generation||w.version!==p.version||!sameMatch(w.match,p.match))return false;
 if(w.operation==="start-preload")return p.phase==="waiting"&&p.match===null&&p.role==="host";
 if(p.match===null)return false;
 if(["preload-loading","loaded","preload-failed","cancel-preload","leave-preload","issue-countdown"].includes(w.operation)){
  if(p.phase!=="preloading"||p.match.epochMs!==null)return false;
  if(w.operation==="issue-countdown")return p.allLoaded;
  if(w.operation==="loaded"){
   const c=loadedAckContent(w.intent.content);
   return !!c&&!!p.loadedContent&&c.scoringVersion===p.loadedContent.scoringVersion&&contentKeys.every(k=>(c as unknown as Record<string,unknown>)[k]===(p.loadedContent as unknown as Record<string,unknown>)[k]);
  }
  return true;
 }
 if(p.match.epochMs===null)return false;
 if(w.operation==="enter-playing")return (p.phase==="countdown"||p.phase==="playing")&&p.allLoaded;
 return p.phase==="playing"; // natural results algorithm itself checks actual elapsed epoch, deadlines and own frozen inc.
}
/** Existing QG36 results-reconcile operation may perform deadline fallback;
 * it is NOT read-only reconciliation of an unknown original action. */
export function dispatchKind(w:ActiveWire):"lookup-original"|"existing-result-algorithm"|"existing-room-transition"{
 return w.mode==="reconcile"?"lookup-original":w.operation.startsWith("results-")?"existing-result-algorithm":"existing-room-transition";
}
