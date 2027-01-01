'use client';
import {useLayoutEffect,useMemo,useRef,type RefObject} from 'react';
import PulseSettings from '../controls/PulseSettings';
import {usePulseControls} from '../controls/usePulseControls';
import styles from './DashboardPulseMenu.module.css';

export default function DashboardPulseMenu({onClose,returnFocusRef}:{onClose:()=>void;returnFocusRef:RefObject<HTMLButtonElement|null>}){
 const dialogRef=useRef<HTMLDialogElement>(null);
 const pulse=usePulseControls();
 const dashboard=useMemo(()=>({onResize:pulse.setDockSize,onMark:pulse.mark}),[pulse.setDockSize,pulse.mark]);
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
  onCancel={e=>{e.preventDefault();onClose()}}>
  <header className={styles.header}><div><small>MENU · CÀI ĐẶT</small><h1 id="dashboard-pulse-title">Phím điều khiển</h1></div>
   <button type="button" aria-label="Đóng menu Dashboard" onClick={onClose}>×</button></header>
  <PulseSettings binding={pulse} dashboard={dashboard}/>
 </dialog>
}
