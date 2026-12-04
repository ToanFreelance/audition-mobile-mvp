import {VERSION,BANK_DIGEST,STATUSES,matching,permutation,CUES,cursor,sample,blend,movingSample,reviewRows,toCSV,parseReview} from './core.mjs';
const $=id=>document.getElementById(id);
const list=$('list'),stage=$('stage'),canvas=$('avatar'),ctx=canvas.getContext('2d');
const STORE='audition.review.v5-r4';
const filters={tab:'Dance',group:'',style:'',query:'',status:'',only:false};
const nativeAliases={front:0,side:90,rear:180,threeQuarter:35};
let redraw=true;
let bank,byId=new Map(),current={},queue=[],qindex=0,kind='single',playing=false,pending=false;
let chosen=new Set(),review={},activeClip,framingPeer,sceneTime=0,position=0,lastFrame=0,fade=null,measured,paintSize;
let viewAngle=nativeAliases.front,tracking='fixed',run=null,audio,scorePromise,source,clockBase=0,restoreFocus;
const cache=new Map(),eligible=()=>bank?matching(bank.motions,filters,review,chosen):[];
const delayUI=()=>new Promise(r=>requestAnimationFrame(r));
const notice=s=>{$('notice').textContent=s;};
const duration=s=>s.toFixed(2)+' s';
const format=s=>String(Math.floor(s/60)).padStart(2,'0')+':'+String(Math.floor(s%60)).padStart(2,'0');
function storeReview(){try{localStorage.setItem(STORE,JSON.stringify({selected:[...chosen],review}));}catch{notice('Không lưu được trên thiết bị này. Hãy Export Review trước khi đóng.');}}
function restore(){
  try{
    const saved=JSON.parse(localStorage.getItem(STORE)||'{}');
    chosen=new Set((saved.selected||[]).filter(id=>byId.has(id)));
    review=Object.fromEntries(Object.entries(saved.review||{}).filter(([id,r])=>byId.has(id)&&r&&Object.hasOwn(STATUSES,r.status)&&typeof r.note==='string'&&r.note.length<=400));
  }catch{chosen=new Set();review={};notice('Không đọc được review cũ. Có thể khôi phục bằng Import Review.');}
}
function transact(write,value){
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open('audition-review-bank',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('banks');
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('banks',write?'readwrite':'readonly');
      const req=write?tx.objectStore('banks').put(value,BANK_DIGEST):tx.objectStore('banks').get(BANK_DIGEST);
      tx.oncomplete=()=>{db.close();resolve(req.result);};
      tx.onabort=tx.onerror=()=>{db.close();reject(tx.error);};
    };
  });
}
async function openBank(bytes){
  if(bytes.byteLength>3_000_000)throw Error('File Motion Bank quá lớn.');
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  if(hash!==BANK_DIGEST)throw Error('File không khớp Motion Bank V5-R4. Review hiện có không thay đổi.');
  const data=JSON.parse(new TextDecoder().decode(bytes));
  bank=data;byId=new Map(data.motions.map(m=>[m.id,m]));cache.clear();restore();
  $('bankBox').hidden=true;
  for(const select of ['single','all','selected','exportJSON','exportCSV','importButton','selectAll','clear','pause','restart','prev','next'])$(select).disabled=false;
  current={Dance:'B01',Finish:'F04'};
  styleOptions(); activate(current[filters.tab],false);render();
}
function clip(id){
  if(cache.has(id)){const v=cache.get(id);cache.delete(id);cache.set(id,v);return v;}
  const m=byId.get(id),bytes=atob(bank.positions[id]),data=new Int16Array(m.frames*60);
  for(let i=0;i<data.length;i++)data[i]=bytes.charCodeAt(2*i)|(bytes.charCodeAt(2*i+1)<<8);
  const decoded={...m,data};cache.set(id,decoded);if(cache.size>8)cache.delete(cache.keys().next().value);return decoded;
}
function choiceLabel(m){
  const r=review[m.id];return `${STATUSES[r?.status||'not-reviewed']}${m.preliminary?' · Owner Preliminary Accepted':''}${m.study?' · Nghiên cứu timing':''}`;
}
function element(tag,cls,txt){
  const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e;
}
function counts(){
  $('accepted').textContent=Object.values(review).filter(r=>r.status==='accepted').length+' Accepted';
  const visible=eligible(),n=visible.filter(m=>chosen.has(m.id)).length;
  $('count').textContent=`${chosen.size} đã chọn · ${n}/${visible.length} hiển thị`;
}
function styleOptions(){
  const select=$('style');
  select.replaceChildren(new Option('Mọi phong cách',''));
  const tags=[...new Set(bank.motions.filter(m=> (m.category==='Finish')===(filters.tab==='Finish')).flatMap(m=>m.tags))].sort();
  for(const t of ["K-pop","Hip-hop","Street Dance","Popping","Locking","Tutting","Shuffle","Breaking","Tricking"])if(!tags.includes(t))tags.push(t);
  tags.sort();
  for(const s of tags)select.add(new Option(s,s));
  if(!tags.includes(filters.style))filters.style='';
  select.value=filters.style;
}
function render(focus){
  const rows=eligible(),id=current[filters.tab];
  const frag=document.createDocumentFragment();
  for(const m of rows){
    const active=id===m.id,card=element('article','card'+(active?' active':''));
    card.dataset.id=m.id;
    const checkWrap=element('label','check'),check=element('input');
    check.type='checkbox';check.checked=chosen.has(m.id);check.setAttribute('aria-label','Chọn '+m.id);check.dataset.focus='check';
    check.addEventListener('change',()=>{if(check.checked)chosen.add(m.id);else chosen.delete(m.id);storeReview();if(filters.only)render();else counts();});
    checkWrap.append(check);
    const info=element('button','info');info.dataset.focus='motion';info.setAttribute('aria-expanded',String(active));
    info.append(element('span','id',m.id),document.createTextNode(m.title),element('span','detail',`${m.category} · ${m.tags.join(', ')} · ${duration(m.duration)} · ${choiceLabel(m)}`));
    info.onclick=()=>{if(run||pending){notice('Dừng rehearsal trước khi mở motion riêng.');return;}playMotion([m.id],'single');render([m.id,'motion']);};
    card.append(checkWrap,info);
    if(active){
      const row=element('div','editor'),label=element('label',null,'Nghiệm thu '),status=element('select');status.dataset.focus='status';
      for(const [value,title] of Object.entries(STATUSES))status.add(new Option(title,value));
      status.value=review[m.id]?.status||'not-reviewed';
      status.setAttribute('aria-label','Nghiệm thu '+m.id);
      status.onchange=()=>{review[m.id]={status:status.value,note:review[m.id]?.note||''};storeReview();render([m.id,'status']);};
      const notes=element('textarea');notes.maxLength=400;notes.placeholder='Ghi chú ngắn về motion này…';notes.setAttribute('aria-label','Ghi chú '+m.id);notes.value=review[m.id]?.note||'';
      notes.oninput=()=>{review[m.id]={status:review[m.id]?.status||'not-reviewed',note:notes.value};storeReview();};
      label.append(status);row.append(label,notes);card.append(row);
    }
    frag.append(card);
  }
  if(!rows.length)frag.append(element('p','micro',bank?'Không có motion khớp bộ lọc.':'Mở Motion Bank để xem danh sách.'));
  list.replaceChildren(frag);counts();
  if(focus)list.querySelector(`[data-id="${focus[0]}"] [data-focus="${focus[1]}"]`)?.focus({preventScroll:true});
}
function tab(t){
  filters.tab=t;filters.group='';$('group').value='';$('group').hidden=t==='Finish';
  $('tabDance').setAttribute('aria-selected',String(t==='Dance'));$('tabFinish').setAttribute('aria-selected',String(t==='Finish'));
  if(bank){styleOptions();if(!run&&!pending&&current[t]&&activeClip?.id!==current[t]){queue=[];playing=false;position=0;activate(current[t],false);}render();}
}
function activate(id,animate=true,t=sceneTime,remember=true){
  redraw=true;
  const previous=activeClip,snapshot=fade?visiblePose(t):null,previousPosition=position;
  activeClip=clip(id);framingPeer=animate?previous:null;
  if(remember) current[activeClip.category==='Finish'?'Finish':'Dance']=id;
  position=0;
  fade=animate&&previous?{previous,offset:previousPosition,start:t,seconds:.42,snapshot}:null;
  $('playing').textContent=id+' · '+activeClip.title;
  $('playing').title=activeClip.title;
}
function visiblePose(t=sceneTime){
  if(!activeClip)return null;
  const target=run?movingSample(activeClip,position,bank.joints):sample(activeClip,position);
  if(!fade)return target;
  const elapsed=Math.max(0,t-fade.start);
  if(elapsed>=fade.seconds)return target;
  const origin=fade.snapshot||(run?movingSample(fade.previous,fade.offset+elapsed,bank.joints):sample(fade.previous,fade.offset+elapsed));
  return blend(origin,target,elapsed/fade.seconds,bank.joints);
}
function setPlayUI(){
  $('pause').textContent=pending?'Đang tải…':playing?'Pause':run?'Resume':'Phát';
  $('pause').disabled=pending||!bank;
  const blocking=!!run||pending;
  for(const n of ['mode','music','bpm','speed'])$(n).disabled=blocking;
  for(const n of ['prev','next'])$(n).disabled=!bank||blocking;
  $('stop').disabled=!run;
  $('space').disabled=!run||$('auto').checked||!playing;
}
function playMotion(ids,mode){
  if(!ids.length){notice('Không có motion trong danh sách này.');return;}
  const prevRun=run;
  if(prevRun)stopAudio();
  kind=mode;queue=[...ids];qindex=0;playing=true;notice('');
  activate(queue[0],!prevRun&&mode!=='single'); counts();setPlayUI();
}
function advance(direction,fromTimer=false){
  if(!bank||run||pending)return;
  const visible=eligible();const ids=fromTimer?queue:visible.map(m=>m.id);
  if(!ids.length){notice('Không có motion trong danh sách đang lọc.');return;}
  if(fromTimer){
    const next=qindex+direction;
    if(next>=ids.length&&!$('loop').checked){playing=false;redraw=true;setPlayUI();notice('Đã phát hết playlist.');return;}
    qindex=(next+ids.length)%ids.length;activate(ids[qindex],kind!=='single');
    return;
  }
  const id=current[filters.tab],index=ids.indexOf(id);
  const newID=ids[index<0?(direction>0?0:ids.length-1):(index+direction+ids.length)%ids.length];
  const preserved=kind!=='single'&&queue.includes(newID);
  if(preserved){qindex=queue.indexOf(newID);activate(newID);playing=true;}
  else {playMotion([newID],'single');}
  render();
}
function rebuildMode(){
  const isGame=$('mode').value==='game';
  $('rehearsal').hidden=!isGame;$('modeLabel').textContent=isGame?'GAMEPLAY REHEARSAL':'MOTION PREVIEW';
  $('rhythm').textContent=isGame?'Chọn Dance và Finish rồi nhấn Play Selected.':'Xem đủ thời lượng gốc';
  $('single').hidden=isGame;$('all').hidden=isGame;
  $('selected').textContent=isGame?'Play Selected · Rehearsal':'Play Selected';
  playing=false;queue=[];position=0;fade=null;redraw=true;setPlayUI();
}
function stopAudio(){
  if(source){source.onended=null;try{source.stop();}catch{}source.disconnect();source=null;}
  run=null;playing=false;fade=null;setPlayUI();
}
async function pocket(){
  if(!scorePromise)scorePromise=fetch('/api/m3-animation-flow-sandbox/song?v=pocket-voltage-1').then(r=>{
    if(!r.ok)throw Error('Không tải được Pocket Voltage. Hãy chọn Studio Click.');return r.arrayBuffer();
  }).then(b=>audio.decodeAudioData(b)).catch(e=>{scorePromise=null;throw e;});
  return scorePromise;
}
function clickTrack(){
  const length=88,audioRate=22050,buffer=audio.createBuffer(1,audioRate*length,audioRate),data=buffer.getChannelData(0);
  for(let beat=0;beat<length*2;beat++){
    const at=Math.round(beat*audioRate/2),hz=beat%4===0?510:285;
    for(let i=0;i<2200;i++)data[at+i]=.24*Math.sin(i/audioRate*2*Math.PI*hz)*Math.sin(Math.min(1,i/110)*Math.PI/2)*Math.exp(-i/(audioRate*.025));
  }return buffer;
}
async function startGame(){
  if(!bank||pending)return;
  const dance=bank.motions.filter(m=>m.category!=='Finish'&&chosen.has(m.id));
  const finishes=bank.motions.filter(m=>m.category==='Finish'&&chosen.has(m.id));
  if(!dance.length||!finishes.length){notice('Chọn ít nhất một motion ở Dance và một ở Finish.');return;}
  if(run)stopAudio();
  pending=true;playing=false;setPlayUI();notice('Đang chuẩn bị nhạc…');
  try{
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio)throw Error('Trình duyệt này không hỗ trợ WebAudio.');
    audio??=new Audio();await audio.resume();
    const bpm=Number($('bpm').value),speed=Number($('speed').value),fr=(bpm/120)*speed;
    const track=$('music').value==='pocket'?await pocket():clickTrack();
    if(track.duration<87.95)throw Error('Track ngắn hơn 44 ô nhịp của rehearsal.');
    const shuffled=$('shuffle').checked?permutation(dance):dance;
    const f=($('shuffle').checked?permutation(finishes):finishes)[0];
    run={bpm,speed,seconds:0,epoch:0,slot:-1,lastCommand:-1,next:0,dance:shuffled,finish:f,track};
    const begin=audio.currentTime+.07;
    source=audio.createBufferSource();source.buffer=track;source.playbackRate.value=fr;source.connect(audio.destination);
    source.onended=endAudio;source.start(begin,0,Math.min(88,track.duration));clockBase=begin;
    sceneTime=0;run.epoch=0;activate(shuffled[0].id,false,0,false);
    playing=true;notice('Rehearsal: 39 ô level + 4 RestFinish; motion chuyển theo SPACE.');
  }catch(e){stopAudio();notice(e.message||'Không mở được WebAudio.');}
  finally{pending=false;setPlayUI();}
}
function endAudio(){
  stopAudio();$('rhythm').textContent='AUDIO END · Hoàn tất rehearsal';notice('AUDIO END · Finish không kết thúc bài trước nhạc.');
}
function applyCommand(t,slot=cursor(t,run.bpm)){
  if(!slot.isCommand||run.lastCommand===slot.turn)return false;
  run.lastCommand=slot.turn;
  const m=slot.marker==='Finish'?run.finish:run.dance[run.next++%run.dance.length];
  // Freeze only mid-fade interrupts; ordinary switches keep sampling outgoing motion as it fades.
  position=Math.max(0,t-run.epoch);
  activate(m.id,true,t,false);run.epoch=t;return true;
}
function manual(){
  if(!run||!playing||$('auto').checked)return;
  const t=Math.max(0,(audio.currentTime-clockBase)*run.speed);
  if(!applyCommand(t))notice('SPACE chỉ đổi motion trong Dance hoặc Finish, một lần mỗi turn.');
  else notice('SPACE thành công · đang chuyển từ pose hiện tại.');
}
function frameMusic(){
  if(!run)return;
  const t=Math.max(0,(audio.currentTime-clockBase)*run.speed);
  run.seconds=t;sceneTime=t; const c=cursor(t,run.bpm);
  if(c.turn!==run.slot){
    if($('auto').checked)for(let i=run.slot+1;i<=c.turn;i++){
      if(CUES[i].isCommand)applyCommand(i*240/run.bpm,CUES[i]);
    }
    run.slot=c.turn;
  }
  position=Math.max(0,t-run.epoch);
  $('rhythm').textContent=`L${c.level||'–'} · Turn ${c.turn}/${c.total} · ${c.marker}`;
  showBeat(c.beat);
}
let shownBeat=-8;
function showBeat(i){
  if(i===shownBeat)return;shownBeat=i;[...$('beatbar').children].forEach((e,j)=>e.classList.toggle('lit',j<=i));
}
function resize(){
  redraw=true;
  const r=canvas.getBoundingClientRect(),dpi=Math.min(2,window.devicePixelRatio||1);
  if(r.width&&r.height){canvas.width=Math.round(r.width*dpi);canvas.height=Math.round(r.height*dpi);ctx.setTransform(dpi,0,0,dpi,0,0);paintSize={w:r.width,h:r.height};}
}
new ResizeObserver(resize).observe(canvas);resize();
function viewBounds(clip,angle,follow){
  if(!clip)return [-1,1,-1.65,.32];
  clip.bounds??=new Map();
  const key=angle+':'+follow;
  if(clip.bounds.has(key))return clip.bounds.get(key);
  const t=angle*Math.PI/180,cos=Math.cos(t),sin=Math.sin(t);
  const result=[-1,1,-1.65,.32],d=clip.data;
  for(let i=0;i<d.length;i+=60){
    const rx=follow?d[i]:0,rz=follow?d[i+2]:0;
    for(let j=i;j<i+60;j+=3){const x=(d[j]-rx)*.001,z=(d[j+2]-rz)*.001;
      const X=cos*x-sin*z,Y=-d[j+1]*.001+(sin*x+cos*z)*.25;
      result[0]=Math.min(result[0],X);result[1]=Math.max(result[1],X);
      result[2]=Math.min(result[2],Y);result[3]=Math.max(result[3],Y);
    }
  }
  clip.bounds.set(key,result);return result;
}
function renderStage(pose){
  if(!paintSize)return;const {w,h}=paintSize;
  ctx.clearRect(0,0,w,h);
  const theta=viewAngle*Math.PI/180,cos=Math.cos(theta),sin=Math.sin(theta);
  const c=tracking==='follow'&&pose?[pose[0],pose[2]]:[0,0];
  const follows=tracking==='follow';
  // One stable framing during rehearsal, including the most mobile floor clips.
  // Per-clip preview fit is computed from the complete native trajectory, never each frame.
  const aabb=run
    ? follows?[-1.30,1.30,-2.55,.52]:[-3.48,3.48,-3.08,1.10]
    : viewBounds(activeClip,viewAngle,follows).map((v,i)=>{
      const p=viewBounds(framingPeer,viewAngle,follows)[i];return i%2?Math.max(v,p):Math.min(v,p);
    });
  const scale=Math.min(h*.49,w*.32,(w-32)/(aabb[1]-aabb[0]),(h-28)/(aabb[3]-aabb[2]));
  const ox=w/2-(aabb[0]+aabb[1])*scale/2;
  const oy=Math.max(13-aabb[2]*scale,Math.min(h*.84,h-13-aabb[3]*scale));
  function project(x,y,z){
    x-=c[0];z-=c[1];const dx=cos*x-sin*z,depth=sin*x+cos*z;
    return [ox+dx*scale,oy-y*scale+depth*scale*.25,depth];
  }
  const line=(a,b,color,width)=>{
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();
  };
  ctx.lineCap='round';
  for(let i=-8;i<=8;i++){
    const axis=i*.55;
    line(project(axis,0,-4.5),project(axis,0,4.5),'#44595b80',1);
    line(project(-4.5,0,axis),project(4.5,0,axis),'#44595b80',1);
  }
  const a=project(0,0,0);
  ctx.strokeStyle='#91af8388';ctx.lineWidth=1.5;ctx.beginPath();ctx.ellipse(a[0],a[1],scale*.27,scale*.10,0,0,Math.PI*2);ctx.stroke();
  line(a,project(0,0,.44),'#aace84',2);
  if(!pose){
    ctx.fillStyle='#d5e4c1';ctx.font='600 13px system-ui';ctx.textAlign='center';ctx.fillText('Mở Motion Bank để bắt đầu',w/2,h/2);return;
  }
  const p=Array.from({length:20},(_,k)=>project(...pose.slice(k*3,k*3+3)));
  const bones=bank.joints.map((j,i)=>({name:j.name,i,parent:j.parent})).filter(o=>o.parent>=0).sort((a,b)=>(p[a.i][2]+p[a.parent][2])-(p[b.i][2]+p[b.parent][2]));
  const hue=n=>n.startsWith('l')?'#daff75':n.startsWith('r')?'#85dbff':'#f6f3db';
  for(const o of bones){line(p[o.i],p[o.parent],'#131b23',8);line(p[o.i],p[o.parent],hue(o.name),4.5);}
  for(const k of [0,3,6,9,11,12,14,16,17,19]){ctx.beginPath();ctx.fillStyle=hue(bank.joints[k].name);ctx.arc(p[k][0],p[k][1],k===3?Math.max(5,scale*.093):2.7,0,Math.PI*2);ctx.fill();}
}
function tick(now){
  const dt=Math.min(.1,Math.max(0,(now-lastFrame)/1000));lastFrame=now;
  if(run&&playing)frameMusic();
  else if(playing&&activeClip){
    const step=dt*Number($('speed').value);position+=step;sceneTime+=step;
    const until=activeClip.duration;
    if(position>=until){position=until;advance(1,true);render();}
    showBeat(-1);
  }
  if(fade&&sceneTime-fade.start>=fade.seconds)fade=null;
  if(playing||redraw){measured=visiblePose();renderStage(measured);redraw=false;}
  if(activeClip)$('progress').textContent=run?format(run.seconds):format(position)+' / '+format(activeClip.duration);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
function saveFile(name,body,type){
  const url=URL.createObjectURL(new Blob([body],{type}));const a=element('a');a.href=url;a.download=name;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),15000);
}
$('bankFile').onchange=async({target})=>{
  if(!target.files.length)return;
  try{notice('Đang mở Motion Bank…');const bytes=await target.files[0].arrayBuffer();await openBank(bytes);
    try{await transact(true,bytes);notice('Đã mở 93 motion. Bank được giữ cục bộ trên thiết bị.');}catch{notice('Đã mở 93 motion. Thiết bị chưa cho lưu bank; có thể phải mở lại file.');}
  }catch(e){notice(e.message);}finally{target.value='';}
};
$('reviewFile').onchange=async({target})=>{
  if(!target.files.length)return;
  try{
    const file=target.files[0];if(file.size>250_000)throw Error('File review quá lớn.');
    const rows=parseReview(await file.text(),file.name,bank);
    // Validate whole file before making any changes. Replace only IDs present in import.
    for(const r of rows){review[r.motionId]={status:r.status,note:r.note};if(r.selected)chosen.add(r.motionId);else chosen.delete(r.motionId);}
    storeReview();render();notice('Đã khôi phục '+rows.length+' motion từ review.');
  }catch(e){notice(e.message);}finally{target.value='';}
};
$('exportJSON').onclick=()=>saveFile('V5-R4-owner-review.json',JSON.stringify({catalogueVersion:VERSION,motions:reviewRows(bank,review,chosen)},null,2),'application/json');
$('exportCSV').onclick=()=>saveFile('V5-R4-owner-review.csv',toCSV(reviewRows(bank,review,chosen)),'text/csv;charset=UTF-8');
$('importButton').onclick=()=>$('reviewFile').click();
for(const [id,t] of [['tabDance','Dance'],['tabFinish','Finish']])$(id).onclick=()=>tab(t);
for(const [id,k] of [['search','query'],['group','group'],['style','style'],['statusFilter','status'],['only','only']]){
  $(id).addEventListener(id==='search'?'input':'change',()=>{filters[k]=$(id).type==='checkbox'?$(id).checked:$(id).value;render();});
}
$('selectAll').onclick=()=>{for(const m of eligible())chosen.add(m.id);storeReview();render();};
$('clear').onclick=()=>{if(bank)for(const m of bank.motions)if((m.category==='Finish')===(filters.tab==='Finish'))chosen.delete(m.id);storeReview();render();};
$('clear').title='Bỏ chọn tất cả ở tab hiện tại, kể cả khi bộ lọc đang ẩn';
$('prev').onclick=()=>advance(-1);
$('next').onclick=()=>advance(1);
$('single').onclick=()=>{
  const id=current[filters.tab];if(id){playMotion([id],'single');render();}
};
$('all').onclick=()=>{const ids=eligible().map(m=>m.id);playMotion($('shuffle').checked?permutation(ids):ids,'all');render();};
$('selected').onclick=()=>{
  if($('mode').value==='game'){void startGame();return;}
  const ids=bank.motions.filter(m=>chosen.has(m.id)&&(m.category==='Finish')===(filters.tab==='Finish')).map(m=>m.id);
  playMotion($('shuffle').checked?permutation(ids):ids,'selected');render();
};
$('restart').onclick=()=>{if(pending)return;if(run||$('mode').value==='game'){void startGame();return;}position=0;fade=null;playing=true;if(!queue.length){queue=[activeClip.id];qindex=0;}setPlayUI();};
$('pause').onclick=async()=>{
  if(run){
    try{if(playing){await audio.suspend();playing=false;}else{await audio.resume();playing=true;}}catch(e){notice(e.message);}
  }else if($('mode').value==='game'){await startGame();}
  else if(!playing){if(!queue.length||position>=activeClip.duration){playMotion([activeClip.id],'single');}else playing=true;}
  else playing=false;
  setPlayUI();
};
$('mode').onchange=rebuildMode;
$('auto').onchange=setPlayUI;
$('space').onclick=manual;
$('stop').onclick=()=>{stopAudio();$('rhythm').textContent='Rehearsal đã dừng';notice('Đã dừng. Kết quả review không thay đổi.');};
$('angle').onchange=()=>{viewAngle=Number($('angle').value);redraw=true;};
$('tracking').onchange=()=>{tracking=$('tracking').value;redraw=true;};
$('collapse').onclick=()=>{const b=stage.classList.toggle('compact');$('collapse').setAttribute('aria-pressed',String(b));$('collapse').textContent=b?'Hiện HUD':'Gọn HUD';};
function clearExpanded(){
  stage.classList.remove('expanded');document.body.style.overflow='';$('fullscreen').setAttribute('aria-pressed','false');$('fullscreen').textContent='Toàn màn';restoreFocus?.focus({preventScroll:true});
}
$('fullscreen').onclick=()=>{
  if(stage.classList.contains('expanded')){clearExpanded();return;}
  // Layout fullscreen works on iPhone Safari without the canvas Fullscreen API.
  restoreFocus=document.activeElement;stage.classList.add('expanded');document.body.style.overflow='hidden';$('fullscreen').setAttribute('aria-pressed','true');$('fullscreen').textContent='Thu nhỏ';
};
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&stage.classList.contains('expanded'))clearExpanded();
  if(e.code==='Space'&&run&&!$('auto').checked&&!/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName)){e.preventDefault();manual();}
});
for(const id of ['single','all','selected','exportJSON','exportCSV','importButton','selectAll','clear','pause','restart','prev','next'])$(id).disabled=true;
render();
transact(false).then(async bytes=>{if(bytes&&!bank){await delayUI();if(!bank)await openBank(bytes);}}).catch(()=>{});
