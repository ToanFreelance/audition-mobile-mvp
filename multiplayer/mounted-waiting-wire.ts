// Signed DM43 mounted wire candidate coordinated with sole server writer.
// No actor/session identifier is supplied by the client.
import {parseWaitingRequest,parseWaitingReceipt,parseWaitingState,type WaitingRequest,type WaitingReceipt,type WaitingState} from "./waiting-lifecycle-contract";
type StateRequest=Extract<WaitingRequest,{action:"state"}>;
export type OriginalAction=Extract<WaitingRequest,{action:"heartbeat"|"leave"|"recover"}>;
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
const keys=(x:Record<string,unknown>,ks:string[])=>Object.keys(x).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(x,k));
export const validSessionScope=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x);
export type SignedWaitingState={state:Extract<WaitingState,{enrolled:true}>;role:"host"|"guest";sessionScope:string};
export function parseSignedWaitingState(raw:unknown,req:StateRequest):SignedWaitingState|null{
 if(!req.incarnation||!obj(raw)||!keys(raw,["ok","enrolled","lifecycle","incarnation","revision","generation","version","role","sessionScope"])
 ||(raw.role!=="host"&&raw.role!=="guest")||!validSessionScope(raw.sessionScope))return null;
 const {role,sessionScope,...base}=raw;
 const state=parseWaitingState(base,req);
 return state?.enrolled?{state,role,sessionScope}:null;
}
export function parseSignedOriginalReceipt(raw:unknown,original:OriginalAction,scope:string):WaitingReceipt|null{
 if(!obj(raw)||!keys(raw,["ok","decision","revision","generation","version","sessionScope"])
  ||!validSessionScope(scope)||raw.sessionScope!==scope)return null;
 const {sessionScope,...base}=raw;return parseWaitingReceipt(base,original);
}
export type OriginalReconcileRequest={mode:"reconcile";original:OriginalAction};
export function makeOriginalReconcileRequest(original:OriginalAction):OriginalReconcileRequest|null{
 const parsed=parseWaitingRequest(original);
 return parsed&&(parsed.action==="leave"||parsed.action==="recover")?{mode:"reconcile",original:parsed}:null;
}
export function parseSignedReconcileReceipt(raw:unknown,original:OriginalAction,scope:string):{disposition:"active"|"historical";receipt:WaitingReceipt}|null{
 if(!obj(raw)||!keys(raw,["ok","disposition","receipt","sessionScope"])||raw.ok!==true
  ||(raw.disposition!=="active"&&raw.disposition!=="historical")||!validSessionScope(scope)||raw.sessionScope!==scope)return null;
 const receipt=parseWaitingReceipt(raw.receipt,original);return receipt?{disposition:raw.disposition,receipt}:null;
}
