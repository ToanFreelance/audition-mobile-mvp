import type { Judgement } from "../game/types";

/** Golden Sport typography: the same transparent painter for the main player
 * and every guest. No image/font fetch, particles or per-frame canvas work. */
export const JUDGEMENT_CANVAS_WIDTH = 768;
export const JUDGEMENT_CANVAS_HEIGHT = 192;
export const REMOTE_JUDGEMENT_CANVAS_WIDTH = 384;
export const REMOTE_JUDGEMENT_CANVAS_HEIGHT = 96;
const palettes = {
  perfect: { light: "#fff9c7", color: "#ffd537", dark: "#be6b12", rim: "#fff6d3" },
  great: { light: "#ebffca", color: "#9af047", dark: "#287e18", rim: "#ecffd7" },
  cool: { light: "#ddfbff", color: "#56ddf4", dark: "#146db9", rim: "#e4fbff" },
  bad: { light: "#ffe4bd", color: "#ff995f", dark: "#963e2b", rim: "#ffe3cd" },
  miss: { light: "#ffe0e1", color: "#ff495a", dark: "#a71734", rim: "#ffe6e8" },
} as const;
type Palette = { light: string; color: string; dark: string; rim: string };

export function judgementVisualText(judgement: Judgement, perfectStreak?: number) {
  const multiplier = judgement === "perfect" && typeof perfectStreak === "number" &&
    Number.isSafeInteger(perfectStreak) && perfectStreak > 1 ? "x" + perfectStreak : "";
  return { word: judgement.toUpperCase(), multiplier };
}

const font = (size: number) => `900 ${size}px "Arial Black", Arial, sans-serif`;
// Font choice is system-local. Condense and skew the outline explicitly so a
// device without Arial Black still retains the same sports-letter silhouette.
const squeeze = .80, skew = -.15;
const wordSize = 132, multiplierSize = 98;
function glyphMetrics(ctx: CanvasRenderingContext2D, text: string, size: number) {
  ctx.font=font(size);
  const m=ctx.measureText(text);
  const positive=(v:number|undefined,fallback:number)=>typeof v==="number"&&Number.isFinite(v)&&v>=0?v:fallback;
  const ascent=positive(m.actualBoundingBoxAscent,size*.82)||size*.82;
  const descent=positive(m.actualBoundingBoxDescent,size*.15);
  const left=positive(m.actualBoundingBoxLeft,0);
  const right=Math.max(positive(m.width,size),positive(m.actualBoundingBoxRight,0));
  return {left,right,ascent,descent,width:left+right};
}

/** One bounded drawing for each actual event. The caller alone controls expiry.
 * Original 4:1 geometry, alpha, label timing, actor anchor and streak authority
 * are unchanged. Measurement fits every accepted integer streak as text. */
export function paintJudgementVisual(ctx: CanvasRenderingContext2D, judgement: Judgement, perfectStreak?: number) {
  const width=ctx.canvas.width,height=ctx.canvas.height;
  if(!width||!height)return;
  const palette=palettes[judgement],{word,multiplier}=judgementVisualText(judgement,perfectStreak);
  ctx.save();
  try {
    ctx.clearRect(0,0,width,height);
    ctx.scale(width/JUDGEMENT_CANVAS_WIDTH,height/JUDGEMENT_CANVAS_HEIGHT);
    ctx.textAlign="left";ctx.textBaseline="alphabetic";
    ctx.lineCap="round";ctx.lineJoin="round";ctx.shadowBlur=0;
    const w=glyphMetrics(ctx,word,wordSize),m=multiplier?glyphMetrics(ctx,multiplier,multiplierSize):null;
    const gap=m?17:0,groupWidth=w.width+gap+(m?.width??0);
    const ascent=Math.max(w.ascent,m?.ascent??0),descent=Math.max(w.descent,m?.descent??0);
    const heightInk=ascent+descent;
    // Include explicit shear overhang, thick outline and short extruded shadow.
    // Keep them inside the existing local/remote packed rectangle.
    const fitted=Math.min(1, (JUDGEMENT_CANVAS_WIDTH-68)/Math.max(1,squeeze*groupWidth+Math.abs(skew)*heightInk),
      (JUDGEMENT_CANVAS_HEIGHT-36)/Math.max(1,heightInk));
    const logicalWidth=squeeze*groupWidth+Math.abs(skew)*heightInk;
    const centerX=JUDGEMENT_CANVAS_WIDTH/2;
    const baseline=(JUDGEMENT_CANVAS_HEIGHT-heightInk*fitted)/2+ascent*fitted-3;
    ctx.translate(centerX-logicalWidth*fitted/2+Math.abs(skew)*descent*fitted,baseline);
    ctx.scale(fitted,fitted);
    ctx.transform(squeeze,0,skew,1,0,0);
    const draw=(text:string,size:number,x:number,metrics:ReturnType<typeof glyphMetrics>)=>{
      ctx.font=font(size);
      // Compact depth plus a crisp, light outline: no enclosing ellipse/glow.
      ctx.strokeStyle="#100b23";ctx.lineWidth=Math.max(7,size*.12);
      ctx.fillStyle="#100b23";
      ctx.strokeText(text,x+3,7);ctx.fillText(text,x+3,7);
      ctx.strokeStyle="#211329";ctx.lineWidth=Math.max(6,size*.10);
      ctx.strokeText(text,x,0);
      ctx.strokeStyle=palette.rim;ctx.lineWidth=Math.max(2,size*.065);
      ctx.strokeText(text,x,0);
      const fill=ctx.createLinearGradient(0,-metrics.ascent,0,metrics.descent);
      fill.addColorStop(0,palette.light);fill.addColorStop(.40,palette.color);fill.addColorStop(1,palette.dark);
      ctx.strokeStyle=fill;ctx.lineWidth=Math.max(1.5,size*.023);ctx.strokeText(text,x,0);
      ctx.fillStyle=fill;ctx.fillText(text,x,0);
    };
    draw(word,wordSize,w.left,w);
    if(m)draw(multiplier,multiplierSize,w.width+gap+m.left,m);
  } finally { ctx.restore(); }
}

export type JudgementRect={x:number;y:number;w:number;h:number};
export type RemoteJudgementLabelAnchor={id:string;x:number;ceilingY:number;preferredCeilingY?:number};

/** Mirrors the responsive CSS main label box + visual pop clearance. */
export function localJudgementVisualBounds(width:number,height:number):JudgementRect {
  const w=Math.min(width*.74,360),h=w*JUDGEMENT_CANVAS_HEIGHT/JUDGEMENT_CANVAS_WIDTH;
  const clearance=9,centerY=height*(height>width?.56:.50);
  return {x:(width-w)/2-clearance,y:centerY-h/2-clearance,w:w+2*clearance,h:h+2*clearance};
}
const overlap=(a:JudgementRect,b:JudgementRect,gap:number)=>
  a.x<b.x+b.w+gap&&a.x+a.w+gap>b.x&&a.y<b.y+b.h+gap&&a.y+a.h+gap>b.y;

/** Constrained projected labels, one actual event per remote actor. Respect existing
 * head/nameplate rectangles, the central local legend and other remote rectangles.
 * Never attach a judgement to a different actor or keep a stale screen position. */
export function packRemoteJudgementLabels(anchors:readonly RemoteJudgementLabelAnchor[],width:number,height:number,
  rosterCount:number,obstacles:readonly JudgementRect[]) {
  const result=new Map<string,JudgementRect>();
  if(![width,height].every(Number.isFinite)||width<=0||height<=0||!Number.isInteger(rosterCount)||rosterCount<2||rosterCount>5)return result;
  const portrait=height>width, w=Math.min(portrait?104:126,Math.max(68,Math.floor((width-14)/rosterCount))),
    h=Math.round(w*REMOTE_JUDGEMENT_CANVAS_HEIGHT/REMOTE_JUDGEMENT_CANVAS_WIDTH);
  const top=Math.max(8,Math.round(height*(portrait?.19:.10))),gap=3,sideLimit=Math.min(12,w*.12);
  const occupied:JudgementRect[]=[...obstacles];
  const remaining:RemoteJudgementLabelAnchor[]=[];
  const shifts=[0,-.5,.5,-1,1];
  const ceilingsFor=(a:RemoteJudgementLabelAnchor)=>{
    const preferred=typeof a.preferredCeilingY==="number"&&Number.isFinite(a.preferredCeilingY)
      ? Math.min(a.ceilingY,a.preferredCeilingY) : a.ceilingY;
    return preferred===a.ceilingY?[preferred]:[preferred,a.ceilingY];
  };
  const boundedX=(a:RemoteJudgementLabelAnchor,x:number)=>
    x>=4&&x+w<=width-4&&Math.abs(x+w/2-a.x)<=sideLimit+1e-6;
  const latch=(a:RemoteJudgementLabelAnchor,rect:JudgementRect)=>{
    result.set(a.id,rect);occupied.push(rect);
  };

  // First retain all safe nominal rows. Filling crowded holes in a second
  // pass prevents a new fallback from stealing another actor's usual lane.
  for(const a of [...anchors].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)){
    if(!Number.isFinite(a.x)||!Number.isFinite(a.ceilingY)||result.has(a.id))continue;
    let chosen:JudgementRect|undefined;
    for(const shift of shifts){
      for(const ceiling of ceilingsFor(a)){
        for(let row=0;row<5;row++){
          const x=a.x-w/2+shift*sideLimit,y=ceiling-h-gap-row*(h+gap+3);
          const rect={x,y,w,h};
          if(y>=top&&boundedX(a,x)&&!occupied.some(b=>overlap(rect,b,gap))){chosen=rect;break;}
        }
        if(chosen)break;
      }
      if(chosen)break;
    }
    if(chosen)latch(a,chosen);else remaining.push(a);
  }

  // Only after a nominal miss, search bounded obstacle edges rather than
  // unbounded pixel scanning. Preserve width, gap and lateral cap; keep the
  // nearest available vertical lane within 1/4 viewport height and 200px
  // of the real head ceiling. No obstacle is relaxed in this fallback.
  const epsilon=1e-4;
  const findFallback=(a:RemoteJudgementLabelAnchor,fw:number,fh:number,cap:number)=>{
    let chosen:JudgementRect|undefined;
    const nearTop=Math.max(top,a.ceilingY-Math.min(200,height*.25));
    const tryXs=(xs:readonly number[])=>{
      for(const x of xs){
        if(!Number.isFinite(x)||x<4||x+fw>width-4||Math.abs(x+fw/2-a.x)>cap+1e-6)continue;
        const relevant=occupied.filter(b=>x<b.x+b.w+gap&&x+fw+gap>b.x);
        for(const ceiling of ceilingsFor(a)){
          const limit=ceiling-fh-gap;
          if(limit<nearTop)continue;
          const ys=[limit,nearTop,...relevant.map(b=>b.y-fh-gap-epsilon)]
            .filter(y=>Number.isFinite(y)&&y>=nearTop&&y<=limit)
            .sort((a,b)=>b-a);
          for(const y of ys){
            const rect={x,y,w:fw,h:fh};
            if(!relevant.some(b=>overlap(rect,b,gap))){chosen=rect;return;}
          }
        }
      }
    };
    const centerX=a.x-fw/2;
    tryXs(shifts.map(shift=>centerX+shift*cap));
    if(!chosen){
      const minX=Math.max(4,centerX-cap),maxX=Math.min(width-4-fw,centerX+cap);
      if(minX<=maxX){
        // X feasibility changes only at an obstacle boundary within the
        // actor's tiny permitted lateral interval. Try those edges and caps.
        const xs=[minX,maxX,...occupied.flatMap(b=>[b.x-fw-gap-epsilon,b.x+b.w+gap+epsilon])]
          .filter(x=>Number.isFinite(x)&&x>=minX&&x<=maxX)
          .sort((a,b)=>Math.abs(a-centerX)-Math.abs(b-centerX)||a-b);
        tryXs(xs);
      }
    }
    return chosen;
  };
  for(const a of remaining){
    if(result.has(a.id))continue;
    const chosen=findFallback(a,w,h,sideLimit);
    if(chosen)latch(a,chosen);
  }

  // Last resort only: all normal-width placements are fixed before compact
  // labels can consume a gap. Try two readable candidate sizes, never
  // enlarge a nominally small label or shrink below 76 CSS px here.
  // Same head identity, original safety gap and tighter/equal lateral cap;
  // the existing Sprite scales its already-painted texture without upload.
  for(const a of remaining){
    if(result.has(a.id))continue;
    for(const compactWidth of [92,76]){
      if(compactWidth>=w)continue;
      const compactHeight=Math.round(compactWidth*REMOTE_JUDGEMENT_CANVAS_HEIGHT/REMOTE_JUDGEMENT_CANVAS_WIDTH);
      const chosen=findFallback(a,compactWidth,compactHeight,Math.min(sideLimit,compactWidth*.12));
      if(chosen){latch(a,chosen);break;}
    }
  }
  return result;
}

type HudDOMRect={left:number;top:number;width:number;height:number};
/** Convert actual cached CSS viewport rectangles into renderer coordinates.
 * Called on layout/size observation, never from an animation frame.
 * Include a small edge clearance for antialiased/shadowed HUD boundaries. */
export function projectedHudObstacles(stage:HudDOMRect,items:readonly HudDOMRect[],
  width:number,height:number):JudgementRect[]|null {
  if(![stage.left,stage.top,stage.width,stage.height,width,height].every(Number.isFinite)||
    stage.width<=0||stage.height<=0||width<=0||height<=0)return null;
  const sx=width/stage.width,sy=height/stage.height,out:JudgementRect[]=[];
  for(const r of items){
    if(![r.left,r.top,r.width,r.height].every(Number.isFinite))return null;
    if(r.width<=0||r.height<=0)continue; // hidden layout item
    const left=Math.max(0,(r.left-stage.left)*sx-2),right=Math.min(width,(r.left+r.width-stage.left)*sx+2),
      top=Math.max(0,(r.top-stage.top)*sy-2),bottom=Math.min(height,(r.top+r.height-stage.top)*sy+2);
    if(right>left&&bottom>top)out.push({x:left,y:top,w:right-left,h:bottom-top});
  }
  return out;
}
