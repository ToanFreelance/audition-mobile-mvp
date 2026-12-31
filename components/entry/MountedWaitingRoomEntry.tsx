"use client";
import { useState,useEffect,useRef,useCallback } from "react";
import {useRouter} from "next/navigation";
import {useRoomDepartureLoading} from "./RoomDepartureLoadingProvider";
import type { RoomState } from "../../multiplayer/types";
import type { GateView } from "../../multiplayer/mounted-waiting-gate";
import { mountedUnavailableView } from "../../multiplayer/mounted-waiting-adapter";
import {createBrowserMountedDispatcher,type MountedPanelControlPort} from "../../multiplayer/mounted-waiting-dispatcher";
import type {WaitingRebindFence} from "../../multiplayer/mounted-persistent-stage";
import {isCanonicalRoomSnapshot} from "../../multiplayer/room-sync";
import {resolveWaitingRoomIdentity,roomAvatarMatchesSavedIdentity} from "./entry-room-identity";
import WaitingRoomPanel from "../multiplayer/WaitingRoomPanel";
import EntryLoadingScreen from "./EntryLoadingScreen";
import styles from "./MountedWaitingRoomEntry.module.css";

export default function MountedWaitingRoomEntry({roomId}:{roomId:string}){
 return <MountedWaitingRoomLifetime key={roomId} roomId={roomId}/>;
}
type MountedDispatcher=NonNullable<Awaited<ReturnType<typeof createBrowserMountedDispatcher<RoomState>>>>;
type ConfirmedDeparture={owner:MountedDispatcher;acknowledged:boolean};
function MountedWaitingRoomLifetime({roomId}:{roomId:string}){
 const router=useRouter();
 const departureLoading=useRoomDepartureLoading();
 const clearDepartureLoading=departureLoading?.clear;
 // While the first signed room check is pending, do not display a failure.
 const [view,setView]=useState<GateView<RoomState>>(()=>({kind:"checking"}));
 const latestViewKindRef=useRef<GateView<RoomState>["kind"]>("checking");
 const publishView=useCallback((next:GateView<RoomState>)=>{latestViewKindRef.current=next.kind;setView(next);},[]);
 const [departureNavigationFailed,setDepartureNavigationFailed]=useState(false);
 const departureIntentRef=useRef<ConfirmedDeparture|null>(null);
 const departureNavigatedRef=useRef<ConfirmedDeparture|null>(null);
 const [departureIntentVersion,bumpDepartureIntentVersion]=useState(0);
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
     latestViewKindRef.current="blocked";
     departureIntentRef.current=null;
     const own=assigned;assigned=null;
     if(dispatcherRef.current===own)dispatcherRef.current=null;
     own?.invalidate();
     if(showBlocked&&wasAlive)publishView({kind:"blocked"});
   };
   const detach=()=>{
     // Synchronous visibility/input detach before queued React cleanup.
     // Actual Waiting stage has no mounted transport/audio; renderer disposal
     // follows unmount. No claim of synchronous active audio recovery here.
     const root=mountedRootRef.current;if(root){root.hidden=true;root.inert=true;}
     if(alive)publishView({kind:"checking"});
   };
   const onPageHide=()=>{clearDepartureLoading?.();revoke(true);};
   window.addEventListener("pagehide",onPageHide);
   void createBrowserMountedDispatcher<RoomState>({
     roomId,active:()=>alive,rebindFence,
     onWaitingRebind:fence=>{
       // Dispatcher already synchronously revoked; only exact assigned Entry
       // can schedule the next lifetime. No retry loop or stored-pin mutation.
       if(!alive||!assigned||dispatcherRef.current!==assigned||fence.proof.roomId!==roomId
         ||fence.proof.version<=highestRebindVersion.current)return;
       highestRebindVersion.current=fence.proof.version;
       clearDepartureLoading?.();
       revoke(false);
       setLookupNotice("");
       publishView({kind:"checking"});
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
     publish:(next,diagnostic)=>{if(alive){if(next.kind!=="checking")initialViewPublished=true;if(next.kind==="active")setWaitingPaintEpoch(value=>value+1);publishView(next);if(diagnostic)setLookupNotice("Đã tìm thấy biên nhận cũ. Chưa xác minh trạng thái phòng hiện tại.");}},
   }).then(async dispatcher=>{
     if(!alive){dispatcher?.invalidate();return;}
     assigned=dispatcher;dispatcherRef.current=dispatcher;
     if(!dispatcher){publishView(mountedUnavailableView<RoomState>());return;}
     await dispatcher.refresh();
     // A completed initializer without a verified result must fail closed.
     if(alive&&!initialViewPublished)publishView(mountedUnavailableView<RoomState>());
   }).catch(()=>{if(alive)publishView({kind:"blocked"});});
   return()=>{window.removeEventListener("pagehide",onPageHide);revoke(false);};
 },[roomId,rebindFence,publishView,clearDepartureLoading]);
 // Keep the local explicit confirmation across normal Panel detach, but
 // revoke it on owner/lifetime invalidation. Neither an unknown historical
 // receipt, another actor's exit nor a terminal view alone grants navigation.
 const beginConfirmedDeparture=(owner:MountedDispatcher)=>{
   if(dispatcherRef.current!==owner||departureIntentRef.current
     ||(latestViewKindRef.current!=="active"&&latestViewKindRef.current!=="pending-host")
     ||document.visibilityState!=="visible"||navigator.onLine===false)return null;
   const intent:ConfirmedDeparture={owner,acknowledged:false};
   departureIntentRef.current=intent;
   departureLoading?.begin();
   return (accepted:boolean)=>{
     if(departureIntentRef.current!==intent||dispatcherRef.current!==owner)return;
     if(!accepted||(latestViewKindRef.current!=="left"&&latestViewKindRef.current!=="closed")){
       departureIntentRef.current=null;
       departureLoading?.clear();
     }else{intent.acknowledged=true;departureLoading?.confirm();}
     bumpDepartureIntentVersion(value=>value+1);
   };
 };
 const markPanelWaitingLeave=(port:MountedPanelControlPort<RoomState>)=>{
   const owner=dispatcherRef.current;
   return owner&&owner.panelControl===port&&latestViewKindRef.current==="active"?beginConfirmedDeparture(owner):null;
 };
 // After the exact local terminal acknowledgement, navigate once. The
 // /rooms layout keeps the same loading overlay until the lobby is ready.
 useEffect(()=>{
   const kind=view.kind,departure=departureIntentRef.current;
   if((kind!=="left"&&kind!=="closed")||!departure?.acknowledged
     ||dispatcherRef.current!==departure.owner||latestViewKindRef.current!==kind
     ||departureNavigatedRef.current===departure)return;
   departureNavigatedRef.current=departure;
   setDepartureNavigationFailed(false);
   try{if(departureLoading)router.replace("/rooms");else window.location.replace("/rooms");}
   catch{clearDepartureLoading?.();setDepartureNavigationFailed(true);}
 },[view.kind,roomId,rebindFence,departureIntentVersion,router,clearDepartureLoading,departureLoading]);
 const act=(action:"leave"|"recover")=>{
   const dispatcher=dispatcherRef.current;if(!dispatcher)return;
   if(action==="leave"){
     if(latestViewKindRef.current!=="pending-host"||document.visibilityState!=="visible"||navigator.onLine===false
       ||!window.confirm("Bạn có muốn rời phòng?"))return;
     if(dispatcherRef.current!==dispatcher||latestViewKindRef.current!=="pending-host")return;
     const finish=beginConfirmedDeparture(dispatcher);if(!finish)return;
     void dispatcher.explicit(action,crypto.randomUUID()).then(finish,()=>finish(false));
     return;
   }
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
     <WaitingRoomPanel mountedLifecycleRequested mountedControl={port} onMountedWaitingLeaveConfirmed={markPanelWaitingLeave} visualPreset="sketch"/>
     {persistent&&view.kind==="unknown"&&<aside role="status">Chưa xác nhận kết quả. <button onClick={()=>void dispatcherRef.current?.reconcileUnknown()}>Kiểm tra biên nhận cũ</button>{lookupNotice&&<p>{lookupNotice}</p>}</aside>}
   </div>;
 // A confirmed local leave may detach the Panel before its terminal receipt
 // resolves. Keep that checking frame and the terminal transition in the same
 // lobby-loading composition as the destination. This is presentation only:
 // the effect above still requires the acknowledged exact owner and terminal
 // view before navigation; uncertainty/failure continues to expose recovery.
 const departure=departureIntentRef.current;
 if(departure&&departure.owner===dispatcherRef.current&&!departureNavigationFailed
    &&(view.kind==="checking"||view.kind==="left"||view.kind==="closed"))
   if(departureLoading?.active)return null;
   else if(!departureLoading)return <EntryLoadingScreen phase="session" mountedDeparture={view.kind} departurePending={!departure.acknowledged}/>;
 // Same geometry and status as the classifier; keep only actual mounted proof
 // and recovery actions authoritative. Nothing about the read lifecycle changes.
 if(view.kind==="checking"&&!departure)return <EntryLoadingScreen phase="room" mountedChecking lookupNotice={lookupNotice}/>;
 // Pending recovery-only, closed/unknown hidden. No auto writes.
 const heading=view.kind==="pending-host"?"CHỜ KHÔI PHỤC HOST":view.kind==="closed"?"PHÒNG ĐÃ ĐÓNG":
  view.kind==="left"?"ĐÃ RỜI PHÒNG":view.kind==="checking"?"ĐANG KIỂM TRA PHÒNG":"CHƯA THỂ MỞ PHÒNG";
 const departing=(view.kind==="left"||view.kind==="closed")&&departureIntentRef.current!==null
   &&departureIntentRef.current.owner===dispatcherRef.current;
 return <main className={styles.gate} data-testid="mounted-waiting-gate" data-gate-kind={view.kind}>
   <section className={styles.card} aria-labelledby="mounted-gate-heading">
     <div role="status" aria-live="polite" aria-atomic="true" className={styles.status}>
       <div className={styles.symbol} aria-hidden="true">{view.kind==="closed"||view.kind==="left"?"✓":"!"}</div>
       <h1 id="mounted-gate-heading">{heading}</h1>
       <p>{departing?"Đang chuyển về danh sách phòng…":"Không hiển thị trạng thái phòng cũ."}</p>
       {lookupNotice&&<p className={styles.notice}>{lookupNotice}</p>}
     </div>
     {(!departing||departureNavigationFailed)&&<div className={styles.actions}>
       {view.kind==="pending-host"&&<><button onClick={()=>act("recover")} type="button">Khôi phục Host</button><button onClick={()=>act("leave")} type="button">Rời phòng</button></>}
       {view.kind==="unknown"&&<button onClick={()=>void dispatcherRef.current?.reconcileUnknown()} type="button">Kiểm tra biên nhận cũ</button>}
       {(view.kind==="checking"||view.kind==="blocked"||view.kind==="active")&&<button onClick={()=>void dispatcherRef.current?.refresh()} type="button">Kiểm tra trạng thái phòng</button>}
       <a href="/rooms">← Quay lại sảnh phòng</a>
     </div>}
   </section>
 </main>;
}
