"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { Judgement } from "../game/types";
import { JUDGEMENT_CANVAS_WIDTH, JUDGEMENT_CANVAS_HEIGHT, judgementVisualText, paintJudgementVisual } from "./judgement-visual";

type JudgementLabelProps = {
  judgement: Judgement;
  perfectStreak: number;
};

/** Legacy callers that preloaded bitmap artwork now have no image assets to load. */
export const JUDGEMENT_ARTWORK_SOURCES: readonly string[] = [];

export default function JudgementLabel({ judgement, perfectStreak }: JudgementLabelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendered,setRendered] = useState(false);
  const {word,multiplier}=judgementVisualText(judgement,perfectStreak);
  useLayoutEffect(()=>{
    try {
      const ctx=canvasRef.current?.getContext("2d");
      if (!ctx) { setRendered(false);return; }
      paintJudgementVisual(ctx,judgement,perfectStreak);setRendered(true);
    } catch { setRendered(false); }
  },[judgement,perfectStreak]);
  const label=multiplier?word+" "+multiplier:word;
  // Same color/weight and a width-bound fallback even for long genuine streaks.
  const fallbackUnits=Math.max(1,word.length+(multiplier?multiplier.length*.84+.5:0));
  const fallbackSize=`min(7vw, 38px, ${64/fallbackUnits}vw, ${340/fallbackUnits}px)`;

  return (
    <div className={"judgement judgement-v2 judgement-"+judgement} role="status" aria-live="polite" aria-label={label}>
      <canvas ref={canvasRef} className="judgement-v2-canvas" width={JUDGEMENT_CANVAS_WIDTH} height={JUDGEMENT_CANVAS_HEIGHT}
        aria-hidden="true" hidden={!rendered}/>
      {!rendered&&<span className="judgement-v2-fallback" style={{fontSize:fallbackSize}} aria-hidden="true">{word}{multiplier&&<b> {multiplier}</b>}</span>}
    </div>
  );
}
