import "server-only";
import {createHmac} from "node:crypto";
import type {RoomActor} from "./room-actor-session";
import {verifiedAdmissionSession} from "./waiting-admission-server";
// Shared account authority adapter (Waiting/I29). Server-only raw IDs, opaque scope for client correlation.
// Not authentication or a bearer grant: caller must resolveRoomActor and SQL must verify live account/session.
export function verifiedWaitingSession(actor:RoomActor):{userId:string;sessionId:string;sessionScope:string}|null{
 const verified=verifiedAdmissionSession(actor);
 const secret=process.env.DANCEUP_SESSION_SCOPE_SECRET;
 if(!verified||!secret||Buffer.byteLength(secret,"utf8")<32)return null;
 const sessionScope=createHmac("sha256",secret).update("danceup-session-scope:v1\0"+verified.userId+"\0"+verified.sessionId,"utf8").digest("hex");
 return {...verified,sessionScope};
}
