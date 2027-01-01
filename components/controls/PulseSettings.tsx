'use client';
import {useCallback,useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type KeyboardEvent} from 'react';
import PulseControls,{type TouchMark,type DockSize} from './PulseControls';
import {defaultPulsePrefs,normalizePulsePrefs,pulseLayout,fitPulsePrefs,type PulsePrefs,type Cluster,type Key} from '../settings/pulse-controls';
import styles from './PulseSettings.module.css';
import PulsePracticeScene,{usePulsePractice} from './PulsePracticeScene';
export type PulseSettingsBinding={prefs:PulsePrefs;marks:TouchMark[];dockSize:DockSize;save:(prefs:PulsePrefs)=>boolean;clearMarks:()=>void};
type DashboardPractice={onResize:(size:DockSize)=>void;onMark:(mark:TouchMark)=>void;editing:boolean;setEditing:(editing:boolean)=>void;onClose:()=>void};
export default function PulseSettings({binding,dashboard}:{binding:PulseSettingsBinding;dashboard?:DashboardPractice}){
 const [draft,setDraft]=useState(()=>normalizePulsePrefs(binding.prefs));const [cluster,setCluster]=useState<Cluster>('space');const [notice,setNotice]=useState('');
 useEffect(()=>setDraft(normalizePulsePrefs(binding.prefs)),[binding.prefs]);
 const editing=dashboard?.editing??false, inDashboard=!!dashboard;
 const [measured,setMeasured]=useState(false);const [pressed,setPressed]=useState<Key|null>(null);
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const editRef=useRef<HTMLButtonElement>(null),editorRef=useRef<HTMLDivElement>(null),wasEditing=useRef(false);
 const practice=usePulsePractice();
 useEffect(()=>()=>{if(timer.current!==null)clearTimeout(timer.current)},[]);
 useEffect(()=>{if(!inDashboard||!notice)return;const t=setTimeout(()=>setNotice(""),2100);return()=>clearTimeout(t)},[inDashboard,notice]);
 useLayoutEffect(()=>{if(!inDashboard)return;if(editing)editorRef.current?.querySelector<HTMLButtonElement>('[aria-label="Chọn cụm phím"] button')?.focus({preventScroll:true});else if(wasEditing.current)editRef.current?.focus({preventScroll:true});wasEditing.current=editing},[editing,inDashboard]);
 const measureDock=dashboard?.onResize;
 const onPracticeResize=useCallback((size:DockSize)=>{measureDock?.(size);setMeasured(true)},[measureDock]);
 const tryKey=(key:Key)=>{practice.press(key);setPressed(key);if(timer.current!==null)clearTimeout(timer.current);timer.current=setTimeout(()=>setPressed(null),120)};
 const openEdit=()=>{setDraft(normalizePulsePrefs(binding.prefs));setCluster('space');setNotice('');setPressed(null);practice.pause();dashboard?.setEditing(true)};
 const cancelEdit=()=>{setDraft(normalizePulsePrefs(binding.prefs));setNotice('');dashboard?.setEditing(false)};
 const saveEdit=()=>{const ok=binding.save(fitPulsePrefs(binding.dockSize.w,binding.dockSize.h,draft));binding.clearMarks();setNotice(ok?'Đã lưu trên trình duyệt này.':'Đã áp dụng trong màn này; trình duyệt không cho lưu.');dashboard?.setEditing(false)};
 const practiceKeyboard=(e:KeyboardEvent<HTMLElement>)=>{
  if(editing||e.ctrlKey||e.metaKey||e.altKey)return;
  const map:Record<string,Key>={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down',Space:'space'};
  let key=map[e.code];
  if(e.code==='Enter'&&e.target instanceof HTMLButtonElement&&e.target.closest('[aria-label="Phím điều khiển"]')){
   const name=e.target.getAttribute('aria-label');if(name==='SPACE')key='space';else if(name==='left'||name==='right'||name==='up'||name==='down')key=name;
  }
  if(!key)return;
  if(key==='space'&&e.target instanceof HTMLButtonElement&&!e.target.closest('[aria-label="Phím điều khiển"]'))return;
  e.preventDefault();if(!e.repeat)tryKey(key);
 };
 const change=(p:PulsePrefs)=>{setDraft(normalizePulsePrefs(p));setNotice('')};
 const layout=pulseLayout(binding.dockSize.w,binding.dockSize.h,draft);
 const slider=(field:'size'|'edge'|'lift',label:string,min:number,max:number)=>{const val=draft[cluster][field];return <label className={styles.row}><span>{label}</span><input type="range" min={min} max={max} step={1} value={val} aria-label={`${cluster==='space'?'SPACE':'D-pad'} ${label}`} onChange={e=>change({...draft,priority:cluster,[cluster]:{...draft[cluster],[field]:e.currentTarget.valueAsNumber}})}/><output>{field==='size'?(cluster==='space'?layout.space.width:layout.d):field==='edge'?Math.round((cluster==='space')!==draft.swap?layout[cluster].x:binding.dockSize.w-layout[cluster].x-layout[cluster].width):binding.dockSize.h-layout[cluster].y-layout[cluster].height} px</output></label>};
 const actions=<><div className={styles.actions}><button type="button" onClick={()=>change(defaultPulsePrefs())}>Mặc định</button><button type="button" onClick={()=>change(binding.prefs)}>Hủy</button><button type="button" className={styles.save} disabled={!!dashboard&&!measured} onClick={()=>setNotice(binding.save(fitPulsePrefs(binding.dockSize.w,binding.dockSize.h,draft))?'Đã lưu trên trình duyệt này.':dashboard?'Đã áp dụng trong màn này; trình duyệt không cho lưu.':'Đã áp dụng cho lượt này; không thể lưu trình duyệt.')}>Lưu</button></div><small role="status">{notice}</small></>;
 const settings=<>
  {!dashboard&&<div className={styles.heading}><strong>CHỈNH NÚT</strong><button type="button" onClick={()=>change({...draft,swap:!draft.swap})}>Đổi bên</button></div>}
  <div className={styles.choices} role="group" aria-label="Chọn cụm phím">{(['space','pad'] as const).map(k=><button type="button" key={k} aria-pressed={cluster===k} onClick={()=>setCluster(k)}>{k==='space'?'SPACE':'D-pad'}</button>)}</div>
  {slider('size','Kích thước',65,180)}{slider('edge','Cách mép',4,95)}{slider('lift','Cách đáy',0,100)}
  {cluster==='pad'&&<label className={styles.row}><span>Giãn phím</span><input type="range" min={50} max={163} step={1} value={draft.pad.gap} aria-label="Giãn phím D-pad" onChange={e=>change({...draft,priority:'pad',pad:{...draft.pad,gap:e.currentTarget.valueAsNumber}})}/><output>{draft.pad.gap}%</output></label>}
  <div className={styles.row}><span>Kiểu phím</span><button type="button" onClick={()=>change({...draft,ice:!draft.ice})}>{draft.ice?'Pha lê':'Neon'}</button></div>
  <label className={styles.row}><span>Hỗ trợ chạm</span><input type="range" min={0} max={16} step={1} value={draft.assistRadius} aria-label="Hỗ trợ chạm" onChange={e=>change({...draft,assistRadius:e.currentTarget.valueAsNumber})}/><output>{draft.assistRadius?`${draft.assistRadius} px`:'Tắt'}</output></label>
  <div className={styles.row}><span>Dấu chạm hụt</span><button type="button" onClick={binding.clearMarks}>Xóa dấu</button><button type="button" aria-pressed={draft.marks} onClick={()=>change({...draft,marks:!draft.marks})}>{draft.marks?'Bật':'Tắt'}</button></div>
  {!dashboard&&<PulseControls preview referenceSize={binding.dockSize} prefs={draft} marks={binding.marks} edit={{cluster,onChange:change,onSelect:setCluster}}/>}
  <p>{binding.marks.length>0&&draft.marks&&<><strong>Lần hụt gần nhất:</strong> cách {binding.marks[binding.marks.length-1].nearest==='space'?'SPACE':'D-pad'} {Math.max(1,Math.round(binding.marks[binding.marks.length-1].distance))} px.<br/></>}{dashboard?'Kéo từng cụm để đặt vị trí. Lưu để trở lại phòng thử phím.':'Kéo từng cụm hoặc dùng thanh chỉnh.'} Dấu cam là tối đa 6 lần chạm hụt gần nhất. Chạm chính giữa hai nút không tự đoán. Lưu trên trình duyệt này.</p>
  {!dashboard&&actions}
 </>;
 if(!dashboard)return <section className={styles.panel} aria-label="Chỉnh nút">{settings}</section>;
 return <section className={styles.dashboardPanel} aria-label="Phòng thử phím Pulse" style={{'--live-dock':binding.dockSize.h+'px'} as CSSProperties} onKeyDown={practiceKeyboard}>
  <PulsePracticeScene state={practice.state} editing={editing} notice={notice} onEdit={openEdit} onClose={dashboard.onClose} editRef={editRef}/>
  {editing&&<div ref={editorRef} className={styles.dashboardEditor} aria-label="Chỉnh nút">
   <div className={styles.editorHeading}><h2>Chỉnh nút</h2><button type="button" onClick={()=>change({...draft,swap:!draft.swap})}>Đổi bên</button><button type="button" onClick={cancelEdit}>Hủy</button></div>
   <div className={styles.dashboardScroll}>{settings}</div>
   <div className={styles.dashboardActions}><div className={styles.actions}><button type="button" onClick={()=>change(defaultPulsePrefs())}>Mặc định</button><button className={styles.save} type="button" disabled={!measured} onClick={saveEdit}>Lưu</button></div></div>
  </div>}
  <PulseControls practice prefs={editing?draft:binding.prefs} marks={binding.marks} onResize={onPracticeResize}
    onInput={editing?undefined:tryKey} onPracticeMiss={editing?undefined:()=>setPressed(null)} onMark={editing?undefined:dashboard.onMark}
    activeDirection={pressed==='space'?null:pressed} spacePressed={pressed==='space'}
    edit={editing?{cluster,onChange:change,onSelect:setCluster}:undefined}/>
 </section>
}
