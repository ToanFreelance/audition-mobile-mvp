import {VERSION,DEMO_CUES,DEMO_MISS_TURN,adaptFinish,phasePlan,finishWindow,shuffleBag,motionTab,BANK_DIGEST,STATUSES,matching,permutation,CUES,cursor,sample,blend,movingSample,reviewRows,toCSV,parseReview} from './core.mjs';
import {RIGS,STATUS,PACK_SHA256,validatePack,decodeClip,sampleRig,mix,planAnchor,applyAnchor} from './actor-core.mjs';
const $=id=>document.getElementById(id);
const list=$('list'),stage=$('stage'),canvas=$('avatar'),ctx=canvas.getContext('2d');
const STORE='audition.review.v8';
const TABS=['Dance','Finish','Idle','Emote','Source'];
const filters={tab:'Dance',group:'',style:'',query:'',status:'',only:false,eligibleOnly:false};
const nativeAliases={front:0,side:90,rear:180,threeQuarter:35};
let redraw=true;
const frame=$('m3frame'),actorPath='/tools/m3-character-review-studio-v8/actor'+(new URLSearchParams(location.search).has('diagnostics')?'?diagnostics':'');
let character='stick',preset='default',rigBank,actorState=null,lastPush=0,poseSnapshot=null,frameSource=false;
const rigCache=new Map(),M3_STICK_NAME='Stick Figure';
let bank,byId=new Map(),current={},queue=[],qindex=0,kind='single',playing=false,pending=false;
let chosen=new Set(),review={},activeClip,postIdle=false,framingPeer,sceneTime=0,position=0,lastFrame=0,fade=null,measured,paintSize;
let viewAngle=nativeAliases.front,tracking='fixed',run=null,audio,scorePromise,privateScore,source,clockBase=0,restoreFocus;
const cache=new Map(),eligible=()=>bank?matching(bank.motions,filters,review,chosen):[];
const delayUI=()=>new Promise(r=>requestAnimationFrame(r));
const notice=s=>{$('notice').textContent=s;};
const duration=s=>s.toFixed(2)+' s';
const format=s=>String(Math.floor(s/60)).padStart(2,'0')+':'+String(Math.floor(s%60)).padStart(2,'0');
function storeReview(){try{localStorage.setItem(STORE,JSON.stringify({selected:[...chosen],review}));}catch{notice('Không lưu được trên thiết bị này. Hãy Export Review trước khi đóng.');}}
function restore(){
  try{
    const raw=localStorage.getItem(STORE);
    const saved=raw?JSON.parse(raw):{selected:bank.advisorSelection.filter(r=>r.selected).map(r=>r.motionId),review:Object.fromEntries(bank.advisorSelection.map(r=>[r.motionId,{status:r.status,note:r.note}]))};
    chosen=new Set((saved.selected||[]).filter(id=>byId.has(id)));
    review=Object.fromEntries(Object.entries(saved.review||{}).filter(([id,r])=>byId.has(id)&&r&&Object.hasOwn(STATUSES,r.status)&&typeof r.note==='string'&&r.note.length<=400));
  }catch{chosen=new Set();review={};notice('Không đọc được review cũ. Có thể khôi phục bằng Import Review.');}
}
function transact(write,value,key=BANK_DIGEST){
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open('audition-review-bank',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('banks');
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('banks',write?'readwrite':'readonly');
      const req=write?tx.objectStore('banks').put(value,key):tx.objectStore('banks').get(key);
      tx.oncomplete=()=>{db.close();resolve(req.result);};
      tx.onabort=tx.onerror=()=>{db.close();reject(tx.error);};
    };
  });
}
async function openBank(bytes){
  if(bytes.byteLength>24_000_000)throw Error('File Motion Bank quá lớn.');
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  if(hash!==BANK_DIGEST)throw Error('File không khớp Motion Bank V7. Review hiện có không thay đổi.');
  const data=JSON.parse(new TextDecoder().decode(bytes));
  bank=data;byId=new Map(data.motions.map(m=>[m.id,m]));cache.clear();restore();
  $('bankBox').hidden=true;
  for(const select of ['single','all','selected','exportJSON','exportCSV','importButton','selectAll','clear','pause','restart','prev','next'])$(select).disabled=false;
  current=Object.fromEntries(TABS.map(t=>[t,data.motions.find(m=>motionTab(m)===t)?.id]));
  Object.assign(current,{Dance:'B03',Finish:'V6-FLAIR',Idle:bank.idleId});
  for(const t of TABS)$(t.toLowerCase()+'Total').textContent=bank.motions.filter(m=>motionTab(m)===t).length;
  styleOptions(); activate(current[filters.tab],false);render();
  if(!rigBank)try{const cached=await transact(false,null,PACK_SHA256);if(cached)await openRigBank(cached);}catch{ /* keep bank usable */ }
}
async function openRigBank(bytes){
 if(!bank)throw Error('Nạp Motion Bank V7 trước.');
 if(bytes.byteLength>18_000_000)throw Error('Rig Pack quá lớn.');
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 const hash=Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('');
 if(hash!==PACK_SHA256)throw Error('Rig Pack không khớp đúng bản V8-R2.');
 rigBank=validatePack(JSON.parse(new TextDecoder().decode(bytes)),bank);rigCache.clear();
 $('rigFileStatus').textContent='Rig Pack V8-R2 đã nạp. Trạng thái tách riêng cho từng rig.';render();redraw=true;actorUI();
}
function status(rig,id){return rigBank?.rigs[rig]?.status[id]??'not-exercised';}
function rigClip(id){
 const by=rigBank?.rigs[character],raw=by?.clips[id],key=character+':'+id;
 if(!raw)return null;
 if(!rigCache.has(key)){if(rigCache.size>12)rigCache.delete(rigCache.keys().next().value);rigCache.set(key,decodeClip(raw));}
 return rigCache.get(key);
}
const isActor=()=>RIGS.includes(character);
function actorUI(){
 frame.hidden=!isActor();$('wardrobeLabel').hidden=!isActor();$('diagnosticLabel').hidden=!isActor();
 canvas.classList.toggle('actor-hidden',isActor());$('stageBadge').textContent=character==='drophunter'?'M3 DROPHUNTER':character==='neurohacker'?'M3 NEUROHACKER':M3_STICK_NAME.toUpperCase();
 const label=$('actorError');let msg='';
 if(isActor()){
  if(actorState?.rig===character&&actorState.error)msg='Không mở được model M3: '+actorState.error;
  else if(!actorState?.ready||actorState.rig!==character)msg='Đang chuẩn bị model M3…';
  else if(!rigBank)msg='Nạp Rig Pack V8-R2 để xem chuyển động M3.';
  else if(activeClip&&status(character,activeClip.id)!=='ready')msg=STATUS[status(character,activeClip.id)]+(rigClip(activeClip.id)?' · Bản chẩn đoán, chưa đạt nghiệm thu.':' · Không có clip M3 cho motion này.');
 }
 label.textContent=msg;label.hidden=!msg;
}
function sendActor(payload){
 if(!isActor()||!frameSource)return;
 frame.contentWindow?.postMessage({rig:character,angle:viewAngle,tracking,preset,...payload},location.origin);
}
function selectCharacter(){
 const selected=$('character').value;
 if(fade&&selected!==character){fade.anchor=null;fade.actorDisabled=true;}
 character=selected;poseSnapshot=null;
 if(isActor()&&!frameSource){frameSource=true;frame.src=actorPath;}
 actorUI();redraw=true;sendActor({type:'v8-config'});
}
window.addEventListener('message',ev=>{
 if(ev.origin!==location.origin||ev.source!==frame.contentWindow||ev.data?.type!=='v8-state')return;
 const state=ev.data;
 if(state.phase==='listening'){sendActor({type:'v8-config'});return;}
 if(state.rig!==character)return;
 actorState=state;actorUI();redraw=true;
});
function actorPose(t=sceneTime){
 if(!isActor()||!activeClip)return null;
 const idle=rigClip(bank.idleId);
 const m=activeClip,target=sampleRig(rigClip(m.id),position,m,!!run||postIdle,idle);
 if(!target||!fade||fade.actorDisabled)return target;
 const elapsed=Math.max(0,t-fade.start);
 if(elapsed>=fade.seconds)return applyAnchor(target,target,fade.anchor,elapsed);
 const prev=fade.previous,prior=poseSnapshot||sampleRig(rigClip(prev.id),fade.offset+elapsed,prev,!!run||postIdle,idle);
 return applyAnchor(mix(prior,target,elapsed/fade.seconds),target,fade.anchor,elapsed);
}
function updateActor(){
 if(!isActor())return;
 const p=actorPose();
 const motionRadius=Math.max(rigClip(activeClip?.id)?.radius??0,fade?rigClip(fade.previous.id)?.radius??0:0,Math.hypot(p?.hip[0]??0,p?.hip[2]??0));
 if(p)sendActor({type:'v8-pose',id:activeClip.id,rot:p.rot,hip:p.hip,root:[0,0,0],motionRadius});
 else sendActor({type:'v8-pose',id:null,rot:{},hip:[0,0,0],root:[0,0,0]});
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
  const tags=[...new Set(bank.motions.filter(m=> motionTab(m)===filters.tab).flatMap(m=>m.tags))].sort();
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
    info.append(element('span','id',m.id),document.createTextNode(m.title),element('span','detail',`${m.category} · ${m.tags.join(', ')} · ${duration(m.duration)} · ${choiceLabel(m)}${m.poolLabel?' · '+m.poolLabel:''}`));
    info.append(element('span','detail rigdetail',`Drophunter: ${STATUS[status('drophunter',m.id)]} · Neurohacker: ${STATUS[status('neurohacker',m.id)]}`));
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
  postIdle=false;
  filters.tab=t;filters.group='';$('group').value='';$('group').hidden=t!=='Dance';
  for(const name of TABS)$('tab'+name).setAttribute('aria-selected',String(name===t));
  if(bank){styleOptions();if(!run&&!pending&&current[t]&&activeClip?.id!==current[t]){queue=[];playing=false;position=0;activate(current[t],false);}render();}
}
function activate(id,animate=true,t=sceneTime,remember=true,seconds=null,fadeLength=.42){
  redraw=true;
  const previous=activeClip,snapshot=fade?visiblePose(t):null,previousPosition=position;
  const priorActor=animate&&previous?actorPose(t):null;
  poseSnapshot=fade?priorActor:null;
  const incoming=clip(id);
  activeClip=seconds===null?incoming:adaptFinish(incoming,seconds);framingPeer=animate?previous:null;
  if(remember) current[motionTab(activeClip)]=id;
  position=0;
  const actorStart=priorActor?sampleRig(rigClip(id),0,activeClip,!!run||postIdle,rigClip(bank.idleId)):null;
  fade=animate&&previous?{previous,offset:previousPosition,start:t,seconds:fadeLength,snapshot,anchor:planAnchor(priorActor,actorStart,fadeLength)}:null;
  $('playing').textContent=id+' · '+activeClip.title;
  $('playing').title=activeClip.title;actorUI();
}
function gamePose(c,p){
  if(c.category==='Finish'){
    if(p<=c.duration||!bank?.idleId)return sample(c,p);
    const time=p-c.duration, idle=clip(bank.idleId), a=sample(c,c.duration);
    // Lead out from a completed legacy Finish without restarting it or changing
    // the active Finish marker. Ready is presented as recovery only until SPACE.
    return blend(a,sample(idle,time%idle.duration),time/.85,bank.joints);
  }
  if(c.id===bank.idleId)return sample(c,p%c.duration);
  return movingSample(c,p,bank.joints);
}
function visiblePose(t=sceneTime){
  if(!activeClip)return null;
  const target=(run||postIdle)?gamePose(activeClip,position):sample(activeClip,position);
  if(!fade)return target;
  const elapsed=Math.max(0,t-fade.start);
  if(elapsed>=fade.seconds)return target;
  const origin=fade.snapshot||(run||postIdle?gamePose(fade.previous,fade.offset+elapsed):sample(fade.previous,fade.offset+elapsed));
  return blend(origin,target,elapsed/fade.seconds,bank.joints);
}
function setPlayUI(){
  $('pause').textContent=pending?'Đang tải…':playing?'Pause':run?'Resume':'Phát';
  $('pause').disabled=pending||!bank;
  const blocking=!!run||pending;
  for(const n of ['mode','music','audioFile','bpm','speed','character'])$(n).disabled=blocking;
  for(const n of ['prev','next'])$(n).disabled=!bank||blocking;
  $('stop').disabled=!run;
  $('space').disabled=!run||$('auto').checked||!playing;
  $('miss').disabled=$('space').disabled;
}
function playMotion(ids,mode){
  if(!ids.length){notice('Không có motion trong danh sách này.');return;}
  const prevRun=run;postIdle=false;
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
    if(next>=ids.length&&(!$('loop').checked||ids.some(id=>['emote','reaction'].includes(byId.get(id)?.role)))){playing=false;redraw=true;setPlayUI();notice('Đã phát hết playlist.');return;}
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
  postIdle=false;
  const isGame=$('mode').value==='game';
  $('rehearsal').hidden=!isGame;$('modeLabel').textContent=isGame?'GAMEPLAY REHEARSAL':'MOTION PREVIEW';
  $('rhythm').textContent=isGame?'Chọn Dance và Finish rồi nhấn Play Selected.':'Xem đủ thời lượng gốc';
  $('single').hidden=isGame;$('all').hidden=isGame;
  $('selected').textContent=isGame?'Play Selected · Rehearsal':'Play Selected';
  playing=false;queue=[];position=0;fade=null;redraw=true;setPlayUI();
}
function stopAudio(){
  postIdle=false;
  if(source){source.onended=null;try{source.stop();}catch{}source.disconnect();source=null;}
  run=null;playing=false;fade=null;setPlayUI();
}
async function pocket(){
 if(!privateScore)throw Error('Mở Pocket Voltage từ Files trước, hoặc chọn Studio Click.');
 if(!scorePromise)scorePromise=privateScore.arrayBuffer().then(b=>audio.decodeAudioData(b)).catch(e=>{scorePromise=null;throw e;});
 return scorePromise;
}
function clickTrack(length){
  const audioRate=22050,buffer=audio.createBuffer(1,audioRate*length,audioRate),data=buffer.getChannelData(0);
  for(let beat=0;beat<length*2;beat++){
    const at=Math.round(beat*audioRate/2),hz=beat%4===0?510:285;
    for(let i=0;i<2200;i++)data[at+i]=.24*Math.sin(i/audioRate*2*Math.PI*hz)*Math.sin(Math.min(1,i/110)*Math.PI/2)*Math.exp(-i/(audioRate*.025));
  }return buffer;
}
async function startGame(){
  if(!bank||pending)return;
  if(isActor()&&(!rigBank||!actorState?.ready||actorState.rig!==character)){notice('Nạp Rig Pack và chờ model M3 sẵn sàng.');return;}
  const allowed=m=>!isActor()||status(character,m.id)==='ready';
  const diagnostic=isActor()&&$('diagnostic').checked;
  const dance=bank.motions.filter(m=>motionTab(m)==='Dance'&&m.rehearsalEligible&&chosen.has(m.id)&&allowed(m));
  const finishes=bank.motions.filter(m=>m.category==='Finish'&&m.rehearsalEligible&&chosen.has(m.id)&&allowed(m));
  if(!dance.length){const available=bank.motions.some(m=>motionTab(m)==='Dance'&&m.rehearsalEligible&&allowed(m));notice(available?'Chọn ít nhất một Dance đủ điều kiện cho rig này.':'Chưa có Dance đủ điều kiện cho rig này. Motion Preview vẫn có thể xem các clip chẩn đoán.');return;}
  if(!finishes.length&&!diagnostic){notice('Chọn Finish đủ điều kiện hoặc bật Bỏ qua Finish chưa đạt để kiểm thử nhịp trên M3.');return;}
  if(run)stopAudio();postIdle=false;
  pending=true;playing=false;setPlayUI();notice('Đang chuẩn bị nhạc…');
  try{
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio)throw Error('Trình duyệt này không hỗ trợ WebAudio.');
    audio??=new Audio();await audio.resume();
    const bpm=Number($('bpm').value),speed=Number($('speed').value),fr=(bpm/120)*speed;
    const demo=$('music').value==='pulse', cues=demo?DEMO_CUES:CUES;
    const length=cues.length*2;
    const finishTurn=cues.find(c=>c.marker==='Finish').turn;
    const finishBudget=finishWindow(cues,finishTurn,bpm,finishTurn*240/bpm);
    if(!diagnostic&&!finishes.some(f=>phasePlan(f,finishBudget).fits))throw Error('Không có Finish đã chọn vừa với cửa sổ tại BPM này.');
    const track=demo?clickTrack(length):await pocket();
    if(track.duration<length-.04)throw Error('Track ngắn hơn số ô nhịp của rehearsal.');
    const useShuffle=$('shuffleBag').checked;
    run={bpm,speed,seconds:0,epoch:0,slot:-1,lastCommand:-1,dance,
      finishes:useShuffle?permutation(finishes):finishes,bag:shuffleBag(dance,useShuffle?Math.random:null),
      track,cues,demo,diagnostic,recovery:null,missed:false,idle:false,frameCache:new Map()};
    const begin=audio.currentTime+.07;
    source=audio.createBufferSource();source.buffer=track;source.playbackRate.value=fr;source.connect(audio.destination);
    source.onended=endAudio;source.start(begin,0,Math.min(length,track.duration));clockBase=begin;
    sceneTime=0;run.epoch=0;activate(bank.idleId,false,0,false);
    playing=true;notice(demo?'Demo: có MISS cố định và DanceNext; chỉ AUDIO END kết thúc.':'Pocket Voltage: 39 ô level + 4 RestFinish.');
  }catch(e){stopAudio();notice(e.message||'Không mở được WebAudio.');}
  finally{pending=false;setPlayUI();}
}
function endAudio(){
  const pos=sceneTime,priorRun=run;
  if(!priorRun)return;
  // Audio has completed; only the presentation animation continues.
  activate(bank.idleId,true,pos,false,null,1.05);run=null;
  source?.disconnect();source=null;postIdle=true;playing=true;setPlayUI();
  $('rhythm').textContent='AUDIO END · Recovery → End-game Idle';notice('AUDIO END · Không còn đếm nhịp trò chơi.');
}
function applyCommand(t,slot=cursor(t,run.bpm,run.cues)){
  if(!slot.isCommand||run.lastCommand===slot.turn)return false;
  const finish=slot.marker==='Finish';
  const seconds=finish?finishWindow(run.cues,slot.turn,run.bpm,t):null;
  const m=finish?run.finishes.find(f=>phasePlan(f,seconds).fits):run.bag(slot.level);
  // A late manual tap can leave no room for a complete motion. Do not cut a power move
  // or move the cue. Keep the outgoing motion until the next permitted event.
  if(!m){run.lastCommand=slot.turn;run.skippedFinish=slot.turn;notice('Finish không phát vì chưa đạt hoặc không vừa cửa sổ. Nhạc vẫn tiếp tục.');return false;}
  run.lastCommand=slot.turn;run.recovery=null;run.idle=false;
  position=Math.max(0,t-run.epoch);
  activate(m.id,true,t,false,seconds);
  run.epoch=t;return true;
}
function requestMiss(t,slot){
  if(slot.marker!=='Dance'||run.lastCommand===slot.turn)return false;
  run.lastCommand=slot.turn;run.missTurn=slot.turn;
  let at=t;
  if(activeClip.category!=='Idle'){
    // Do not cut a low/inverted pose straight to standing. Let the current clip advance to a
    // grounded upright pose when available, otherwise use a longer recovery blend at a bounded delay.
    at=t+1.30;
    for(let a=0;a<=1.30;a+=1/30){
      const q=gamePose(activeClip,Math.max(0,t+a-run.epoch));
      if(q[1]>.72&&q[10]>q[1]+.42&&Math.min(q[43],q[58])<.17){at=t+a;break;}
    }
  }
  run.recovery=at;notice('MISS · Recovery sang Ready Idle; WebAudio tiếp tục.');return true;
}
function settleRecovery(t){
  if(run.recovery===null||t<run.recovery)return;
  const at=run.recovery;run.recovery=null;run.idle=true;
  position=Math.max(0,at-run.epoch);activate(bank.idleId,true,at,false,null,.86);run.epoch=at;
}
function manual(isMiss=false){
  if(!run||!playing||$('auto').checked)return;
  const t=Math.max(0,(audio.currentTime-clockBase)*run.speed),slot=cursor(t,run.bpm,run.cues);
  if(isMiss){if(!requestMiss(t,slot))notice('MISS chỉ áp dụng ở Dance chưa xử lý.');return;}
  if(!slot.isCommand||run.lastCommand===slot.turn){notice('SPACE chỉ đổi motion trong Dance hoặc Finish, một lần mỗi turn.');return;}
  if(applyCommand(t,slot))notice('SPACE thành công · đang chuyển từ pose hiện tại.');
}
function frameMusic(){
  if(!run)return;
  const t=Math.max(0,(audio.currentTime-clockBase)*run.speed);
  run.seconds=t;sceneTime=t; const c=cursor(t,run.bpm,run.cues);
  if(c.turn!==run.slot){
    if($('auto').checked)for(let i=run.slot+1;i<=c.turn;i++){
      const at=i*240/run.bpm,slot=run.cues[i];
      settleRecovery(at);
      if(run.demo && i===DEMO_MISS_TURN)requestMiss(at,slot);
      else if(slot.isCommand)applyCommand(at,slot);
    }
    run.slot=c.turn;
  }
  settleRecovery(t);
  position=Math.max(0,t-run.epoch);
  const marker=run.skippedFinish!==undefined&&c.turn>=run.skippedFinish&&c.turn<run.skippedFinish+5?(c.marker+' · bỏ qua motion'):c.turn===run.missTurn?'MISS → '+(run.idle?'Idle':'Recovery'):run.idle?'Idle · '+c.marker:c.marker;
  $('rhythm').textContent=`L${c.level||'–'} · Turn ${c.turn}/${c.total} · ${marker}`;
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
function rehearsalBounds(follows){
  const key=viewAngle+':'+follows;
  if(run.frameCache.has(key))return run.frameCache.get(key);
  const result=[-1,1,-1.65,.32];
  for(const m of [...run.dance,...run.finishes,{id:bank.idleId}]){
    const bounds=viewBounds(clip(m.id),viewAngle,follows);
    bounds.forEach((v,i)=>{result[i]=i%2?Math.max(result[i],v):Math.min(result[i],v);});
  }
  run.frameCache.set(key,result);return result;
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
    ? rehearsalBounds(follows)
    : viewBounds(activeClip,viewAngle,follows).map((v,i)=>{
      const p=viewBounds(framingPeer,viewAngle,follows)[i];return i%2?Math.max(v,p):Math.min(v,p);
    });
  const scale=Math.min(h*.63,w*.43,(w-26)/(aabb[1]-aabb[0]),(h-24)/(aabb[3]-aabb[2]));
  const ox=w/2-(aabb[0]+aabb[1])*scale/2;
  const oy=(h-(aabb[2]+aabb[3])*scale)/2;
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
  else if(playing&&activeClip&&postIdle){
    position+=dt;sceneTime+=dt;showBeat(-1);
  }else if(playing&&activeClip){
    const step=dt*Number($('speed').value);position+=step;sceneTime+=step;
    const until=activeClip.duration;
    if(position>=until){position=until;advance(1,true);render();}
    showBeat(-1);
  }
  if(fade&&sceneTime-fade.start>=Math.max(fade.seconds,fade.anchor?.seconds??0))fade=null;
  if(playing||redraw){if(!isActor()){measured=visiblePose();renderStage(measured);}else if(redraw||now-lastPush>=29){updateActor();lastPush=now;}redraw=false;}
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
    try{await transact(true,bytes);notice('Đã mở V7. Bank được giữ cục bộ trên thiết bị.');}catch{notice('Đã mở V7. Thiết bị chưa cho lưu bank; có thể phải mở lại file.');}
  }catch(e){notice(e.message);}finally{target.value='';}
};
$('audioFile').onchange=({target})=>{
 const file=target.files[0];if(!file)return;
 if(run||pending||file.size>12_000_000){notice('Dừng rehearsal trước khi mở nhạc; giới hạn 12 MB.');target.value='';return;}
 privateScore=file;scorePromise=null;$('music').value='pocket';notice('Đã chọn Pocket Voltage cục bộ. Không tải file lên mạng.');
};
$('rigFile').onchange=async({target})=>{
  if(!target.files.length)return;
  try{const file=target.files[0];if(file.size>18_000_000)throw Error('Rig Pack quá lớn.');const bytes=await file.arrayBuffer();await openRigBank(bytes);try{await transact(true,bytes,PACK_SHA256);}catch{notice('Rig Pack đã mở; thiết bị không lưu cache.');}}
  catch(e){notice(e.message);}finally{target.value='';}
};
$('character').onchange=()=>{if(run||pending){$('character').value=character;notice('Dừng rehearsal trước khi đổi rig.');return;}selectCharacter();};
$('wardrobe').onchange=()=>{preset=$('wardrobe').value;sendActor({type:'v8-config'});redraw=true;};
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
$('exportJSON').onclick=()=>saveFile('V8-owner-review.json',JSON.stringify({catalogueVersion:VERSION,motions:reviewRows(bank,review,chosen)},null,2),'application/json');
$('exportCSV').onclick=()=>saveFile('V8-owner-review.csv',toCSV(reviewRows(bank,review,chosen)),'text/csv;charset=UTF-8');
$('importButton').onclick=()=>$('reviewFile').click();
for(const t of TABS)$('tab'+t).onclick=()=>tab(t);
for(const [id,k] of [['search','query'],['group','group'],['style','style'],['statusFilter','status'],['only','only'],['eligibleOnly','eligibleOnly']]){
  $(id).addEventListener(id==='search'?'input':'change',()=>{filters[k]=$(id).type==='checkbox'?$(id).checked:$(id).value;render();});
}
$('selectAll').onclick=()=>{for(const m of eligible())chosen.add(m.id);storeReview();render();};
$('clear').onclick=()=>{if(bank)for(const m of bank.motions)if(motionTab(m)===filters.tab)chosen.delete(m.id);storeReview();render();};
$('clear').title='Bỏ chọn tất cả ở tab hiện tại, kể cả khi bộ lọc đang ẩn';
$('prev').onclick=()=>advance(-1);
$('next').onclick=()=>advance(1);
$('single').onclick=()=>{
  const id=current[filters.tab];if(id){playMotion([id],'single');render();}
};
$('all').onclick=()=>{const ids=eligible().map(m=>m.id);playMotion($('shuffle').checked?permutation(ids):ids,'all');render();};
$('selected').onclick=()=>{
  if($('mode').value==='game'){void startGame();return;}
  const ids=bank.motions.filter(m=>chosen.has(m.id)&&motionTab(m)===filters.tab).map(m=>m.id);
  playMotion($('shuffle').checked?permutation(ids):ids,'selected');render();
};
$('restart').onclick=()=>{if(pending)return;if(run||$('mode').value==='game'){void startGame();return;}position=0;fade=null;playing=true;if(!queue.length){queue=[activeClip.id];qindex=0;}setPlayUI();};
$('pause').onclick=async()=>{
  if(postIdle){playing=!playing;redraw=true;setPlayUI();return;}
  if(run){
    try{if(playing){await audio.suspend();playing=false;}else{await audio.resume();playing=true;}}catch(e){notice(e.message);}
  }else if($('mode').value==='game'){await startGame();}
  else if(!playing){if(!queue.length||position>=activeClip.duration){playMotion([activeClip.id],'single');}else playing=true;}
  else playing=false;
  redraw=true;
  setPlayUI();
};
$('mode').onchange=rebuildMode;
$('auto').onchange=setPlayUI;
$('space').onclick=()=>manual();
$('miss').onclick=()=>manual(true);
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
