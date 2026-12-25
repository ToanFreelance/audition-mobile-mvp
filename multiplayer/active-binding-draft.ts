/** LOCAL DRAFT ONLY. The paired server RPC and DM43 visibility dependency
 * are not deployed/approved. Do not enable by environment or request input. */
export function activeBindingDraftEnabled(): boolean { return true; }

export type ActiveBindingQuery = {roomId:string;matchId:string;startRevision:number;epochMs:number};
export type ActiveBindingAuthority={sessionScope:string;entryOperationId:string;role:"host"|"guest";episode:number};
export type ActiveBindingScope = ActiveBindingQuery & {actorParticipantId:string} & ActiveBindingAuthority;
export type ActiveBinding = ActiveBindingScope & {incarnation:string;roomRevision:number};
const queryKeys = ["roomId","matchId","startRevision","epochMs"] as const;
const bindingServerKeys = [...queryKeys,"actorParticipantId","incarnation","roomRevision","entryOperationId","role","episode"];
const bindingKeys = [...bindingServerKeys,"sessionScope"];
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const opaque=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
const episodeValue=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const safeId = (value:unknown,max:number): value is string =>
  typeof value === "string" && value.length <= max && /^[A-Za-z0-9_-]+$/.test(value);
const positive = (value:unknown,max=Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= max;
const record = (value:unknown): value is Record<string,unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value:Record<string,unknown>,keys:readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every(k=>Object.prototype.hasOwnProperty.call(value,k));
const decimal = (value:string|null,max:number):number|null =>
  value !== null && /^[1-9][0-9]{0,15}$/.test(value) && positive(Number(value),max) ? Number(value) : null;

export function parseActiveBindingQuery(params:URLSearchParams):ActiveBindingQuery|null {
  const keys = Array.from(params.keys());
  if (keys.length !== queryKeys.length + 1 || params.getAll("activeBinding").length !== 1
    || params.get("activeBinding") !== "1" || !queryKeys.every(k=>params.getAll(k).length===1)) return null;
  const roomId=params.get("roomId"),matchId=params.get("matchId");
  const startRevision=decimal(params.get("startRevision"),2147483647),epochMs=decimal(params.get("epochMs"),Number.MAX_SAFE_INTEGER);
  return typeof roomId==="string"&&/^mvp-[A-Za-z0-9_-]{1,60}$/.test(roomId)&&safeId(matchId,128)&&startRevision!==null&&epochMs!==null
    ? {roomId,matchId,startRevision,epochMs}:null;
}

export function sameActiveScope(a:ActiveBindingScope,b:ActiveBindingScope):boolean {
  return queryKeys.every(k=>a[k]===b[k]) && a.actorParticipantId===b.actorParticipantId
    &&a.sessionScope===b.sessionScope&&a.entryOperationId===b.entryOperationId&&a.role===b.role&&a.episode===b.episode;
}

/** Rebuild only the authenticated own tuple. Reject unknown/extra fields,
 * mismatch, coercion and stale revision instead of returning raw RPC data. */
export function parseOwnActiveBinding(value:unknown,scope:ActiveBindingScope,minimumRoomRevision=1):ActiveBinding|null {
  if (!record(value)||!exactKeys(value,["ok","binding"])||value.ok!==true||!record(value.binding)) return null;
  const b=value.binding;
  if (!exactKeys(b,bindingKeys)||!safeId(b.roomId,64)||!safeId(b.matchId,128)
    ||!safeId(b.actorParticipantId,128)||!positive(b.startRevision,2147483647)||!positive(b.epochMs)
    ||!positive(b.roomRevision)||!positive(minimumRoomRevision)||b.roomRevision<minimumRoomRevision
    ||!uuid(b.incarnation)||!uuid(b.entryOperationId)||!opaque(b.sessionScope)||!episodeValue(b.episode)
    ||(b.role!=="host"&&b.role!=="guest")) return null;
  const own:ActiveBinding={roomId:b.roomId,matchId:b.matchId,actorParticipantId:b.actorParticipantId,startRevision:b.startRevision,
    epochMs:b.epochMs,incarnation:b.incarnation,roomRevision:b.roomRevision,entryOperationId:b.entryOperationId,
    role:b.role,episode:b.episode,sessionScope:b.sessionScope};
  return sameActiveScope(own,scope)?own:null;
}

/** Server projection only. SQL proves live account/session + admission receipt;
 * the existing server HMAC helper supplies opaque scope. Raw session UUIDs,
 * peer fields, arbitrary error bodies and caller actor/session never pass. */
export function parseOwnActiveBindingServerProjection(value:unknown,query:ActiveBindingQuery,actorParticipantId:string,sessionScope:string):ActiveBinding|null{
 if(!record(value)||!exactKeys(value,["ok","binding"])||value.ok!==true||!record(value.binding)||!opaque(sessionScope))return null;
 const b=value.binding;
 if(!exactKeys(b,bindingServerKeys)||!uuid(b.entryOperationId)||!episodeValue(b.episode)||(b.role!=="host"&&b.role!=="guest"))return null;
 const scope:ActiveBindingScope={...query,actorParticipantId,sessionScope,entryOperationId:b.entryOperationId,role:b.role,episode:b.episode};
 return parseOwnActiveBinding({ok:true,binding:{...b,sessionScope}},scope);
}

export type ActiveBindingReadResult =
  | {kind:"valid";binding:ActiveBinding}
  | {kind:"retryable";reason:"service-unavailable"|"network"|"aborted"}
  | {kind:"terminal";reason:"disabled"|"authentication-required"|"forbidden"|"scope-denied"|"untrusted-response"};

/** Domain denial is deliberately generic: no caller can infer removal vs
 * stale/ended from the endpoint; any definite denial is terminal for recovery.
 * Only the precisely enumerated transient cases may be considered for retry. */
export function classifyActiveBindingStatus(status:number):Exclude<ActiveBindingReadResult,{kind:"valid"}>|null {
  switch(status){
    case 200:return null;
    case 503:return {kind:"retryable",reason:"service-unavailable"};
    case 401:return {kind:"terminal",reason:"authentication-required"};
    case 403:return {kind:"terminal",reason:"forbidden"};
    case 409:return {kind:"terminal",reason:"scope-denied"};
    default:return {kind:"terminal",reason:"untrusted-response"};
  }
}
export function classifyActiveBindingFetchFailure(error:unknown,signal:AbortSignal):ActiveBindingReadResult {
  return {kind:"retryable",reason:signal.aborted||(record(error)&&error.name==="AbortError")?"aborted":"network"};
}

/** HTTP status denial wins even if the attempt's signal aborts afterward.
 * Never parse an error body or interpret untrusted details. A malformed 200
 * is terminal unless an explicit abort interrupted the read. */
export async function classifyActiveBindingResponse(response:Pick<Response,"status"|"json">,
 scope:ActiveBindingScope,signal:AbortSignal):Promise<ActiveBindingReadResult> {
 const status=classifyActiveBindingStatus(response.status);
 if(status)return status;
 if(signal.aborted)return {kind:"retryable",reason:"aborted"};
 try{
   const raw:unknown=await response.json();
   if(signal.aborted)return {kind:"retryable",reason:"aborted"};
   const binding=parseOwnActiveBinding(raw,scope);
   return binding?{kind:"valid",binding}:{kind:"terminal",reason:"untrusted-response"};
 }catch(error){
   if(signal.aborted||(record(error)&&error.name==="AbortError"))return {kind:"retryable",reason:"aborted"};
   return {kind:"terminal",reason:"untrusted-response"};
 }
}

/** Read-only adapter: the actor is deliberately omitted from URL. No fallback. */
export async function readOwnActiveBinding(scope:ActiveBindingScope,signal:AbortSignal):Promise<ActiveBindingReadResult> {
  if (!activeBindingDraftEnabled()) return {kind:"terminal",reason:"disabled"};
  if(signal.aborted)return {kind:"retryable",reason:"aborted"};
  const query=new URLSearchParams({activeBinding:"1",roomId:scope.roomId,matchId:scope.matchId,
    startRevision:String(scope.startRevision),epochMs:String(scope.epochMs)});
  let response:Response;
  try{
    response=await fetch("/api/multiplayer/room?"+query.toString(),{method:"GET",credentials:"same-origin",cache:"no-store",signal});
  }catch(error){return classifyActiveBindingFetchFailure(error,signal)}
  return classifyActiveBindingResponse(response,scope,signal);
}

/** Pure reducer for future component integration. Pin is RAM-only. It can be
 * installed once from an authenticated read started on a previously verified
 * live socket BEFORE any observed loss. No automatic pin on rejoin. */
export type ActiveBindingPin = {scope:ActiveBindingScope; floor:number; lossObserved:boolean; generation:number; pin:ActiveBinding|null};
export function newKnownPlayingScope(scope:ActiveBindingScope,floor:number):ActiveBindingPin {
 return {scope,floor,lossObserved:false,generation:0,pin:null};
}
export function observePlayingLoss(state:ActiveBindingPin):ActiveBindingPin {
 return {...state,lossObserved:true,generation:state.generation+1};
}
export function acceptPreLossPin(state:ActiveBindingPin,startedGeneration:number,raw:unknown,currentScope:ActiveBindingScope,
  currentRevision:number,verifiedLiveSocket:boolean):ActiveBindingPin {
 if (state.lossObserved||state.pin||state.generation!==startedGeneration||!verifiedLiveSocket||!sameActiveScope(state.scope,currentScope)) return state;
 const pin=parseOwnActiveBinding(raw,state.scope,Math.max(state.floor,currentRevision));
 return pin?{...state,pin}:state;
}
/** Pre/post checks are exact own incarnation and nondecreasing revisions.
 * Call pre before replacing transport, then post while callbacks fenced.
 * This proves only server membership at the reads, not Realtime message identity. */
export function checkPlayingRecoveryRead(state:ActiveBindingPin,currentScope:ActiveBindingScope,
 currentRevision:number,raw:unknown,minimumRevision=1):ActiveBinding|null {
 if(!state.lossObserved||!state.pin||!sameActiveScope(state.scope,currentScope))return null;
 const own=parseOwnActiveBinding(raw,state.scope,Math.max(state.pin.roomRevision,state.floor,currentRevision,minimumRevision));
 return own?.incarnation===state.pin.incarnation?own:null;
}
