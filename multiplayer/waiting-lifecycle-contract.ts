// DM43 P1a draft: strict shared wire boundary. No account ID supplied by client.
type Base = { roomId: string };
export type WaitingRequest =
 | (Base & {action:"state"; incarnation:string|null})
 | (Base & {action:"heartbeat"|"leave"|"recover"; incarnation:string; revision:number; generation:number; version:number; requestId:string|null})
 | (Base & {action:"historical-receipt"; incarnation:string; matchId:string; generation:number; epochMs:number});
export type WaitingState = {ok:true; enrolled:false} | {ok:true;enrolled:true;lifecycle:"open"|"pending-host";incarnation:string;revision:number;generation:number;version:number};
export type WaitingReceipt = {ok:true;decision:"open"|"pending-host"|"closed"|"transferred"|"left"|"restored";revision:number;generation:number;version:number};
export type HistoricalReceipt = {ok:true;receipt:{roomId:string;actorParticipantId:string;incarnation:string;matchId:string;startRevision:number;epochMs:number;phase:"reported"|"returned";acceptedAtMs:number;reportRevision:number;returnedAtMs:number|null;returnRevision:number|null}};
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const keys=(v:Record<string,unknown>,expected:string[])=>Object.keys(v).length===expected.length&&expected.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const integer=(v:unknown,min:number,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const id=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const room=(v:unknown):v is string=>typeof v==="string"&&/^mvp-[A-Za-z0-9_-]{1,60}$/.test(v);
export function parseWaitingRequest(v:unknown):WaitingRequest|null {
 if(!obj(v)||!room(v.roomId))return null;
 if(v.action==="state"&&keys(v,["action","roomId","incarnation"])&&(v.incarnation===null||uuid(v.incarnation)))return v as WaitingRequest;
 if(!uuid(v.incarnation))return null;
 if(v.action==="historical-receipt"&&keys(v,["action","roomId","incarnation","matchId","generation","epochMs"])&&id(v.matchId)&&integer(v.generation,1,2147483647)&&integer(v.epochMs,1))return v as WaitingRequest;
 if((v.action==="heartbeat"||v.action==="leave"||v.action==="recover")&&keys(v,["action","roomId","incarnation","revision","generation","version","requestId"])&&integer(v.revision,1,2147483647)&&integer(v.generation,0,2147483647)&&integer(v.version,0)&&
 (v.action==="heartbeat"?v.requestId===null:typeof v.requestId==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(v.requestId)))return v as WaitingRequest;
 return null;
}
export function parseWaitingState(v:unknown,req:Extract<WaitingRequest,{action:"state"}>):WaitingState|null {
 if(!obj(v)||v.ok!==true)return null;
 if(v.enrolled===false&&keys(v,["ok","enrolled"])&&req.incarnation===null)return v as WaitingState;
 if(v.enrolled!==true||!keys(v,["ok","enrolled","lifecycle","incarnation","revision","generation","version"])||!uuid(v.incarnation)||
 (req.incarnation!==null&&req.incarnation!==v.incarnation)||!integer(v.revision,1,2147483647)||!integer(v.generation,0,2147483647)||!integer(v.version,0)||
 (v.lifecycle!=="open"&&v.lifecycle!=="pending-host")||(v.lifecycle==="pending-host"&&req.incarnation===null))return null;
 return v as WaitingState;
}
export function parseWaitingReceipt(v:unknown,req:Extract<WaitingRequest,{action:"heartbeat"|"leave"|"recover"}>):WaitingReceipt|null {
 if(!obj(v)||!keys(v,["ok","decision","revision","generation","version"])||v.ok!==true||v.generation!==req.generation||!integer(v.revision,1,2147483647)||!integer(v.version,0))return null;
 if(req.action==="heartbeat")return (v.decision==="open"||v.decision==="pending-host")&&v.revision===req.revision&&v.version===req.version?v as WaitingReceipt:null;
 if(v.version!==req.version+1)return null;
 if(req.action==="recover")return v.decision==="restored"&&v.revision===req.revision+1?v as WaitingReceipt:null;
 return ((v.decision==="closed"||v.decision==="pending-host")&&v.revision===req.revision)||((v.decision==="transferred"||v.decision==="left")&&v.revision===req.revision+1)?v as WaitingReceipt:null;
}
export function parseHistoricalReceipt(v:unknown,req:Extract<WaitingRequest,{action:"historical-receipt"}>,actor:string):HistoricalReceipt|null {
 if(!obj(v)||!keys(v,["ok","receipt"])||v.ok!==true||!obj(v.receipt))return null;
 const r=v.receipt;
 if(!keys(r,["roomId","actorParticipantId","incarnation","matchId","startRevision","epochMs","phase","acceptedAtMs","reportRevision","returnedAtMs","returnRevision"])||r.roomId!==req.roomId||r.actorParticipantId!==actor||r.incarnation!==req.incarnation||r.matchId!==req.matchId||r.startRevision!==req.generation||r.epochMs!==req.epochMs||!integer(r.acceptedAtMs,1)||!integer(r.reportRevision,1,2147483647))return null;
 if(r.phase==="reported"&&r.returnedAtMs===null&&r.returnRevision===null)return v as HistoricalReceipt;
 if(r.phase==="returned"&&integer(r.returnedAtMs,r.acceptedAtMs)&&integer(r.returnRevision,1,2147483647))return v as HistoricalReceipt;
 return null;
}
