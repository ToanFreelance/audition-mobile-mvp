"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import NextImage from "next/image";
import Stage3D from "../Stage3D";
import AuditionGauge from "../AuditionGauge";
import GameCommandTokenVisual from "../GameCommandTokenVisual";
import JudgementLabel from "../JudgementLabel";
import { resolveWaitingRoomIdentity } from "../entry/entry-room-identity";
import { resolveBossPracticeEnsemble } from "../character/gameplay-ensemble";
import type { CharacterPresentationEvent } from "../character/character-types";
import { BOSS_PRACTICE_TEST_ENABLED } from "../../multiplayer/boss-practice-contract";
import { LocalBossPracticeSession, type BossPracticeResult } from "../../multiplayer/boss-practice-session";
import { describeSharedTurn } from "../../multiplayer/determinism";
import { SCORE_ZONE_START, SCORE_ZONE_END } from "../../game/rhythm";
import { renderedArrowDirection } from "../../game/solo-easy";
import type { Direction } from "../../game/types";
import { configureSharedPlaybackSession, createWebAudioContext, primeReviewedAudioContext,
  verifyReviewedAudioGestureClock, WebAudioTransport } from "../../game/web-audio-transport";
import { BOSS_PRACTICE_REVIEWED_AUDIO, BOSS_PRACTICE_STAGE_ID, prepareBossPracticeContent, runBossPreparationStep, BOSS_PREPARATION_STEP_LABELS, type BossPreparationStep } from "./boss-practice-content";
import styles from "../multiplayer/LiveMultiplayerGameplay.module.css";
import practiceStyles from "./BossPracticeScreen.module.css";

type Content = Awaited<ReturnType<typeof prepareBossPracticeContent>>;
type Snapshots=ReturnType<LocalBossPracticeSession["snapshots"]>;
type Phase="loading"|"ready"|"starting"|"playing"|"ended"|"error";
type OwnedRun={generation:number; context:AudioContext; transport:WebAudioTransport|null;
  session:LocalBossPracticeSession|null; raf:number; prime:(()=>void)|null; cancelSource:(()=>void)|null};
const DIRS:readonly Direction[]=["left","up","down","right"];
const fmt=(ms:number)=>Math.floor(Math.max(0,ms)/60000)+":"+String(Math.floor(Math.max(0,ms)/1000)%60).padStart(2,"0");

export default function BossPracticeScreen(){
  if(!BOSS_PRACTICE_TEST_ENABLED)return <main className={practiceStyles.shell}><h1>Boss hiện đại</h1><p>Sắp ra mắt.</p><a href="/rooms">Về danh sách phòng</a></main>;
  return <PracticeLifetime/>;
}

function PracticeLifetime(){
  const [attempt,setAttempt]=useState(0),[phase,setPhase]=useState<Phase>("loading"),[content,setContent]=useState<Content|null>(null);
  const [step,setStep]=useState<BossPreparationStep>("profile");
  const [error,setError]=useState(""),[scene,setScene]=useState<"loading"|"ready"|"unavailable">("loading");
  const [snapshots,setSnapshots]=useState<Snapshots|null>(null),[result,setResult]=useState<BossPracticeResult|null>(null);
  const [humanEvent,setHumanEvent]=useState<CharacterPresentationEvent|null>(null),[stall,setStall]=useState(false);
  const generation=useRef(0),runRef=useRef<OwnedRun|null>(null),starting=useRef(false),routeActive=useRef(false);
  const prepareAbort=useRef<AbortController|null>(null);
  const bossDispatch=useRef<((id:string,event:CharacterPresentationEvent)=>void)|null>(null);
  const cleanup=useCallback(()=>{
    starting.current=false;
    const run=runRef.current;runRef.current=null;
    if(!run)return;
    if(run.raf)cancelAnimationFrame(run.raf);
    run.session?.stop();run.prime?.();run.cancelSource?.();
    if(run.transport)void run.transport.destroy().catch(()=>{}).finally(()=>{if(run.context.state!=="closed")void run.context.close().catch(()=>{});});
    else if(run.context.state!=="closed")void run.context.close().catch(()=>{});
  },[]);
  useEffect(()=>{
    const id=++generation.current;let active=true,pageHidden=false;routeActive.current=true;
    const controller=new AbortController();prepareAbort.current=controller;
    const current=()=>active&&routeActive.current&&generation.current===id;
    setStep("profile");setPhase("loading");setContent(null);setError("");setScene("loading");setSnapshots(null);setResult(null);setHumanEvent(null);setStall(false);
    void (async()=>{
      try{
        const onStep=(next:BossPreparationStep)=>{if(current())setStep(next);};
        const own=await runBossPreparationStep("profile",controller.signal,resolveWaitingRoomIdentity,onStep);
        if(!current())return;
        if(own.kind!=="account"){window.location.replace("/auth?next="+encodeURIComponent("/practice/boss"));return;}
        if(!own.identity)throw Error("Hãy tạo nhân vật trước khi luyện tập.");
        const next=await prepareBossPracticeContent(own.identity,controller.signal,onStep);
        if(!current())return;
        setContent(next);setPhase("ready");
      }catch(cause){if(current()){setError(cause instanceof Error?cause.message:"Không chuẩn bị được luyện tập.");setPhase("error");}}
    })();
    const pagehide=()=>{pageHidden=true;controller.abort();active=false;routeActive.current=false;sceneScope.current=null;generation.current++;cleanup();};
    const pageshow=()=>{
      if(!pageHidden)return;
      pageHidden=false;
      // BFCache restore must repeat authenticated own-profile/content
      // preparation; it never revives the prior local transport/session.
      routeActive.current=false;setContent(null);setSnapshots(null);setResult(null);setPhase("loading");setAttempt(x=>x+1);
    };
    const visibility=()=>{
      if(document.visibilityState==="visible"||!runRef.current||runRef.current.session?.result)return;
      active=false;routeActive.current=false;generation.current++;cleanup();setError("Luyện tập bị gián đoạn khi rời màn hình. Hãy bắt đầu lại.");setPhase("error");
    };
    window.addEventListener("pagehide",pagehide);window.addEventListener("pageshow",pageshow);document.addEventListener("visibilitychange",visibility);
    return()=>{controller.abort();if(prepareAbort.current===controller)prepareAbort.current=null;active=false;routeActive.current=false;generation.current++;window.removeEventListener("pagehide",pagehide);window.removeEventListener("pageshow",pageshow);document.removeEventListener("visibilitychange",visibility);cleanup();};
  },[attempt,cleanup]);
  const ensemble=useMemo(()=>content?resolveBossPracticeEnsemble(content.manifest,"practice-human"):null,[content]);
  const sceneScope=useRef<string|null>(null);sceneScope.current=content?.manifest.matchId??null;
  useEffect(()=>{
    if(phase!=="ready"||scene!=="loading"||!content)return;
    const id=generation.current,scope=content.manifest.matchId;
    const timer=setTimeout(()=>{
      if(routeActive.current&&generation.current===id&&sceneScope.current===scope){
        // Never pretend 3D ready on a timeout. An explicit failed scene is
        // still handled by the existing truthful non-3D practice fallback.
        sceneScope.current=null;routeActive.current=false;setError("Quá thời gian tải sân khấu và hai nhân vật. Hãy thử lại.");setPhase("error");
      }
    },90_000);
    return()=>clearTimeout(timer);
  },[phase,scene,content]);
  const getSongTimeMs=useCallback(()=>runRef.current?.transport?.getCurrentTimeMs()??0,[]);
  const start=async()=>{
    if(!routeActive.current||starting.current||runRef.current||phase!=="ready"||!content||scene==="loading"||
      document.visibilityState!=="visible")return;
    starting.current=true;setPhase("starting");setError("");
    const id=generation.current;
    let owned:OwnedRun|null=null;
    const current=()=>routeActive.current&&owned!==null&&runRef.current===owned&&generation.current===id&&document.visibilityState==="visible";
    try{
      configureSharedPlaybackSession();
      const context=createWebAudioContext();
      owned={generation:id,context,transport:null,session:null,raf:0,prime:null,cancelSource:null};
      runRef.current=owned;
      owned.prime=primeReviewedAudioContext(context,{freshContext:true});
      await verifyReviewedAudioGestureClock(context,current);
      if(!current())return;
      const transport=new WebAudioTransport(content.music.audioUrl,context,"no-store",BOSS_PRACTICE_REVIEWED_AUDIO);
      owned.transport=transport;
      await transport.prepare();
      if(!current())return;
      if(!transport.matchesReviewedTransportIdentity(BOSS_PRACTICE_REVIEWED_AUDIO)||
        Math.abs(transport.durationMs-BOSS_PRACTICE_REVIEWED_AUDIO.durationMs)>1)
        throw Error("Không xác minh được audio luyện tập.");
      const session=new LocalBossPracticeSession(content.manifest,transport,{onPresentation:(participant,event)=>{
        if(!current())return;
        if(participant==="practice-human")setHumanEvent(event);
        else if(participant==="practice-boss")bossDispatch.current?.(participant,event);
      }});
      owned.session=session;
      const contextNow=await transport.getSchedulingContextTimeSec(current,"schedule");
      if(!current())return;
      // Isolated local scheduled onset, never an invented server epoch.
      const localDeadline=performance.now()+1000;
      const cancel=await transport.playAtContextTime(contextNow+1,0,localDeadline,current);
      if(!current()){if(typeof cancel==="function")cancel();return;}
      owned.cancelSource=typeof cancel==="function"?cancel:null;
      owned.prime?.();owned.prime=null;
      session.start();setPhase("playing");setSnapshots(session.snapshots());
      let lastSongMs=0,lastProgress=localDeadline;
      const frame=()=>{
        if(!current()||!owned)return;
        try{
          session.tick();const values=session.snapshots();setSnapshots(values);
          if(session.result){
            setResult(session.result);setPhase("ended");setStall(false);owned.raf=0;
            return;
          }
          const now=performance.now(),songMs=values.human.songTimeMs;
          if(songMs>lastSongMs+.5){lastSongMs=songMs;lastProgress=now;}
          setStall(now-lastProgress>3000);
          owned.raf=requestAnimationFrame(frame);
        }catch(cause){cleanup();setError(cause instanceof Error?cause.message:"Luyện tập bị gián đoạn.");setPhase("error");}
      };
      owned.raf=requestAnimationFrame(frame);
    }catch(cause){
      if(id===generation.current&&(!owned||runRef.current===owned)){
        cleanup();setError(cause instanceof Error?cause.message:"Không khởi động được audio.");setPhase("error");
      }
    }
  };
  const pressDirection=(direction:Direction)=>{runRef.current?.session?.handleHumanDirection(direction);};
  const pressSpace=()=>{runRef.current?.session?.handleHumanSpace();};
  const phaseRef=useRef(phase);phaseRef.current=phase;
  useEffect(()=>{
    const onKey=(event:KeyboardEvent)=>{
      if(phaseRef.current!=="playing"||event.repeat||event.altKey||event.metaKey||event.ctrlKey||event.shiftKey)return;
      if(event.target instanceof HTMLElement&&(event.target.isContentEditable||["INPUT","TEXTAREA","BUTTON","SELECT"].includes(event.target.tagName)))return;
      if(event.code==="Space"){event.preventDefault();runRef.current?.session?.handleHumanSpace();return;}
      const direction=({ArrowUp:"up",ArrowLeft:"left",ArrowDown:"down",ArrowRight:"right"} as const)[event.code as "ArrowUp"|"ArrowLeft"|"ArrowDown"|"ArrowRight"];
      if(direction){event.preventDefault();runRef.current?.session?.handleHumanDirection(direction);}
    };
    window.addEventListener("keydown",onKey);return()=>window.removeEventListener("keydown",onKey);
  },[]);
  const back=()=>{prepareAbort.current?.abort();routeActive.current=false;sceneScope.current=null;generation.current++;cleanup();window.location.replace("/rooms");};
  const replay=()=>{prepareAbort.current?.abort();routeActive.current=false;sceneScope.current=null;generation.current++;cleanup();setContent(null);setPhase("loading");setAttempt(x=>x+1);};
  if(phase==="loading")return <main className={practiceStyles.loading}><section className={practiceStyles.loadingCard}><strong role="status">Đang chuẩn bị luyện tập AI Boss…</strong><p>{BOSS_PREPARATION_STEP_LABELS[step]}…</p><button onClick={back}>Về danh sách phòng</button></section></main>;
  if(!content||!ensemble||ensemble.error||phase==="error")return <main className={practiceStyles.shell}>
    <h1>Luyện tập · AI Boss</h1><p role="alert">{error||ensemble?.error||"Không thể tải luyện tập."}</p>
    <button onClick={replay}>Thử lại</button><button onClick={back}>Về danh sách phòng</button></main>;
  const human=snapshots?.human,boss=snapshots?.boss;
  const command=human?.commandVisible?describeSharedTurn(content.manifest,human.activeCommandTurn).command:[];
  const humanScore=human?.stats.score??0,bossScore=boss?.stats.score??0;
  const judgementVisible=human?.lastJudgement&&human.judgementAtSongTimeMs!==null&&human.songTimeMs-human.judgementAtSongTimeMs>=0&&human.songTimeMs-human.judgementAtSongTimeMs<950;
  return <main className="audition-page" data-testid="boss-practice" data-practice-phase={phase}>
    <section className={`audition-stage ${styles.nameLayoutScope}`}>
      <div data-testid="practice-stage" data-stage-ready={scene==="ready"?"1":"0"}>
        <Stage3D selectedStageId={BOSS_PRACTICE_STAGE_ID} ensemble={ensemble}
          ensembleScores={{"practice-human":humanScore,"practice-boss":bossScore}}
          remotePresentationDispatchRef={bossDispatch} characterEvent={humanEvent}
          getSongTimeMs={getSongTimeMs} bpm={content.manifest.gameplay.bpmExact}
          isPlaying={phase==="playing"} matchCameraMode="auto" cameraPreset="center" skipIntroCamera
          cinematicMatchId={content.manifest.matchId}
          onPresentationReady={()=>{if(routeActive.current&&sceneScope.current===content.manifest.matchId)setScene(previous=>previous==="unavailable"?previous:"ready");}} onPresentationFailure={()=>{if(routeActive.current&&sceneScope.current===content.manifest.matchId)setScene("unavailable");}}/>
      </div>
      <div className={practiceStyles.top}>
        <strong>Luyện tập · AI Boss</strong><span>Flying Temple · {fmt(human?.songTimeMs??0)} / {fmt(BOSS_PRACTICE_REVIEWED_AUDIO.durationMs)}</span>
        <button onClick={()=>{if(phase!=="playing"||window.confirm("Rời trận luyện tập?"))back();}}>Rời</button>
      </div>
      {scene==="unavailable"&&<small className={practiceStyles.notice}>Không thể hiển thị 3D trên thiết bị này. Không tính kiểm thử animation.</small>}
      {phase==="ready"||phase==="starting"?
        <div className={practiceStyles.startPanel}><h2>Đấu với AI Boss</h2><p>Không có xếp hạng tài khoản hay phần thưởng.</p>
          {scene==="loading"&&<p role="status">Đang chuẩn bị sân khấu và hai nhân vật…</p>}
          <button disabled={phase==="starting"||scene==="loading"} onClick={()=>void start()}>
            {phase==="starting"?"Đang xác minh và tải audio…":scene==="unavailable"?"Bắt đầu (không 3D)":"Bắt đầu"}
          </button>
        </div>:
        <>
          <div className={`level-panel ${styles.gameplayScorePanel}`}><strong data-testid="practice-score">{humanScore.toLocaleString("vi-VN")}</strong></div>
          <div className="leaderboard" aria-label="Điểm luyện tập cục bộ">
            {[{id:"practice-human",label:content.manifest.participants[0].displayName,score:humanScore},{id:"practice-boss",label:"AI Boss",score:bossScore}]
              .sort((a,b)=>b.score-a.score).map((row,i)=><div className="rank-line blue" key={row.id}><b>{humanScore===bossScore?1:i+1}</b><span className="avatar" aria-hidden="true"/><span className="rank-copy"><span>{row.label}</span><strong>{row.score.toLocaleString("vi-VN")}</strong></span></div>)}
          </div>
          {judgementVisible&&human?.lastJudgement&&phase==="playing"&&<JudgementLabel key={human.judgementAtSongTimeMs} judgement={human.lastJudgement} perfectStreak={human.perfectStreak??0}/>}
          {stall&&phase==="playing"&&<div className="audio-error" role="alert"><strong>Audio chưa tiến</strong><span>Chờ đồng hồ WebAudio, không phát bù hoặc giả lập điểm.</span></div>}
          {human&&phase==="playing"&&<>
            <div className={`command-zone ${human.songTimeMs>=4000?"visible":"pre-intro"}`}>
              <div className={`command-label ${human.activeCommandIsFinish&&human.commandVisible?"finish":"normal"} ${styles.gameplayCommandLabel}`}>
                <span>LEVEL <b>{human.activeCommandLevel}</b>{human.activeCommandIsFinish&&human.commandVisible?" · FINISH MOVE":""}</span>
              </div>
              <div className="command-strip">{command.map((token,i)=>{
                const completed=i<human.completedDirections,target=i===human.completedDirections;
                const direction=renderedArrowDirection(token,completed);
                return <div key={`${human.activeCommandTurn}-${i}`} className={`command-key ${completed?"done":""} ${token.reverse?"reverse":""} ${target?"target":""}`}>
                  <GameCommandTokenVisual direction={direction} state={completed?"completed":token.reverse?"reverse":"normal"} target={target} visualId={`practice-${human.activeCommandTurn}-${i}`}/>
                </div>;
              })}</div>
              <div className="gameplay-gauge-hit-area"><AuditionGauge bpm={content.manifest.gameplay.bpmExact} value={human.gaugePercent}
                spaceStartMs={content.manifest.gameplay.spaceStartMs} currentTimeMs={human.songTimeMs} zoneStart={SCORE_ZONE_START} zoneEnd={SCORE_ZONE_END}/></div>
            </div>
            <div className="mobile-controls" data-control-layout="space-left" data-control-size={0}>
              <button className="space-control" aria-label="SPACE" onPointerDown={e=>{e.preventDefault();pressSpace();}} onClick={e=>{if(e.detail===0)pressSpace();}}>
                <NextImage className="portrait-space-art" src="/ui/controls/portrait-space-from-sketch.png" alt="" width={315} height={150} unoptimized draggable={false}/>
              </button>
              <div className="dpad-control">
                <NextImage className="portrait-dpad-art" src="/ui/controls/portrait-dpad-from-sketch.png" alt="" width={206} height={190} unoptimized draggable={false}/>
                {DIRS.map(d=><button className={`dpad-${d}`} key={d} aria-label={d} onPointerDown={e=>{e.preventDefault();pressDirection(d);}} onClick={e=>{if(e.detail===0)pressDirection(d);}}/>)}
              </div>
            </div>
          </>}
        </>
      }
      {phase==="ended"&&result&&<section className={styles.resultsOverlay} aria-label="Kết quả luyện tập">
        <div className={styles.resultsPanel}><h1 className={styles.resultsTitle}>Kết quả luyện tập</h1>
          <h2>{result.winner==="tie"?"Hòa":result.winner==="human"?"Bạn thắng!":"AI Boss thắng"}</h2>
          <p>Điểm bạn: {result.human.score.toLocaleString("vi-VN")} · AI Boss: {result.boss.score.toLocaleString("vi-VN")}</p>
          <dl className={styles.resultsJudgments}>{(["perfect","great","cool","bad","miss"] as const).map(j=><div key={j}><dt>{j}</dt><dd>{result.human[j]} – {result.boss[j]}</dd></div>)}</dl>
          <p>Max Perfect Streak: {result.humanMaxPerfectStreak} · AI: {result.bossMaxPerfectStreak}</p>
          <p>Chỉ là kết quả luyện tập, không có phần thưởng.</p>
          <button className={practiceStyles.action} onClick={replay}>Chơi lại</button><button className={practiceStyles.action} onClick={back}>Về danh sách phòng</button>
        </div>
      </section>}
    </section>
  </main>;
}
