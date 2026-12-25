import type {ActiveAdmissionProof} from "./mounted-active-wire";
/** LOCAL only. SQL eligibility/marker, signed mount poll, and release gates
 * must be approved before activation. No public GET/Presence/ACK authority. */
export const P2_ELIGIBILITY_HEARTBEAT_RELEASED=true as boolean;
export type EligibilityHeartbeatWire=Readonly<{
 action:"mounted-eligibility-heartbeat";roomId:string;incarnation:string;entryOperationId:string;sessionScope:string;
 role:"host"|"guest";revision:number;generation:number;version:number;matchId:string;epochMs:number|null;
}>;
type Owner=Readonly<{roomId:string;incarnation:string;entryOperationId:string;sessionScope:string;role:"host"|"guest";version:number}>;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const exact=(v:Record<string,unknown>,ks:readonly string[])=>Object.keys(v).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const int=(v:unknown,min:number,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const keys=["action","roomId","incarnation","entryOperationId","sessionScope","role","revision","generation","version","matchId","epochMs"] as const;
export function parseEligibilityHeartbeat(raw:unknown):EligibilityHeartbeatWire|null{
 if(!obj(raw)||!exact(raw,keys)||raw.action!=="mounted-eligibility-heartbeat"||typeof raw.roomId!=="string"||!/^mvp-[A-Za-z0-9_-]{1,60}$/.test(raw.roomId)
   ||!uuid(raw.incarnation)||!uuid(raw.entryOperationId)||!uuid(raw.matchId)||typeof raw.sessionScope!=="string"||!/^[a-f0-9]{64}$/.test(raw.sessionScope)
   ||(raw.role!=="host"&&raw.role!=="guest")||!int(raw.revision,1,2147483647)||!int(raw.generation,1,2147483647)||!int(raw.version,0,2147483647)
   ||(raw.epochMs!==null&&!int(raw.epochMs,1)))return null;
 return Object.freeze({action:"mounted-eligibility-heartbeat",roomId:raw.roomId,incarnation:raw.incarnation,entryOperationId:raw.entryOperationId,sessionScope:raw.sessionScope,
   role:raw.role,revision:raw.revision,generation:raw.generation,version:raw.version,matchId:raw.matchId,epochMs:raw.epochMs});
}
/** Future caller must hold an independently verified current signed proof
 * from its own mounted owner. No snapshot inference, timer, or network here. */
function buildHeartbeatCore(owner:Owner,proof:ActiveAdmissionProof):EligibilityHeartbeatWire|null{
 if(!owner||!proof||owner.roomId!==proof.roomId||owner.incarnation!==proof.incarnation||owner.entryOperationId!==proof.entryOperationId
   ||owner.sessionScope!==proof.sessionScope||owner.role!==proof.role||owner.version!==proof.version
   ||!proof.match||proof.match.startRevision!==proof.generation
   ||(proof.phase==="preloading"?proof.match.epochMs!==null:proof.phase==="countdown"||proof.phase==="playing"?proof.match.epochMs===null:true))return null;
 return parseEligibilityHeartbeat({action:"mounted-eligibility-heartbeat",roomId:proof.roomId,incarnation:proof.incarnation,entryOperationId:proof.entryOperationId,sessionScope:proof.sessionScope,
   role:proof.role,revision:proof.revision,generation:proof.generation,version:proof.version,matchId:proof.match.matchId,epochMs:proof.match.epochMs});
}
export function buildActiveEligibilityHeartbeat(owner:Owner,proof:ActiveAdmissionProof):EligibilityHeartbeatWire|null{
 return P2_ELIGIBILITY_HEARTBEAT_RELEASED?buildHeartbeatCore(owner,proof):null;
}
/** Server derives identity from authenticated account and signed scope; caller
 * cannot supply actor/session/time/mode. SQL rechecks exact room lock. */
export function eligibilityHeartbeatRPC(w:EligibilityHeartbeatWire,derived:{participantId:string;userId:string;sessionId:string;sessionScope:string}){
 if(!parseEligibilityHeartbeat(w)||!uuid(derived.userId)||!uuid(derived.sessionId)||derived.participantId!=="player-"+derived.userId||derived.sessionScope!==w.sessionScope)return null;
 return {p_room:w.roomId,p_actor:derived.participantId,p_user:derived.userId,p_session:derived.sessionId,p_inc:w.incarnation,p_entry:w.entryOperationId,
   p_role:w.role,p_revision:w.revision,p_generation:w.generation,p_version:w.version,p_match:w.matchId,p_epoch:w.epochMs,p_mode:"refresh" as const};
}
/** Authenticated WAITING terminal denial is a blocked owner, never a
 * fabricated closure. Generic transport/proxy 404s and unknown codes cannot
 * revoke; the server must echo this exact verified session scope. */
export function parseSignedWaitingPulseDenial(status:number,raw:unknown,expectedScope:string):"blocked"|null{
 if(!obj(raw)||!exact(raw,["ok","code","sessionScope"])||raw.ok!==false
   ||!/^[a-f0-9]{64}$/.test(expectedScope)||raw.sessionScope!==expectedScope)return null;
 return (status===404&&raw.code==="not-found")||(status===403&&(raw.code==="forbidden"||raw.code==="membership-required"))?"blocked":null;
}
export function parseHeartbeatDisposition(raw:unknown):"eligible"|"closed"|null{
 return obj(raw)&&exact(raw,["ok","disposition"])&&raw.ok===true&&(raw.disposition==="eligible"||raw.disposition==="closed")?raw.disposition:null;
}

/** Pure one-owner heartbeat scheduler. Only visible, exact current scope may
 * read a fresh signed proof and send. The caller owns current authority and
 * route. No retries, hidden-tab sends, or new timer on a phase transition. */
type PulsePorts<W>={
 enabled:()=>boolean;visible:()=>boolean;currentKey:()=>string|null;
 read:(key:string,signal:AbortSignal)=>Promise<W|null>;
 send:(wire:W,signal:AbortSignal)=>Promise<"eligible"|"closed"|"blocked"|null>;
 onClosed:()=>void;onBlocked:()=>void;
 interval:(callback:()=>void,ms:number)=>unknown;clear:(handle:unknown)=>void;
};
export function createEligibilityHeartbeatPulse<W>(ports:PulsePorts<W>){
 let timer:unknown=null,started=false,generation=0,pending:{controller:AbortController;generation:number}|null=null;
 const invalidateAttempt=()=>{generation++;pending?.controller.abort();};
 const current=(p:NonNullable<typeof pending>,key:string)=>started&&ports.enabled()&&ports.visible()&&!p.controller.signal.aborted&&pending===p&&p.generation===generation&&ports.currentKey()===key;
 async function tick(){
  if(!started||pending||!ports.enabled()||!ports.visible())return;
  const key=ports.currentKey();if(!key)return;
  const p={controller:new AbortController(),generation};pending=p;
  // A retired or hanging read cannot monopolize the next visible cadence.
  // The original read/send receives the same signal and every continuation
  // checks exact current ownership; even a non-cooperative port settles here.
  const cancelled=new Promise<void>(resolve=>p.controller.signal.addEventListener("abort",()=>resolve(),{once:true}));
  const deadline=setTimeout(()=>p.controller.abort(),12_000);
  const run=async()=>{
   const wire=await ports.read(key,p.controller.signal);
   if(!wire||!current(p,key))return;
   const result=await ports.send(wire,p.controller.signal);
   if((result==="closed"||result==="blocked")&&current(p,key)){stop();if(result==="closed")ports.onClosed();else ports.onBlocked();}
  };
  try{await Promise.race([run(),cancelled]);}
  catch{/* next ordinary visible cadence, never replay a stale owner */}
  finally{clearTimeout(deadline);if(pending===p)pending=null;}
 }
 function start(){if(started||!ports.enabled())return;started=true;timer=ports.interval(()=>void tick(),20_000);void tick();}
 function stop(){if(started){started=false;if(timer!==null)ports.clear(timer);timer=null;}invalidateAttempt();}
 return {start,stop,invalidateAttempt,tick};
}
