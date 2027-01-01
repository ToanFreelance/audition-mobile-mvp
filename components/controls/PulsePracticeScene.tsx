'use client';
import {useCallback,useEffect,useId,useRef,useState,memo,type CSSProperties,type RefObject} from 'react';
import type {Key} from '../settings/pulse-controls';
import styles from './PulsePracticeScene.module.css';

export const PRACTICE_SEQUENCES:ReadonlyArray<ReadonlyArray<Key>>=[
 ['left','up','right','down','space'],['down','left','right','up','space'],
 ['up','right','left','down','space'],['right','down','up','left','space']
];
const rotations={up:0,left:270,right:90,down:180};
const names:Record<Key,string>={up:'Lên',left:'Trái',right:'Phải',down:'Xuống',space:'SPACE'};
export type PracticeState={round:number;step:number;key:Key|null;serial:number;hint:string};
const initial:PracticeState={round:0,step:0,key:null,serial:0,hint:'Bấm thử theo mẫu'};
export function usePulsePractice(){
 const [state,setState]=useState(initial),current=useRef(initial);
 const timers=useRef<ReturnType<typeof setTimeout>[]>([]);
 const update=useCallback((v:PracticeState)=>{current.current=v;setState(v)},[]);
 const clear=useCallback(()=>{timers.current.forEach(clearTimeout);timers.current=[]},[]);
 useEffect(()=>clear,[clear]);
 const press=useCallback((key:Key)=>{
  clear();let {round,step,serial}=current.current;
  if(step===5){round++;step=0}
  const sequence=PRACTICE_SEQUENCES[round%PRACTICE_SEQUENCES.length];
  const correct=sequence[step]===key;step=correct?step+1:key===sequence[0]?1:0;
  const hint=step===5?'Đủ nhịp!':!correct?'Thử lại từ đầu nhé':step===4?'Chạm SPACE để kết thúc':'Bấm thử theo mẫu';
  update({round,step,key,serial:serial+1,hint});
  timers.current.push(setTimeout(()=>update({...current.current,key:null}),750));
  if(step===5)timers.current.push(setTimeout(()=>update({...current.current,round:round+1,step:0,key:null,hint:initial.hint}),940));
  else if(!correct)timers.current.push(setTimeout(()=>update({...current.current,hint:initial.hint}),900));
 },[clear,update]);
 const pause=useCallback(()=>{clear();const v=current.current;update({...v,round:v.round+Number(v.step===5),step:v.step===5?0:v.step,key:null,hint:initial.hint})},[clear,update]);
 return {state,press,pause};
}
function arrow(k:Exclude<Key,'space'>){
 return <svg aria-hidden="true" viewBox="0 0 40 40"><path transform={'rotate('+rotations[k]+' 20 20)'} d="M5 21 Q3 19 5 17L17 4Q20 1 23 4L35 17Q37 19 35 21L33 23Q31 25 29 23L24.5 18V34Q24.5 37 21.5 37H18.5Q15.5 37 15.5 34V18L11 23Q9 25 7 23Z" fill="currentColor"/></svg>;
}
function makeDecor(){
 let seed=350;const rnd=()=>{seed=seed*16807%2147483647;return seed/2147483647};
 const stars=Array.from({length:86},()=>({left:rnd()*100+'%',top:rnd()*98+'%',opacity:rnd()*.8+.12,transform:'scale('+(rnd()*1.2+.4)+')'}));
 const bars=Array.from({length:48},(_,i)=>(9+rnd()*74)*(Math.abs(i-23.5)/24*.84+.22));
 return {stars,bars};
}
const decor=makeDecor();
const World=memo(function World(){return <div className={styles.world}><div className={styles.stars}>{decor.stars.map((s,i)=><i key={i} style={s}/>)}</div><div className={styles.floor}/></div>});
export default function PulsePracticeScene({state,editing,notice,onEdit,onClose,editRef}:{state:PracticeState;editing:boolean;notice:string;onEdit:()=>void;onClose:()=>void;editRef:RefObject<HTMLButtonElement|null>}){
 const id=useId(),metal=id+'metal',swoop=id+'swoop';
 const sequence=PRACTICE_SEQUENCES[state.round%PRACTICE_SEQUENCES.length],won=state.step===5,burst=state.key!==null;
 return <div className={styles.scene} aria-label="DanceUp · Phòng thử phím"><div className={styles.safe}>
  <World/>
  {!editing&&<>
   <header className={styles.header}><div className={styles.brand}><button type="button" className={styles.close} aria-label="Đóng menu Dashboard" onClick={onClose}>‹</button><div className={styles.word} aria-label="DanceUp"><span>DANCE</span><b>UP</b></div></div>
    <button ref={editRef} type="button" className={styles.edit} aria-expanded="false" onClick={onEdit}><svg width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M2 5h3m5 0h8M2 15h8m5 0h3"/><circle cx="7.5" cy="5" r="2.5"/><circle cx="12.5" cy="15" r="2.5"/></svg>Chỉnh nút</button></header>
   <div className={styles.stage} aria-hidden="true">
    <div className={styles.lights}><i className={styles.beam}/><i className={styles.beam+' '+styles.r}/><div className={styles.spectrum}>{decor.bars.map((h,i)=><i key={i} className={burst?(state.serial%2?styles.barBurstA:styles.barBurstB):undefined} style={{height:h+'%','--base-height':h+'%','--burst-height':Math.min(100,h*(1.3+((i+state.serial)%7)/7))+'%'} as CSSProperties}/>)}</div></div>
    <div className={styles.disco} style={{'--tone':state.key==='space'?'#ff4fff':'#54eaff'} as CSSProperties}>
     <div key={'vinyl-'+state.serial} className={styles.vinyl+(burst?' '+styles.vinylBurst:'')}/>
     <svg className={styles.orbit} viewBox="0 0 400 400" fill="none">
      <defs><linearGradient id={swoop}><stop stopColor="#ff64da"/><stop offset=".46" stopColor="#e7caff"/><stop offset="1" stopColor="#4cfdff"/></linearGradient></defs>
      <g transform="rotate(-20 200 200)" stroke={'url(#'+swoop+')'}><path d="M64 149C-100 234 273 313 382 208Q415 182 341 153" strokeWidth="1.5" opacity=".84"/><path d="M81 160C-179 281 591 259 324 154" strokeWidth="3" opacity=".7" style={{filter:'blur(4px)'}}/><path d="M81 160C-179 281 591 259 324 154" strokeWidth="2"/><circle cx="360" cy="212" r="5" fill="white"/><circle cx="29" cy="180" r="3" fill="#ffe4ff"/></g>
      <g stroke={'url(#'+swoop+')'} strokeLinecap="round" strokeWidth="3"><path d="M100 103Q159 44 241 67 M352 218Q347 271 308 306 M53 201Q52 157 87 116"/><path d="M314 100L319 105M327 114L331 119 M82 287L89 295M97 304L108 313"/></g>
      <path d="M95 271A125 125 0 0 0 245 318 M248 316L253 314" stroke="white" opacity=".75" strokeWidth="2"/>
     </svg>
     <div key={'song-'+state.serial} className={styles.song+(burst?' '+styles.songBurst:'')} style={{color:state.key==='space'?'#ff95ec':'#b5ffff'}}>
      {state.key==='space'?<b>SPACE</b>:state.key?arrow(state.key):<svg viewBox="0 0 100 100" fill={'url(#'+metal+')'} stroke="white" strokeWidth="1.9" strokeLinejoin="round"><defs><linearGradient id={metal} x2=".4" y2="1"><stop stopColor="#fff"/><stop offset=".29" stopColor="#bcfbff"/><stop offset=".43" stopColor="#78beff"/><stop offset=".47" stopColor="#f3f5ff"/><stop offset=".78" stopColor="#f89bff"/><stop offset="1" stopColor="#ed5afa"/></linearGradient></defs><g transform="rotate(7 50 50)"><path d="M28 27Q28 22 32 21L78 6Q84 4 84 10V64C84 83 52 90 52 72Q52 59 73 59V30L39 41V78C39 93 9 101 8 84Q7 71 28 70Z"/></g></svg>}
     </div>
    </div>
   </div>
   <section className={styles.practice} aria-label="Bấm thử theo mẫu"><div className={styles.hint} role="status">{state.hint}</div><div className={styles.chain+(won?' '+styles.chainWon:'')} aria-label={sequence.map(k=>names[k]).join(', ')}>{sequence.map((key,i)=><i key={i} data-step-state={i<state.step?'done':i===state.step?'next':'pending'} className={i<state.step?styles.done:i===state.step?styles.next:undefined} aria-label={names[key]} aria-current={i===state.step?'step':undefined}>{key==='space'?'SPACE':arrow(key)}</i>)}</div></section>
   {notice&&<div className={styles.notice} role="status">{notice}</div>}
  </>}
 </div></div>;
}
