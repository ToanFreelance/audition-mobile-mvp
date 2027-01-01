'use client';
import {useEffect,useState} from 'react';
import PulseControls,{type TouchMark,type DockSize} from './PulseControls';
import {defaultPulsePrefs,normalizePulsePrefs,pulseLayout,fitPulsePrefs,type PulsePrefs,type Cluster} from '../settings/pulse-controls';
import styles from './PulseSettings.module.css';
export type PulseSettingsBinding={prefs:PulsePrefs;marks:TouchMark[];dockSize:DockSize;save:(prefs:PulsePrefs)=>boolean;clearMarks:()=>void};
export default function PulseSettings({binding}:{binding:PulseSettingsBinding}){
 const [draft,setDraft]=useState(()=>normalizePulsePrefs(binding.prefs));const [cluster,setCluster]=useState<Cluster>('space');const [notice,setNotice]=useState('');
 useEffect(()=>setDraft(normalizePulsePrefs(binding.prefs)),[binding.prefs]);
 const change=(p:PulsePrefs)=>{setDraft(normalizePulsePrefs(p));setNotice('')};
 const layout=pulseLayout(binding.dockSize.w,binding.dockSize.h,draft);
 const slider=(field:'size'|'edge'|'lift',label:string,min:number,max:number)=>{const val=draft[cluster][field];return <label className={styles.row}><span>{label}</span><input type="range" min={min} max={max} step={1} value={val} aria-label={`${cluster==='space'?'SPACE':'D-pad'} ${label}`} onChange={e=>change({...draft,priority:cluster,[cluster]:{...draft[cluster],[field]:e.currentTarget.valueAsNumber}})}/><output>{field==='size'?(cluster==='space'?layout.space.width:layout.d):field==='edge'?Math.round((cluster==='space')!==draft.swap?layout[cluster].x:binding.dockSize.w-layout[cluster].x-layout[cluster].width):binding.dockSize.h-layout[cluster].y-layout[cluster].height} px</output></label>};
 return <section className={styles.panel} aria-label="Chỉnh nút">
  <div className={styles.heading}><strong>CHỈNH NÚT</strong><button type="button" onClick={()=>change({...draft,swap:!draft.swap})}>Đổi bên</button></div>
  <div className={styles.choices} role="group" aria-label="Chọn cụm phím">{(['space','pad'] as const).map(k=><button type="button" key={k} aria-pressed={cluster===k} onClick={()=>setCluster(k)}>{k==='space'?'SPACE':'D-pad'}</button>)}</div>
  {slider('size','Kích thước',65,180)}{slider('edge','Cách mép',4,95)}{slider('lift','Cách đáy',0,100)}
  {cluster==='pad'&&<label className={styles.row}><span>Giãn phím</span><input type="range" min={50} max={163} step={1} value={draft.pad.gap} aria-label="Giãn phím D-pad" onChange={e=>change({...draft,priority:'pad',pad:{...draft.pad,gap:e.currentTarget.valueAsNumber}})}/><output>{draft.pad.gap}%</output></label>}
  <div className={styles.row}><span>Kiểu phím</span><button type="button" onClick={()=>change({...draft,ice:!draft.ice})}>{draft.ice?'Pha lê':'Neon'}</button></div>
  <label className={styles.row}><span>Hỗ trợ chạm</span><input type="range" min={0} max={16} step={1} value={draft.assistRadius} aria-label="Hỗ trợ chạm" onChange={e=>change({...draft,assistRadius:e.currentTarget.valueAsNumber})}/><output>{draft.assistRadius?`${draft.assistRadius} px`:'Tắt'}</output></label>
  <div className={styles.row}><span>Dấu chạm hụt</span><button type="button" onClick={binding.clearMarks}>Xóa dấu</button><button type="button" aria-pressed={draft.marks} onClick={()=>change({...draft,marks:!draft.marks})}>{draft.marks?'Bật':'Tắt'}</button></div>
  <PulseControls preview referenceSize={binding.dockSize} prefs={draft} marks={binding.marks} edit={{cluster,onChange:change,onSelect:setCluster}}/>
  <p>{binding.marks.length>0&&draft.marks&&<><strong>Lần hụt gần nhất:</strong> cách {binding.marks[binding.marks.length-1].nearest==='space'?'SPACE':'D-pad'} {Math.max(1,Math.round(binding.marks[binding.marks.length-1].distance))} px.<br/></>}Kéo từng cụm hoặc dùng thanh chỉnh. Dấu cam là tối đa 6 lần chạm hụt gần nhất. Chạm chính giữa hai nút không tự đoán. Lưu trên trình duyệt này.</p>
  <div className={styles.actions}><button type="button" onClick={()=>change(defaultPulsePrefs())}>Mặc định</button><button type="button" onClick={()=>change(binding.prefs)}>Hủy</button><button type="button" className={styles.save} onClick={()=>setNotice(binding.save(fitPulsePrefs(binding.dockSize.w,binding.dockSize.h,draft))?'Đã lưu trên trình duyệt này.':'Đã áp dụng cho lượt này; không thể lưu trình duyệt.')}>Lưu</button></div><small role="status">{notice}</small>
 </section>
}
