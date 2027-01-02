'use client';
import {memo,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type PointerEvent as ReactPointerEvent} from 'react';
import {pulseLayout,resolvePulseTouch,type PulsePrefs,type PulseLayout,type Rect,type Key,type Cluster} from '../settings/pulse-controls';
import styles from './PulseControls.module.css';
export type TouchMark={x:number;y:number;distance:number;nearest:Key|null;id:number};
const dirs=['up','left','right','down'] as const;
const rotations={up:0,left:270,right:90,down:180};
export type DockSize={w:number;h:number};
const rectStyle=(r:Rect,w:number,h:number):CSSProperties=>({left:`${100*r.x/w}%`,top:`${100*r.y/h}%`,width:`${100*r.width/w}%`,height:`${100*r.height/h}%`});
type Props={prefs:PulsePrefs;haloDpad?:boolean;disabled?:boolean;activeDirection?:string|null;spacePressed?:boolean;target?:string|null;onInput?:(key:Key,stamp:number,enteredAt:number)=>void;marks:TouchMark[];onMark?:(mark:TouchMark)=>void;preview?:boolean;practice?:boolean;onPracticeMiss?:()=>void;referenceSize?:DockSize;onResize?:(size:DockSize)=>void;edit?:{cluster:Cluster;onChange:(prefs:PulsePrefs)=>void;onSelect:(cluster:Cluster)=>void}};
// Physical key geometry is stable. Only the inner face and decoration animate.
function PulseControls({prefs,haloDpad,disabled,activeDirection,spacePressed,target,onInput,marks,onMark,preview,practice,onPracticeMiss,referenceSize,onResize,edit}:Props){
 const deck=useRef<HTMLDivElement>(null);const [size,setSize]=useState({w:390,h:214});const [effects,setEffects]=useState<Partial<Record<Key,number>>>({});
 // Live halo uses stable composited feedback. Clear any previous directional
 // effects before leaving this mode can expose them again. Preserve SPACE.
 const suppressDpadEffects=!!haloDpad&&!preview&&!practice&&!edit;
 useLayoutEffect(()=>{if(suppressDpadEffects)setEffects(old=>dirs.some(k=>old[k]!==undefined)?{space:old.space}:old)},[suppressDpadEffects]);
 const held=useRef(new Set<number>());const drag=useRef<{ptr:number;cluster:Cluster;x:number;y:number;edge:number;lift:number;layout:PulseLayout;prefs:PulsePrefs}|null>(null);const seq=useRef(0);
 const geometry=referenceSize??size;
 const layout=useMemo(()=>pulseLayout(geometry.w,geometry.h,prefs),[geometry.w,geometry.h,prefs]);
 useEffect(()=>{if(!practice||(deck.current?.clientWidth===size.w&&deck.current?.clientHeight===size.h))onResize?.(size)},[size,onResize,practice]);
 const layoutRef=useRef(layout);useLayoutEffect(()=>{layoutRef.current=layout},[layout]);
 useLayoutEffect(()=>{const el=deck.current;if(!el)return;const update=()=>{const w=el.clientWidth,h=el.clientHeight;if(w>0&&h>0)setSize(s=>s.w===w&&s.h===h?s:{w,h})};update(); if(typeof ResizeObserver==='undefined'){window.addEventListener('resize',update);return()=>window.removeEventListener('resize',update)}const observer=new ResizeObserver(update);observer.observe(el);return()=>observer.disconnect()},[]);
 useEffect(()=>{const release=(e:PointerEvent)=>{held.current.delete(e.pointerId);if(drag.current?.ptr===e.pointerId)drag.current=null};const clear=()=>{held.current.clear();drag.current=null};for(const kind of ['pointerup','pointercancel','lostpointercapture'] as const)window.addEventListener(kind,release,true);window.addEventListener('blur',clear);document.addEventListener('visibilitychange',clear);return()=>{for(const kind of ['pointerup','pointercancel','lostpointercapture'] as const)window.removeEventListener(kind,release,true);window.removeEventListener('blur',clear);document.removeEventListener('visibilitychange',clear);clear()}},[]);
 useEffect(()=>{if(disabled){held.current.clear();drag.current=null}},[disabled]);
 const coordinates=(e:ReactPointerEvent<HTMLDivElement>)=>{const box=e.currentTarget.getBoundingClientRect();return {x:(e.clientX-box.left)*geometry.w/Math.max(1,box.width),y:(e.clientY-box.top)*geometry.h/Math.max(1,box.height)}};
 const capture=(e:ReactPointerEvent<HTMLDivElement>)=>{try{e.currentTarget.setPointerCapture(e.pointerId)}catch{}};
 const down=(e:ReactPointerEvent<HTMLDivElement>)=>{const enteredAt=performance.now();if(disabled||e.button!==0||held.current.has(e.pointerId))return;const {x,y}=coordinates(e);const l=layoutRef.current;
  if(edit){if(drag.current)return;const inBox=(r:Rect)=>x>=r.x&&x<=r.x+r.width&&y>=r.y&&y<=r.y+r.height;const cluster=inBox(l.space)?'space':inBox(l.pad)?'pad':null;if(!cluster)return;e.preventDefault();edit.onSelect(cluster);drag.current={ptr:e.pointerId,cluster,x,y,edge:(cluster==='space')!==prefs.swap?l[cluster].x:geometry.w-l[cluster].x-l[cluster].width,lift:Math.max(0,Math.min(100,100*(geometry.h-l[cluster].y-l[cluster].height-8)/Math.max(1,geometry.h-l[cluster].height-14))),prefs,layout:l};capture(e);return}
  e.preventDefault();held.current.add(e.pointerId);capture(e);const result=resolvePulseTouch(x,y,l,geometry.w,geometry.h,prefs.assistRadius);
  if(result.key){onInput?.(result.key,e.timeStamp,enteredAt);const id=++seq.current;if(!suppressDpadEffects||result.key==='space')setEffects(old=>({...old,[result.key!]:id}));}
  else {if(practice)onPracticeMiss?.();if(prefs.marks&&result.nearest!==null)onMark?.({x:x/geometry.w,y:y/geometry.h,distance:result.distance,nearest:result.nearest,id:enteredAt + (++seq.current)*.000001})}
 };
 const move=(e:ReactPointerEvent<HTMLDivElement>)=>{const d=drag.current;if(!edit||!d||d.ptr!==e.pointerId)return;const {x,y}=coordinates(e);const c=d.cluster,r=d.layout[c];const edgeSign=(c==='space')!==d.prefs.swap?1:-1;const next={...d.prefs,priority:c,[c]:{...d.prefs[c],edge:Math.max(4,Math.min(95,d.edge+edgeSign*(x-d.x))),lift:Math.max(0,Math.min(100,d.lift-100*(y-d.y)/Math.max(1,geometry.h-r.height-14)))}};edit.onChange(next)};
 const renderKey=(key:Key,rect:Rect,parent:DockSize)=>{const pressed=key==='space'?spacePressed:activeDirection===key;return <button type="button" key={key} data-testid={preview||practice?undefined:`gameplay-${key}`} aria-label={key==='space'?'SPACE':key} tabIndex={edit?-1:0} disabled={disabled} className={`${styles.key} ${key==='space'?styles.space:''} ${pressed?styles.pushed:''} ${target===key?styles.target:''}`} style={rectStyle(rect,parent.w,parent.h)}>
  <span className={styles.face}>
   {key==='space'?<svg aria-hidden="true" viewBox="0 0 160 48"><g fill="currentColor" transform="translate(21 10) skewX(-10)" fillRule="evenodd"><path d="M21 2H5L1 6V14L4 17H15V20H0V26H17L22 21V14L19 11H8V8H21Z M25 2H43L47 6V16L43 20H32V26H25ZM32 8V14H40V8Z M47 26L55 2H67L74 26H66L65 22H56L55 26ZM58 16H63L61 8Z M97 2H80L76 6V22L80 26H97V20H83V8H97Z M100 2H120V8H107V11H119V17H107V20H120V26H100Z"/></g><g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.3" opacity=".9"><path d="M10 19L5 24L10 29 M150 19L155 24L150 29"/></g></svg>:<svg aria-hidden="true" viewBox="0 0 40 40"><path transform={`rotate(${rotations[key]} 20 20)`} d="M5 21 Q3 19 5 17L17 4Q20 1 23 4L35 17Q37 19 35 21L33 23Q31 25 29 23L24.5 18V34Q24.5 37 21.5 37H18.5Q15.5 37 15.5 34V18L11 23Q9 25 7 23Z" fill="currentColor"/></svg>}
   {(!suppressDpadEffects||key==='space')&&effects[key]!==undefined&&<i key={`flash-${effects[key]}`} className={styles.flash}/>}
  </span>{(!suppressDpadEffects||key==='space')&&effects[key]!==undefined&&<i key={`nova-${effects[key]}`} className={styles.nova}/>}
 </button>};
 const pad=layout.pad;const latest=marks[marks.length-1];
 // Let the portrait HUD reclaim only the unused upper dock. Keep the dock
 // dimensions, key coordinates, hit resolution and all persisted prefs intact.
 const reserve=Math.max(14,prefs.assistRadius+6,layout.d*.275+6,layout.space.height*.275+6);
 const hudRelease=Math.max(0,Math.floor(Math.min(48,layout.space.y-reserve,layout.pad.y-reserve)));
 const liveStyle={"--pulse-hud-release":`${hudRelease}px`} as CSSProperties;

 return <div ref={deck} role="group" aria-label="Phím điều khiển" className={`${styles.deck} ${practice?styles.practice:preview?styles.preview:'mobile-controls'} ${prefs.ice?styles.ice:''} ${edit?styles.editing:''}`} style={referenceSize?{aspectRatio:`${geometry.w}/${geometry.h}`, height:"auto"}:practice||preview?undefined:liveStyle} inert={disabled} onPointerDown={down} onPointerMove={move} onContextMenu={e=>e.preventDefault()}>
  {renderKey('space',layout.space,geometry)}
  <div className={`${styles.pad} ${edit?.cluster==='pad'?styles.selected:''}`} style={rectStyle(pad,geometry.w,geometry.h)}><div className={`${styles.hub} ${activeDirection?styles.on:''}`} aria-hidden="true"/>{dirs.map(k=>renderKey(k,{...layout.keys[k],x:layout.keys[k].x-pad.x,y:layout.keys[k].y-pad.y},{w:pad.width,h:pad.height}))}</div>
  {!preview&&prefs.marks&&latest&&<span key={`notice-${latest.id}`} className={styles.missToast} aria-hidden="true">Chạm hụt · {Math.max(1,Math.round(latest.distance))} px</span>}
  {prefs.marks && marks.map(m=><i key={m.id} aria-hidden="true" className={`${styles.missMark} ${edit?styles.retained:''}`} style={{left:`${m.x*100}%`,top:`${m.y*100}%`}}/>)}
 </div>
}

export default memo(PulseControls);
