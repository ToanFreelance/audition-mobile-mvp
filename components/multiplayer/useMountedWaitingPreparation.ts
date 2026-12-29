"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { RoomState } from "../../multiplayer/types";
import { WaitingPreparationCoordinator, waitingPreparationFingerprint, type WaitingPreparationStatus,
  type WaitingPresentation } from "../../multiplayer/waiting-preparation-coordinator";
import { mountedWaitingPreparationTasks } from "./lobby-match-content";

const lane=new WaitingPreparationCoordinator();

export function useMountedWaitingPreparation(input:{
  room:RoomState; fence:string|null; generation:number|null; enabled:boolean;
  presentation:WaitingPresentation|null;
}) {
  const {room,fence,generation,enabled,presentation}=input;
  const owner=useRef({});
  const [status,setStatus]=useState<WaitingPreparationStatus|null>(null);
  const [interruption,setInterruption]=useState(0);
  const visible=useRef(false);
  const fingerprint=fence?waitingPreparationFingerprint(room,JSON.stringify([fence,generation])):null;
  const waiting=room.status==="waiting";
  const mode=presentation?.mode??null;
  const allActorsReady=Boolean(presentation?.allActorsReady && mode==="real-actor");
  const key=JSON.stringify([fingerprint,waiting,mode,allActorsReady,interruption]);

  useLayoutEffect(()=>{
    const update=()=>{
      visible.current=document.visibilityState==="visible" && navigator.onLine!==false;
      lane.cancel(owner.current);
      setInterruption(n=>n+1);
    };
    const restore=(event:PageTransitionEvent)=>{if(event.persisted)update();};
    const hide=()=>{visible.current=false;lane.cancel(owner.current);setInterruption(n=>n+1);};
    update();
    document.addEventListener("visibilitychange",update);
    window.addEventListener("offline",update);
    window.addEventListener("online",update);
    window.addEventListener("pagehide",hide);
    window.addEventListener("pageshow",restore);
    return ()=>{
      lane.cancel(owner.current);
      document.removeEventListener("visibilitychange",update);
      window.removeEventListener("offline",update);window.removeEventListener("online",update);
      window.removeEventListener("pagehide",hide);window.removeEventListener("pageshow",restore);
    };
  },[]);
  useLayoutEffect(()=>{
    // Observe actual selection even before first actor; A-B-A invalidates
    // stage-selection metadata, independently of immutable resource hints.
    if (fence && waiting) lane.observe(JSON.stringify([fence,generation,room.selectedStageId]));
    if (!enabled||!fence||!visible.current||!waiting||!mode) return;
    setStatus(null);
    return lane.begin({owner:owner.current,key,partial:!allActorsReady,
      tasks:stageGeneration=>mountedWaitingPreparationTasks(room,allActorsReady,stageGeneration),
      report:setStatus});
    // Canonical heartbeat/Ready revisions and display names are intentionally excluded.
    // The current room content is captured only for this prospective generation.
  },[key,enabled,fence]);
  return enabled&&waiting&&visible.current&&status?.key===key?status:null;
}
