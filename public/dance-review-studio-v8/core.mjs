export const VERSION = 'V8';
export const motionTab=m=>['Basic','Intermediate','Advanced'].includes(m.category)?'Dance':['Finish','Idle','Emote'].includes(m.category)?m.category:m.category==='Reaction'?'Emote':'Source';
export const BANK_DIGEST = 'da9b80552766325e95117ddd34589f7cd74b14c2ac82dc5aeed74dd4c4e608eb';
export const STATUSES = Object.freeze({'not-reviewed':'Not Reviewed',accepted:'Accepted','needs-refinement':'Needs Refinement',rejected:'Rejected'});
const OWN=(obj,key)=>Object.hasOwn(obj,key);
export const normalise=(s)=>s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
export function matching(motions, state, review, chosen) {
  const query=normalise(state.query.trim());
  return motions.filter(m => motionTab(m)===state.tab
    && (!state.group || state.tab!=='Dance' || m.category===state.group)
    && (!state.style || m.tags.includes(state.style))
    && (!state.only || chosen.has(m.id))
    && (!state.eligibleOnly || m.rehearsalEligible || m.role==='idle-loop'||m.role==='emote'||m.role==='reaction')
    && (!state.status || (state.status==='preliminary'
      ? m.preliminary && (!review[m.id]?.status || review[m.id].status==='not-reviewed')
      : (review[m.id]?.status || 'not-reviewed')===state.status))
    && (!query || normalise([m.id,m.title,m.category,m.style,...m.tags].join(' ')).includes(query)));
}
export function permutation(items, random=Math.random) {
  const copy=[...items];
  for(let i=copy.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[copy[i],copy[j]]=[copy[j],copy[i]];}
  return copy;
}
export const COUNTS=Object.freeze([1,2,3,4,5,6,6,6,6]);
export const REST_FINISH=4;
// Offline, single-cycle presentation fixture. Source: game/solo-easy.ts @ 1bd9bcaf.
// Slots allocated once. Manual SPACE chooses motion, never changes bar timings.
export const CUES=Object.freeze((()=>{
  const slots=[{level:0,marker:'Ready'}]; let hide=false;
  for(const [ix,count] of COUNTS.entries())for(let n=0;n<count;n++){
    const level=ix+1; const finish=level===9 && n===count-1;
    const marker=finish?'Finish':hide?'Rest':'Dance';
    slots.push({level,marker});
    hide=level>=6 && marker==='Dance';
  }
  for(let i=0;i<REST_FINISH;i++)slots.push({level:9,marker:'RestFinish'});
  return slots.map((s,i)=>Object.freeze({...s,turn:i,isCommand:s.marker==='Dance'||s.marker==='Finish'}));
})());
export const DEMO_CUES=Object.freeze([...CUES,Object.freeze({level:6,marker:'DanceNext',turn:44,isCommand:true}),Object.freeze({level:6,marker:'Rest',turn:45,isCommand:false})]);
export const DEMO_MISS_TURN=18;
export function cursor(seconds,bpm,cues=CUES) {
  const beats=Math.max(0,seconds*bpm/60);
  const slot=Math.min(cues.length-1,Math.floor(beats/4+1e-8));
  return { ...cues[slot],beat:Math.min(3,Math.floor(beats+1e-8)%4), total:cues.length-1 };
}
export function sample(clip,seconds) {
  const pos=Math.min(clip.frames-1,Math.max(0,seconds*clip.fps));
  const i=Math.floor(pos);const j=Math.min(i+1,clip.frames-1);const w=pos-i;
  const a=i*60,b=j*60;
  return Array.from({length:60},(_,k)=>(clip.data[a+k]*(1-w)+clip.data[b+k]*w)*.001);
}
export function smooth(p){return p*p*(3-2*p);}
export function blend(a,b,t,joints) {
  const f=smooth(Math.max(0,Math.min(1,t)));
  if(f===0)return a;if(f===1)return b;
  const out=a.map((v,i)=>v+(b[i]-v)*f);
  // Blend directions with interpolated limb lengths; collapsed vector falls back to the outgoing segment.
  for(let k=1;k<joints.length;k++){
    const h=k*3, p=joints[k].parent*3;
    const x=a[h]-a[p],y=a[h+1]-a[p+1],z=a[h+2]-a[p+2];
    const bx=b[h]-b[p],by=b[h+1]-b[p+1],bz=b[h+2]-b[p+2];
    const an=Math.hypot(x,y,z),bn=Math.hypot(bx,by,bz);
    const av=[x,y,z].map(v=>v/(an||1)),bv=[bx,by,bz].map(v=>v/(bn||1));
    const dot=Math.max(-1,Math.min(1,av.reduce((t,v,i)=>t+v*bv[i],0)));
    let vector;
    if(an<1e-7||bn<1e-7){vector=an>=bn?av:bv;}
    else if(dot>.99995){vector=av.map((v,i)=>v+(bv[i]-v)*f);}
    else{
      const angle=Math.acos(dot);
      let tangent=bv.map((v,i)=>v-dot*av[i]);
      if(Math.hypot(...tangent)<1e-7){
        const axis=[0,1,2].sort((i,j)=>Math.abs(av[i])-Math.abs(av[j]))[0];
        tangent=av.map((v,i)=>(i===axis?1:0)-av[axis]*v);
      }
      const n=Math.hypot(...tangent)||1;
      vector=av.map((v,i)=>v*Math.cos(angle*f)+tangent[i]/n*Math.sin(angle*f));
    }
    const length=Math.hypot(...vector)||1;
    for(let u=0;u<3;u++)out[h+u]=out[p+u]+vector[u]/length*(an+(bn-an)*f);
  }return out;
}
export function movingSample(clip,t,joints){
  if(t<=clip.duration) return sample(clip,t);
  if(clip.nativeLoop)return sample(clip,t%clip.duration);
  const fade=Math.min(.28,clip.duration*.18);
  const p=(t-clip.duration) % (clip.duration+fade);
  return p<fade?blend(sample(clip,clip.duration),sample(clip,0),p/fade,joints):sample(clip,p-fade);
}
// Keep complete, aligned native loops and reserve the authored exit before the next cue.
export function phasePlan(clip,seconds){
  if(!clip.recipe)return {fits:clip.duration<=seconds+1e-7,duration:clip.duration};
  const {entryFrames:e,loopFrames:l,exitFrames:x}=clip.recipe;
  const budget=Math.floor(Math.max(0,seconds)*clip.fps+1e-7);
  const cycles=Math.floor((budget-e-x)/l);
  return {fits:cycles>=1,cycles:Math.max(1,cycles),duration:(e+Math.max(1,cycles)*l+x)/clip.fps};
}
export function adaptFinish(clip,seconds){
  if(!clip.recipe)return clip;
  const {entryFrames:e,loopFrames:l,exitFrames:x,previewLoops:n}=clip.recipe;
  const plan=phasePlan(clip,seconds),cycles=plan.cycles;
  if(!plan.fits)return null;
  if(cycles===n)return clip;
  const frames=e+cycles*l+x+1, data=new Int16Array(frames*60), src=clip.data;
  data.set(src.subarray(0,e*60));
  const loop=src.subarray(e*60,(e+l)*60);
  for(let j=0;j<cycles;j++)data.set(loop,(e+j*l)*60);
  data.set(src.subarray((e+n*l)*60),(e+cycles*l)*60);
  return {...clip,frames,duration:(frames-1)/clip.fps,data};
}
export function finishWindow(cues,turn,bpm,at){
  const next=cues.slice(turn+1).find(c=>c.isCommand)?.turn??cues.length;
  return Math.max(0,next*240/bpm-at);
}
const tier=m=>({Basic:0,Intermediate:1,Advanced:2})[m.category]??1;
// Unused IDs win until the full selected pool has been visited. Within unused IDs,
// avoid the last family when possible, then prefer the level's closest tier.
export function shuffleBag(items,random=Math.random){
  let remaining=[],lastId,lastFamily;
  return level=>{
    if(!remaining.length)remaining=random?permutation(items,random):[...items];
    if(!remaining.length)return null;
    const target=level<=3?0:level<=5?1:2;
    const family=m=>m.family??m.id;
    const indices=remaining.map((m,i)=>i);
    const avoid=indices.filter(i=>remaining[i].id!==lastId&&family(remaining[i])!==lastFamily);
    const differentId=indices.filter(i=>remaining[i].id!==lastId);
    const choices=avoid.length?avoid:differentId.length?differentId:indices;
    // Don't strand a single family at the tail when a non-adjacent continuation is feasible.
    const counts=new Map();for(const m of remaining){const k=family(m);counts.set(k,(counts.get(k)??0)+1);}
    const n=remaining.length-1;
    const feasible=choices.filter(i=>{
      const picked=family(remaining[i]);
      for(const [k,count] of counts){
        const max=k===picked?Math.floor(n/2)+1:Math.ceil(n/2);
        if(count>max)return false;
      }
      return true;
    });
    const pool=feasible.length?feasible:choices;
    const i=pool.reduce((a,b)=>Math.abs(tier(remaining[b])-target)<Math.abs(tier(remaining[a])-target)?b:a);
    const [m]=remaining.splice(i,1);lastId=m.id;lastFamily=family(m);return m;
  };
}
const HEAD=['catalogueVersion','motionId','name','status','note','selected'];
const quote=(v)=>'"'+String(v).replaceAll('"','""')+'"';
const isFormula=v=>/^[\t\r\n']|^\s*[=+@-]/.test(v);
const sheetSafe=v=>isFormula(v)? "'"+v:v;
const sheetRead=v=>v.startsWith("'") && isFormula(v.slice(1)) ? v.slice(1):v;
export function reviewRows(bank,review,chosen){
  return bank.motions.map(m=>({catalogueVersion:VERSION,motionId:m.id,name:m.title,status:review[m.id]?.status||'not-reviewed',note:review[m.id]?.note||'',selected:chosen.has(m.id)}));
}
export function toCSV(rows){
  return '\ufeff'+[HEAD.map(quote).join(','),...rows.map(r=>HEAD.map(k=>quote(['note','name'].includes(k)?sheetSafe(r[k]):r[k])).join(','))].join('\r\n')+'\r\n';
}
function parseCSV(input){
  const rows=[];let row=[],field='',q=false,closed=false;
  const cell=()=>{row.push(field);field='';closed=false;};
  const line=()=>{cell();rows.push(row);row=[];};
  for(let i=0;i<input.length;i++){
    const c=input[i];
    if(q){if(c==='"'){if(input[i+1]==='"'){field+='"';i++;}else{q=false;closed=true;}}else{field+=c;}continue;}
    if(c===',')cell();
    else if(c==='\r'||c==='\n'){line();if(c==='\r'&&input[i+1]==='\n')i++;}
    else if(c==='"'&&!field&&!closed)q=true;
    else if(closed||c==='"')throw Error('CSV không hợp lệ.');
    else field+=c;
  }
  if(q)throw Error('CSV thiếu dấu ngoặc.');
  if(field||row.length||closed)line();
  if(rows.shift()?.join(',')!==HEAD.join(','))throw Error('CSV không đúng định dạng của Studio.');
  return rows.map(r=>{
    if(r.length!==HEAD.length||!['true','false'].includes(r[5]))throw Error('CSV có dòng không hợp lệ.');
    return Object.fromEntries(HEAD.map((k,i)=>[k,i===5?r[i]==='true':['note','name'].includes(k)?sheetRead(r[i]):r[i]]));
  });
}
export function parseReview(raw, filename, bank){
  if(raw.length>200_000)throw Error('File review quá lớn.');
  const clean=raw.replace(/^\ufeff/,'');
  const json=filename.toLowerCase().endsWith('.csv')?{get catalogueVersion(){return this.motions[0]?.catalogueVersion;},motions:parseCSV(clean)}:JSON.parse(clean);
  if(![VERSION,'V7','V6','V5-R4'].includes(json?.catalogueVersion)||!Array.isArray(json.motions)||!json.motions.length||json.motions.length>bank.motions.length)throw Error('Chỉ nhận review V8, V7, V6 hoặc V5-R4.');
  const ids=new Set(bank.motions.map(m=>m.id)),idsV6=new Set(bank.motions.filter(m=>m.fromV6).map(m=>m.id)),idsV5=new Set(bank.motions.filter(m=>m.fromV5).map(m=>m.id)),seen=new Set();
  return json.motions.map(r=>{
    if(!r||r.catalogueVersion!==json.catalogueVersion||(r.catalogueVersion==='V5-R4'&&!idsV5.has(r.motionId))||(r.catalogueVersion==='V6'&&!idsV6.has(r.motionId))||!ids.has(r.motionId)||seen.has(r.motionId)||!OWN(STATUSES,r.status)||typeof r.note!=='string'||r.note.length>400||typeof r.selected!=='boolean')throw Error('Review chứa ID trùng, dữ liệu sai hoặc khác phiên bản.');
    seen.add(r.motionId);return r;
  });
}
