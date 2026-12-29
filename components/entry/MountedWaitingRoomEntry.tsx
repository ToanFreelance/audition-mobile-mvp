"use client";
import { useState,useEffect,useRef } from "react";
import type { RoomState } from "../../multiplayer/types";
import type { GateView } from "../../multiplayer/mounted-waiting-gate";
import { mountedUnavailableView } from "../../multiplayer/mounted-waiting-adapter";
import {createBrowserMountedDispatcher} from "../../multiplayer/mounted-waiting-dispatcher";
import type {WaitingRebindFence} from "../../multiplayer/mounted-persistent-stage";
import {isCanonicalRoomSnapshot} from "../../multiplayer/room-sync";
import {resolveWaitingRoomIdentity,roomAvatarMatchesSavedIdentity} from "./entry-room-identity";
import WaitingRoomPanel from "../multiplayer/WaitingRoomPanel";
import styles from "./MountedWaitingRoomEntry.module.css";

export default function MountedWaitingRoomEntry({roomId}:{roomId:string}){
 return <MountedWaitingRoomLifetime key={roomId} roomId={roomId}/>;
}
function MountedWaitingRoomLifetime({roomId}:{roomId:string}){
 // While the first signed room check is pending, do not display a failure.
 const [view,setView]=useState<GateView<RoomState>>(()=>({kind:"checking"}));
 const [lookupNotice,setLookupNotice]=useState("");
 const [waitingPaintEpoch,setWaitingPaintEpoch]=useState(0);
 const [rebindFence,setRebindFence]=useState<WaitingRebindFence|undefined>();
 const highestRebindVersion=useRef(-1);
 const dispatcherRef=useRef<Awaited<ReturnType<typeof createBrowserMountedDispatcher<RoomState>>>>(null);
 const mountedRootRef=useRef<HTMLDivElement|null>(null);
 useEffect(()=>{
   let alive=true;
   let initialViewPublished=false;
   let assigned:Awaited<ReturnType<typeof createBrowserMountedDispatcher<RoomState>>>=null;
   // Revoke this exact initialization lifetime synchronously, including
   // pagehide while the async initializer has not assigned dispatcherRef.
   // A bfcache pageshow does not silently remount or restore old authority.
   const revoke=(showBlocked:boolean)=>{
     const wasAlive=alive;
     alive=false;
     const own=assigned;assigned=null;
     if(dispatcherRef.current===own)dispatcherRef.current=null;
     own?.invalidate();
     if(showBlocked&&wasAlive)setView({kind:"blocked"});
   };
   const detach=()=>{
     // Synchronous visibility/input detach before queued React cleanup.
     // Actual Waiting stage has no mounted transport/audio; renderer disposal
     // follows unmount. No claim of synchronous active audio recovery here.
     const root=mountedRootRef.current;if(root){root.hidden=true;root.inert=true;}
     if(alive)setView({kind:"checking"});
   };
   const onPageHide=()=>revoke(true);
   window.addEventListener("pagehide",onPageHide);
   void createBrowserMountedDispatcher<RoomState>({
     roomId,active:()=>alive,rebindFence,
     onWaitingRebind:fence=>{
       // Dispatcher already synchronously revoked; only exact assigned Entry
       // can schedule the next lifetime. No retry loop or stored-pin mutation.
       if(!alive||!assigned||dispatcherRef.current!==assigned||fence.proof.roomId!==roomId
         ||fence.proof.version<=highestRebindVersion.current)return;
       highestRebindVersion.current=fence.proof.version;
       revoke(false);
       setLookupNotice("");
       setView({kind:"checking"});
       setRebindFence(fence);
     },
     resolveIdentity:async()=>{
       const result=await resolveWaitingRoomIdentity();
       const identity=result.kind==="account"?result.identity:null;
       return identity?{actorId:identity.participantId,validateOwnSnapshot:snapshot=>{
         if(!isCanonicalRoomSnapshot(snapshot))return false;
         const member=snapshot.participants.find(p=>p.participantId===identity.participantId&&p.kind==="human");
         return !!member&&roomAvatarMatchesSavedIdentity(member,identity);
       }}:null;
     },
     detach,
     publish:(next,diagnostic)=>{if(alive){if(next.kind!=="checking")initialViewPublished=true;if(next.kind==="active")setWaitingPaintEpoch(value=>value+1);setView(next);if(diagnostic)setLookupNotice("Đã tìm thấy biên nhận cũ. Chưa xác minh trạng thái phòng hiện tại.");}},
   }).then(async dispatcher=>{
     if(!alive){dispatcher?.invalidate();return;}
     assigned=dispatcher;dispatcherRef.current=dispatcher;
     if(!dispatcher){setView(mountedUnavailableView<RoomState>());return;}
     await dispatcher.refresh();
     // A completed initializer without a verified result must fail closed.
     if(alive&&!initialViewPublished)setView(mountedUnavailableView<RoomState>());
   }).catch(()=>{if(alive)setView({kind:"blocked"});});
   return()=>{window.removeEventListener("pagehide",onPageHide);revoke(false);};
 },[roomId,rebindFence]);
 const act=(action:"leave"|"recover")=>{
   const dispatcher=dispatcherRef.current;if(!dispatcher)return;
   void dispatcher.explicit(action,crypto.randomUUID());
 };
 // Exact current verified WAITING owner renders the existing Panel UI under
 // explicit signed control adapter. No legacy socket/bootstrap/heartbeat or
 // active/preload/START until separately reviewed active control contract.
 const port=dispatcherRef.current?.panelControl;
 const persistent=port?.persistentRequested()===true;
 const current=persistent?port?.renderCurrent():port?.current();
 if(port&&current&&((persistent&&(view.kind==="active"||view.kind==="unknown"))||(view.kind==="active"&&current.snapshot===view.snapshot)))
   return <div key={persistent?current.snapshot.roomId+":persistent-owner:"+current.actorId+":"+current.role+":"+(rebindFence?.proof.version??"initial"):current.snapshot.roomId+":"+current.snapshot.revision+":"+current.role+":"+waitingPaintEpoch} ref={mountedRootRef}>
     <WaitingRoomPanel mountedLifecycleRequested mountedControl={port} visualPreset="sketch"/>
     {persistent&&view.kind==="unknown"&&<aside role="status">Chưa xác nhận kết quả. <button onClick={()=>void dispatcherRef.current?.reconcileUnknown()}>Kiểm tra biên nhận cũ</button>{lookupNotice&&<p>{lookupNotice}</p>}</aside>}
   </div>;
 // Pending recovery-only, closed/unknown hidden. No auto writes.
 const heading=view.kind==="pending-host"?"CHỜ KHÔI PHỤC HOST":view.kind==="closed"?"PHÒNG ĐÃ ĐÓNG":
  view.kind==="left"?"ĐÃ RỜI PHÒNG":view.kind==="checking"?"ĐANG XÁC MINH PHÒNG":"CHƯA THỂ MỞ PHÒNG";
 const verifying=view.kind==="checking";
 return <main className={styles.gate} data-testid="mounted-waiting-gate" data-gate-kind={view.kind}>
   <section className={styles.card} aria-labelledby="mounted-gate-heading">
     <div className={styles.brand} aria-hidden="true">DANCE<span>UP</span></div>
     <div className={styles.brandSub} aria-hidden="true">DANCE TOGETHER</div>
     <div role="status" aria-live="polite" aria-atomic="true" className={styles.status}>
       <div className={verifying?styles.spinner:styles.symbol} aria-hidden="true">{verifying?"":view.kind==="closed"||view.kind==="left"?"✓":"!"}</div>
       <h1 id="mounted-gate-heading">{heading}</h1>
       <p>{verifying?"Đang xác nhận thành viên và trạng thái phòng…":"Không hiển thị trạng thái phòng cũ."}</p>
       {lookupNotice&&<p className={styles.notice}>{lookupNotice}</p>}
     </div>
     <div className={styles.actions}>
       {view.kind==="pending-host"&&<><button onClick={()=>act("recover")} type="button">Khôi phục Host</button><button onClick={()=>act("leave")} type="button">Rời phòng</button></>}
       {view.kind==="unknown"&&<button onClick={()=>void dispatcherRef.current?.reconcileUnknown()} type="button">Kiểm tra biên nhận cũ</button>}
       <a href="/rooms">← Quay lại sảnh phòng</a>
     </div>
   </section>
 </main>;
}
