import { readGamePrefs } from './game-prefs';
export type Key = 'space'|'up'|'left'|'right'|'down';
export type Cluster = 'space'|'pad';
export type PulsePrefs = {space:{size:number;edge:number;lift:number};pad:{size:number;edge:number;lift:number;gap:number};swap:boolean;ice:boolean;marks:boolean;assistRadius:number;priority:Cluster};
export const PULSE_PREF_KEY='audition.pulseControls.v1';
export const defaultPulsePrefs=():PulsePrefs=>({space:{size:100,edge:6,lift:50},pad:{size:100,edge:16,lift:50,gap:100},swap:false,ice:false,marks:true,assistRadius:10,priority:'pad'});
const clamp=(n:number,min:number,max:number)=>Math.min(Math.max(min,max),Math.max(min,Math.round(n)));
const finite=(v:unknown,base:number,min:number,max:number)=>typeof v==='number'&&Number.isFinite(v)?clamp(v,min,max):base;
export function normalizePulsePrefs(raw:unknown):PulsePrefs {
 const x=(raw&&typeof raw==='object'?raw:{}) as Partial<PulsePrefs>;const d=defaultPulsePrefs();
 for(const k of ['space','pad'] as const){const p=x[k],v=d[k];v.size=finite(p?.size,v.size,65,180);v.edge=finite(p?.edge,v.edge,4,95);v.lift=finite(p?.lift,v.lift,0,100)}
 d.priority=x.priority==='space'?'space':'pad';d.pad.gap=finite(x.pad?.gap,d.pad.gap,50,163);d.swap=x.swap===true;d.ice=x.ice===true;d.marks=x.marks!==false;d.assistRadius=finite(x.assistRadius,d.assistRadius,0,16);return d;
}
export function readPulsePrefs(storage:Pick<Storage,'getItem'>|null):PulsePrefs {
 try{const raw=storage?.getItem(PULSE_PREF_KEY);if(raw!==null&&raw!==undefined)return normalizePulsePrefs(JSON.parse(raw))}catch{}
 const legacy=readGamePrefs(storage);const d=defaultPulsePrefs();d.swap=legacy.layout==='dpad-left';if(legacy.size==='large'){d.space.size=115;d.pad.size=110}d.pad.gap=clamp(100+legacy.spacing*1.8,50,163);return d;
}
export function writePulsePrefs(storage:Pick<Storage,'setItem'>|null,value:PulsePrefs){try{if(!storage)return false;storage.setItem(PULSE_PREF_KEY,JSON.stringify(normalizePulsePrefs(value)));return true}catch{return false}}
export function clearPulsePrefs(storage:Pick<Storage,'removeItem'>|null){try{if(!storage)return false;storage.removeItem(PULSE_PREF_KEY);return true}catch{return false}}
export type Rect={x:number;y:number;width:number;height:number};
export type PulseLayout={space:Rect;pad:Rect;keys:Record<Key,Rect>;hub:{x:number;y:number;radius:number};d:number;r:number;sw:number;dia:number;dock:number;extra:number};
// Positions in the actual safe gameplay dock. No stage/song clock information enters geometry.
export function pulseLayout(w:number,h:number,prefs:PulsePrefs,priority:Cluster=normalizePulsePrefs(prefs).priority):PulseLayout {
 w=Math.max(1,Math.floor(w));h=Math.max(1,Math.floor(h));const p=normalizePulsePrefs(prefs);
 const av=w-16,u=Math.min(w,440)/390,sw=Math.round(142*u),dia=Math.round(56*u);
 const minP=Math.min(44,Math.max(14,Math.floor((Math.min(h-20,av-80)-6)/3))),minS=Math.min(96,Math.max(24,av-3*minP-6));
 let width=clamp(sw*p.space.size/100,minS,Math.min(av-3*minP-6,195));let d=clamp(dia*p.pad.size/100,minP,Math.min(74,(h-18)/3));
 let extra=clamp((p.pad.gap-50)*.16,3,18);let available=Math.min(h-14,av-width);
 if(priority==='pad'&&available<3*d+2*extra){width=Math.max(minS,Math.min(width,av-3*d-2*extra));available=Math.min(h-14,av-width)}
 d=Math.max(minP,Math.min(d,Math.floor((available-6)/3)));extra=Math.max(3,Math.min(extra,Math.floor((available-3*d)/2)));
 const r=d+extra,pw=d+2*r,ph=pw,sh=clamp(width*.505,Math.min(56,h-14),Math.min(90,h-14));
 let room=w-width-pw-8;let se=clamp(p.space.edge,4,Math.min(95,room-4)),pe=clamp(p.pad.edge,4,Math.min(95,room-4));
 if(se+pe>room){if(priority==='space')pe=room-se;else se=room-pe}
 const bottom=(height:number,lift:number)=>clamp((h-height-14)*lift/100+8,8,h-height-6);
 const space={x:p.swap?w-width-se:se,y:h-sh-bottom(sh,p.space.lift),width,height:sh};
 const pad={x:p.swap?pe:w-pw-pe,y:h-ph-bottom(ph,p.pad.lift),width:pw,height:ph};
 const key=(x:number,y:number):Rect=>({x:pad.x+x,y:pad.y+y,width:d,height:d});
 return {space,pad,keys:{space,up:key(r,0),left:key(0,r),right:key(2*r,r),down:key(r,2*r)},hub:{x:pad.x+pw/2,y:pad.y+ph/2,radius:pw*.18/Math.sqrt(2)+4},d,r,sw,dia,dock:h,extra};
}
// Clamp stored size/edge/gap requests to the actual chosen geometry where representable
// at the saved device dimensions. Do not silently rephase the visible arrangement.
export function fitPulsePrefs(w:number,h:number,requested:PulsePrefs):PulsePrefs {
 const p=normalizePulsePrefs(requested),goal=pulseLayout(w,h,p),signature=JSON.stringify(goal);
 const actualEdge=(k:Cluster)=>Math.round((k==='space')!==p.swap?goal[k].x:Math.floor(w)-goal[k].x-goal[k].width);
 const tryFit=(next:PulsePrefs)=>JSON.stringify(pulseLayout(w,h,next))===signature?next:null;
 let fit=p;
 for(const k of ['space','pad'] as const){
  const value=Math.round(100*(k==='space'?goal.space.width/goal.sw:goal.d/goal.dia));
  // Percent steps cannot express every integer px; keep requested value if needed.
  const bounded=normalizePulsePrefs({...fit,[k]:{...fit[k],size:value}});
  fit=tryFit(bounded)??fit;
  const edge=normalizePulsePrefs({...fit,[k]:{...fit[k],edge:actualEdge(k)}});
  fit=tryFit(edge)??fit;
 }
 const gap=normalizePulsePrefs({...fit,pad:{...fit.pad,gap:Math.round(50+goal.extra/.16)}});
 return tryFit(gap)??fit;
}
export function edgeDistance(x:number,y:number,b:Rect){const r=b.height/2;return Math.hypot(Math.max(0,Math.abs(x-b.x-b.width/2)-(b.width/2-r)),y-b.y-r)-r}
export function resolvePulseTouch(x:number,y:number,layout:PulseLayout,width:number,height:number,radius:number):{key:Key|null;distance:number;nearest:Key|null;assisted:boolean} {
 if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>=width||y>=height)return {key:null,distance:Infinity,nearest:null,assisted:false};
 const all=(Object.entries(layout.keys) as [Key,Rect][]).map(([key,rect])=>({key,d:edgeDistance(x,y,rect)})).sort((a,b)=>a.d-b.d);const [first,second]=all;
 if(first.d<=0)return {key:first.key,distance:0,nearest:first.key,assisted:false};
 const inHub=Math.abs(x-layout.hub.x)+Math.abs(y-layout.hub.y)<=layout.hub.radius;
 const rescued=!inHub&&radius>0&&first.d<=clamp(radius,0,16)&&second.d-first.d>=3;
 return {key:rescued?first.key:null,distance:first.d,nearest:first.key,assisted:rescued};
}
