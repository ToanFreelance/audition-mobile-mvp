'use client';
import {useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react';
import PulseSettings from '../controls/PulseSettings';
import {usePulseControls} from '../controls/usePulseControls';
import styles from './DashboardPulseMenu.module.css';

export default function DashboardPulseMenu({onClose,returnFocusRef}:{onClose:()=>void;returnFocusRef:RefObject<HTMLButtonElement|null>}){
 const dialogRef=useRef<HTMLDialogElement>(null);
 const pulse=usePulseControls();
 const [editing,setEditing]=useState(false);
 const dashboard=useMemo(()=>({onResize:pulse.setDockSize,onMark:pulse.mark,editing,setEditing,onClose}),[pulse.setDockSize,pulse.mark,editing,onClose]);
 useLayoutEffect(()=>{
  const dialog=dialogRef.current;if(!dialog)return;
  const trigger=returnFocusRef.current;
  dialog.showModal();
  return ()=>{
   if(dialog.open)dialog.close();
   queueMicrotask(()=>{if(!dialog.isConnected&&trigger?.isConnected&&!trigger.disabled&&document.activeElement===document.body)trigger.focus({preventScroll:true})});
  };
 },[returnFocusRef]);
 return <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="dashboard-pulse-title"
  onCancel={e=>{e.preventDefault();if(editing)setEditing(false);else onClose()}}>
  <h1 id="dashboard-pulse-title" className={styles.srOnly}>DanceUp · Phòng thử phím</h1>
  <PulseSettings binding={pulse} dashboard={dashboard}/>
 </dialog>
}
