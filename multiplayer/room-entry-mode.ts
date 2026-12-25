import type {RoomState} from "./types";
import {isCanonicalRoomSnapshot} from "./room-sync";
export type RoomEntryMode={ok:true;roomId:string;revision:number;controlMode:"legacy"|"mounted"};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export function parseRoomEntryMode(raw:unknown,roomId:string):RoomEntryMode|null{
 if(!object(raw)||Object.keys(raw).length!==4||!["ok","roomId","revision","controlMode"].every(k=>Object.prototype.hasOwnProperty.call(raw,k))
   ||raw.ok!==true||raw.roomId!==roomId||!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(roomId)||typeof raw.revision!=="number"||!Number.isSafeInteger(raw.revision)||raw.revision<1||raw.revision>2147483647
   ||(raw.controlMode!=="legacy"&&raw.controlMode!=="mounted"))return null;
 return raw as RoomEntryMode;
}
/** Read-only pair; mode is server-owned and immutable, revision is exact.
 * One bounded re-read only for a legitimate revision race. Never infer legacy
 * from a missing/unknown/hidden mode, storage failure or malformed response. */
export async function readRoomEntrySelection(roomId:string,signal?:AbortSignal):Promise<{mode:RoomEntryMode;snapshot:RoomState}|null>{
 const api="/api/multiplayer/room",query="roomId="+encodeURIComponent(roomId);
 if(!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(roomId))return null;
 const get=(url:string)=>fetch(url,{credentials:"same-origin",cache:"no-store",signal});
 let firstMode:RoomEntryMode["controlMode"]|null=null;
 try{for(let i=0;i<2;i++){
   if(signal?.aborted)return null;
   const modeResponse=await get(api+"?entryMode=1&"+query);
   if(!modeResponse.ok||signal?.aborted)return null;
   const mode=parseRoomEntryMode(await modeResponse.json(),roomId);if(!mode||firstMode!==null&&firstMode!==mode.controlMode)return null;
   firstMode=mode.controlMode;
   const snapshotResponse=await get(api+"?"+query);
   if(!snapshotResponse.ok||signal?.aborted)return null;
   const data:unknown=await snapshotResponse.json();
   if(!object(data)||data.ok!==true||!object(data.snapshot)||data.snapshot.roomId!==roomId||signal?.aborted)return null;
   const snapshot=data.snapshot as unknown as RoomState;if(!isCanonicalRoomSnapshot(snapshot))return null;
   if(data.snapshot.revision!==mode.revision)continue;
   return {mode,snapshot};
 }return null;}catch{return null;}
}
