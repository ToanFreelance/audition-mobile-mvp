"use client";
import {createContext,useCallback,useContext,useEffect,useMemo,useState,type ReactNode} from "react";
import EntryLoadingScreen from "./EntryLoadingScreen";
import {chooseLoadingArtwork,type LoadingArtworkVariant} from "../multiplayer/StageLaunchArtwork";
type View={artwork:LoadingArtworkVariant;confirmed:boolean;token:symbol};
type Port={active:boolean;begin:()=>void;confirm:()=>void;clear:()=>void};
const Context=createContext<Port|null>(null);
export function useRoomDepartureLoading(){return useContext(Context);}
export default function RoomDepartureLoadingProvider({children}:{children:ReactNode}){
 const [view,setView]=useState<View|null>(null);
 const [slow,setSlow]=useState<{token:symbol;confirmed:boolean}|null>(null);
 const begin=useCallback(()=>{const artwork=chooseLoadingArtwork(),token=Symbol();setView(previous=>previous??{artwork,confirmed:false,token});},[]);
 const confirm=useCallback(()=>setView(previous=>previous?{...previous,confirmed:true}:null),[]);
 const clear=useCallback(()=>{setView(null);setSlow(null);},[]);
 const token=view?.token,confirmed=view?.confirmed===true;
 useEffect(()=>{if(!token)return;const timer=window.setTimeout(()=>setSlow({token,confirmed}),12_000);return()=>window.clearTimeout(timer);},[token,confirmed]);
 const slowCurrent=!!token&&slow?.token===token&&slow.confirmed===confirmed;
 // Only uncover the existing, exact pending owner view; do not send or
 // retry Leave. A late positive receipt still follows the original ACK gate.
 const uncoverPending=()=>{if(token&&slowCurrent&&!confirmed)setView(previous=>previous?.token===token&&!previous.confirmed?null:previous);};
 const port=useMemo(()=>({active:view!==null,begin,confirm,clear}),[view!==null,begin,confirm,clear]);
 return <Context.Provider value={port}><div inert={view!==null} style={{display:"contents"}}>{children}</div>{view&&<EntryLoadingScreen phase="session" artwork={view.artwork} persistentDeparture departurePending={!view.confirmed} departureSlow={confirmed&&slowCurrent} pendingDepartureSlow={!confirmed&&slowCurrent} onPendingDepartureRecovery={uncoverPending}/>}</Context.Provider>;
}
