// Coordinated local signed WAITING control contract. Active/preload/START
// explicitly unsupported until the full active stage fence is implemented.
type Operation="ready"|"song"|"stage"|"mode"|"open-slot"|"close-slot"|"kick";
export type MountedControlRequest={bossProtocol?:"boss-room-v1";action:"mounted-control";mode:"mutate"|"reconcile";roomId:string;incarnation:string;entryOperationId:string;sessionScope:string;revision:number;generation:number;version:number;role:"host"|"guest";requestId:string;operation:Operation;intent:Record<string,unknown>};
export type MountedControlReceipt={operation:Operation;requestId:string;revision:number;generation:number;version:number;role:"host"|"guest";incarnation:string};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
const keys=(x:Record<string,unknown>,ks:string[])=>Object.keys(x).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(x,k));
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const int32=(v:unknown,min:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=min&&v<=2147483647;
const id=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
export function controlIntent(payload:unknown):{operation:Operation;intent:Record<string,unknown>}|null{
 if(!object(payload))return null;
 switch(payload.action){
 case "ready":return typeof payload.ready==="boolean"?{operation:"ready",intent:{ready:payload.ready}}:null;
 case "song":return id(payload.songId)?{operation:"song",intent:{songId:payload.songId}}:null;
 case "stage":return id(payload.stageId)?{operation:"stage",intent:{stageId:payload.stageId}}:null;
 case "mode":return payload.modeId==="solo-easy-battle"?{operation:"mode",intent:{modeId:payload.modeId}}:null;
 case "open-slot":case "close-slot":return typeof payload.slotIndex==="number"&&Number.isInteger(payload.slotIndex)&&payload.slotIndex>=1&&payload.slotIndex<=5?{operation:payload.action,intent:{slotIndex:payload.slotIndex}}:null;
 case "kick":return id(payload.participantId)?{operation:"kick",intent:{participantId:payload.participantId}}:null;
 default:return null;
 }
}
export function makeMountedControlRequest(payload:Record<string,unknown>,fence:Omit<MountedControlRequest,"action"|"mode"|"operation"|"intent"|"requestId">,requestId:string):MountedControlRequest|null{
 if((Object.prototype.hasOwnProperty.call(fence,"bossProtocol")&&fence.bossProtocol!=="boss-room-v1")||!uuid(requestId)||!uuid(fence.incarnation)||!uuid(fence.entryOperationId)||!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(fence.roomId)||!/^[a-f0-9]{64}$/.test(fence.sessionScope)
 ||!int32(fence.revision,1)||!int32(fence.generation,0)||!Number.isSafeInteger(fence.version)||fence.version<0
 ||(fence.role!=="host"&&fence.role!=="guest")||payload.expectedRevision!==fence.revision)return null;
 const parsed=controlIntent(payload);if(!parsed||fence.bossProtocol&&parsed.operation==="mode")return null;
 if((parsed.operation==="ready")!==(fence.role==="guest"))return null;
 return {action:"mounted-control",mode:"mutate",...fence,requestId,...parsed};
}
export function parseMountedControlReceipt(raw:unknown,q:MountedControlRequest):{disposition:"active"|"historical";receipt:MountedControlReceipt}|null{
 if(!object(raw)||!keys(raw,["ok","disposition","receipt","sessionScope",...(q.bossProtocol?["bossProtocol"]:[])])||raw.bossProtocol!==q.bossProtocol||raw.ok!==true||raw.sessionScope!==q.sessionScope
 ||(raw.disposition!=="active"&&raw.disposition!=="historical")||!object(raw.receipt))return null;
 const r=raw.receipt;
 if(!keys(r,["operation","requestId","revision","generation","version","role","incarnation"])
 ||r.operation!==q.operation||r.requestId!==q.requestId||r.incarnation!==q.incarnation||r.role!==q.role
 ||!int32(r.revision,1)||(r.revision!==q.revision&&r.revision!==q.revision+1)||r.generation!==q.generation||r.version!==q.version)return null;
 return {disposition:raw.disposition,receipt:r as MountedControlReceipt};
}
