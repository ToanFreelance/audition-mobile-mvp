// Standalone LOCAL read-only original action lookup contract, no endpoint
// activation. A distinct request kind must never route to waiting_action_v1.
import {parseWaitingRequest,parseWaitingReceipt,type WaitingRequest,type WaitingReceipt} from "./waiting-lifecycle-contract";
type Original=Extract<WaitingRequest,{action:"heartbeat"|"leave"|"recover"}>;
export type OriginalWaitingActionLookup={mode:"reconcile";original:Original};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);

export function parseOriginalWaitingActionLookup(x:unknown):OriginalWaitingActionLookup|null{
 if(!object(x)||Object.keys(x).length!==2||x.mode!=="reconcile")return null;
 const request=parseWaitingRequest(x.original);
 if(!request||(request.action!=="leave"&&request.action!=="recover")||!request.requestId)return null;
 return {mode:"reconcile",original:request};
}
export function parseOriginalWaitingActionLookupReceipt(x:unknown,q:OriginalWaitingActionLookup):WaitingReceipt|null{
 // SAME existing receipt fields expected for original action. No new
 // snapshot, role, actor, session, peer data, or current active proof.
 const parsed=parseOriginalWaitingActionLookup(q);
 return parsed?parseWaitingReceipt(x,parsed.original):null;
}
/** The future signed server route must derive user/session/actor from verified
 * request and query the immutable original action receipt (exact room, actor,
 * prior inc, requestId, action, expected rev/gen/version, original session).
 * Missing or incompatible receipt/session is UNKNOWN/denied, never mutate.
 * The existing V3b receipt table lacks original action session binding and
 * admission V2 alone cannot prove the action was issued by that session.
 * This port is therefore hard disabled: no RPC, endpoint or mutation path.
 */
export const WAITING_ACTION_LOOKUP_RELEASED=false as const;
export function disabledOriginalWaitingActionLookup(_q:unknown){
 return {kind:"disabled" as const};
}

/** Explicit diagnostic reconciliation of the UNKNOWN original action only.
 * The result is historical proof for that action, never permission to mount,
 * clear a pin, alter lifecycle, retry the operation or accept a newer episode.
 * Caller supplies the exact retained request object and a synchronous current
 * owner guard from the coherent adapter (actual provider bridge still absent).
 * There is no write dispatcher and no default fetch/RPC implementation.
 */
export async function reconcileUnknownOriginalAction(
 pending:{state:"unknown"|"awaiting";original:Original},
 stillCurrent:()=>boolean,
 readOnly:(request:OriginalWaitingActionLookup)=>Promise<unknown>,
):Promise<{kind:"verified-original";receipt:WaitingReceipt}|{kind:"unknown"|"canceled"}>{
 if(pending.state!=="unknown"||!stillCurrent())return {kind:"canceled"};
 const original=pending.original;
 const q=parseOriginalWaitingActionLookup({mode:"reconcile",original});
 if(!q)return {kind:"canceled"};
 // Freeze exact original fields for read correlation; never mint new request.
 const request:OriginalWaitingActionLookup=Object.freeze({...q,original:Object.freeze({...q.original})});
 try{
  const result=await readOnly(request);
  const current=parseOriginalWaitingActionLookup({mode:"reconcile",original:pending.original});
  if(!stillCurrent()||pending.state!=="unknown"||pending.original!==original||!current||
    JSON.stringify(current.original)!==JSON.stringify(request.original))return {kind:"canceled"};
  const receipt=parseOriginalWaitingActionLookupReceipt(result,request);
  return receipt?{kind:"verified-original",receipt}:{kind:"unknown"};
 }catch{return stillCurrent()?{kind:"unknown"}:{kind:"canceled"};}
}
