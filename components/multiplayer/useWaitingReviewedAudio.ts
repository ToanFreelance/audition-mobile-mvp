"use client";
import {useLayoutEffect,useRef,useState} from "react";
import type { MusicConfig } from "../../game/music-config";
import type { MatchManifest, ReviewedAudioIdentity,RoomState } from "../../multiplayer/types";
import { WAITING_REVIEWED_AUDIO_CLIENT_ENABLED } from "../../multiplayer/waiting-reviewed-audio-contract";
import { WaitingReviewedAudioLane,waitingAudioOwner,waitingAudioSelection,type WaitingAudioProof } from "../../multiplayer/waiting-reviewed-audio";

const lane=new WaitingReviewedAudioLane();
export function useWaitingReviewedAudio(input:{room:RoomState;proof:WaitingAudioProof|null;enabled:boolean;
 allowRetain:boolean;readWaiting:()=>WaitingAudioProof|null;readFrozen:()=>WaitingAudioProof|null}){
 const token=useRef({});
 const latest=useRef(input);
 latest.current=input;
 const last=useRef<{owner:string;roomId:string;songId:string;generation:number}|null>(null);
 const [interruption,setInterruption]=useState(0);
 const pageActive=useRef(true);
 const foreground=()=>pageActive.current&&document.visibilityState==="visible"&&navigator.onLine!==false;
 const proof=input.proof;
 const owner=proof?waitingAudioOwner(proof):null;
 const key=proof?waitingAudioSelection(proof):null;
 useLayoutEffect(()=>{
  if(!WAITING_REVIEWED_AUDIO_CLIENT_ENABLED)return;
  const invalidate=()=>{lane.invalidate(token.current);last.current=null;setInterruption(n=>n+1);};
  const hide=()=>{pageActive.current=false;invalidate();};
  const restore=()=>{pageActive.current=true;invalidate();};
  document.addEventListener("visibilitychange",invalidate);
  window.addEventListener("offline",invalidate);window.addEventListener("online",invalidate);
  window.addEventListener("pagehide",hide);window.addEventListener("pageshow",restore);
  return ()=>{
   lane.invalidate(token.current);last.current=null;
   document.removeEventListener("visibilitychange",invalidate);
   window.removeEventListener("offline",invalidate);window.removeEventListener("online",invalidate);
   window.removeEventListener("pagehide",hide);window.removeEventListener("pageshow",restore);
  };
 },[]);
 useLayoutEffect(()=>{
  if(!WAITING_REVIEWED_AUDIO_CLIENT_ENABLED)return;
  const prior=last.current;
  if(!input.allowRetain||!foreground()||prior&&(prior.roomId!==input.room.roomId||prior.songId!==input.room.selectedSongId||owner&&owner!==prior.owner)){
   lane.invalidate(token.current);last.current=null;
  }
  if(!input.allowRetain||!foreground())return;
  if(input.room.status!=="waiting"||!input.enabled||!proof){
   // Transient signed read/START: no new optional request and no pending
   // buffer. A completed receipt remains unusable until exact frozen proof.
   lane.pause(token.current);
   return;
  }
  if(input.room.matchStart!=null)return;
  last.current={owner:waitingAudioOwner(proof),roomId:proof.wire.roomId,songId:proof.songId,generation:proof.wire.generation};
  lane.begin(token.current,proof,()=>{
   const current=latest.current;
   return current.enabled&&current.allowRetain&&foreground()?current.readWaiting():null;
  });
  // READY/heartbeat and name revisions are not preparation ownership inputs.
 },[key,owner,input.room.roomId,input.room.selectedSongId,input.room.status,input.enabled,input.allowRetain,interruption]);
 return {
  pause:()=>lane.pause(token.current),
  take:(manifest:MatchManifest,music:MusicConfig,reviewed:ReviewedAudioIdentity,uniqueFresh:boolean)=>{
   if(!WAITING_REVIEWED_AUDIO_CLIENT_ENABLED||!latest.current.allowRetain||!foreground()){
    lane.invalidate(token.current);return null;
   }
   return lane.take(token.current,latest.current.readFrozen(),manifest,music,reviewed,uniqueFresh);
  },
 };
}
