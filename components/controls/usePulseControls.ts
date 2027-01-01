'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {gamePrefsStorage} from '../settings/game-prefs';
import {clearPulsePrefs,defaultPulsePrefs,normalizePulsePrefs,readPulsePrefs,writePulsePrefs,type PulsePrefs} from '../settings/pulse-controls';
import type {TouchMark,DockSize} from './PulseControls';
export function usePulseControls(){
 const [dockSize,setDockSizeState]=useState<DockSize>({w:390,h:214});const dockRef=useRef(dockSize);const [prefs,setPrefs]=useState(defaultPulsePrefs);const [marks,setMarks]=useState<TouchMark[]>([]);
 useEffect(()=>{setPrefs(readPulsePrefs(gamePrefsStorage()))},[]);
 const save=useCallback((value:PulsePrefs)=>{const safe=normalizePulsePrefs(value);setPrefs(safe);if(!safe.marks)setMarks([]);return writePulsePrefs(gamePrefsStorage(),safe)},[]);
 const reset=useCallback(()=>{setPrefs(defaultPulsePrefs());setMarks([]);return clearPulsePrefs(gamePrefsStorage())},[]);
 const mark=useCallback((value:TouchMark)=>setMarks(old=>[...old.slice(-5),value]),[]);
 const clearMarks=useCallback(()=>setMarks([]),[]);
 const setDockSize=useCallback((size:DockSize)=>{if(dockRef.current.w===size.w&&dockRef.current.h===size.h)return;dockRef.current=size;setDockSizeState(size);setMarks([])},[]);
 return {prefs,marks,save,reset,mark,clearMarks,dockSize,setDockSize};
}
