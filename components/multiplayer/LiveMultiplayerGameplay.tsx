"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import NextImage from "next/image";
import AuditionGauge from "../AuditionGauge";
import { useLiveHudArt } from "./use-live-hud-art";
import GameCommandTokenVisual, { preloadCommandTokenAtlas } from "../GameCommandTokenVisual";
import JudgementLabel from "../JudgementLabel";
import Stage3D from "../Stage3D";
import { isCapturedPortrait } from "../../multiplayer/results-scoreboard";
import { gameplayPortraitLookKey } from "./waiting-room-portrait";
import PulseControls from "../controls/PulseControls";
import {usePulseControls} from "../controls/usePulseControls";
import PortraitGameMenu from "../PortraitGameMenu";
import { clearGamePrefs, GAME_PREFS_DEFAULTS, gamePrefsStorage, normalizeControlSpacing,
  readGamePrefs, setGamePref, clearMusicVolumePref, MUSIC_VOLUME_DEFAULT, readMusicVolume, setMusicVolumePref, readMatchCameraMode, setMatchCameraMode, clearMatchCameraMode, type MatchCameraMode, type CameraPreset, type ControlLayout, type ControlSize } from "../settings/game-prefs";
import { SCORE_ZONE_END, SCORE_ZONE_START } from "../../game/runtime";
import { renderedArrowDirection } from "../../game/solo-easy";
import type { WebAudioTransport } from "../../game/web-audio-transport";
import type { ArrowToken, Direction, GameStats } from "../../game/types";
import {BOSS_ROOM_MODE,isOfficialBossFrozenRoster} from "../../multiplayer/boss-room-contract";
import {computeOfficialBossTranscript,createOfficialBossProjection,type OfficialBossTranscript} from "../../multiplayer/gameplay-runtime";
import { resolveGameplayEnsemble } from "../character/gameplay-ensemble";
import { createMultiplayerCharacterPresentationEvent } from "../character/choreography";
import type { CharacterPresentationEvent } from "../character/character-types";
import { admitOrHoldRemoteJudgement, resolveHeldRemoteJudgement, observeRemotePresentationClock, remoteActionUntilMs, advanceRemoteJudgementCursor,
  type HeldRemoteJudgement, type RemoteJudgementCursor, type RemoteJudgementTraceReason } from "../../multiplayer/remote-judgement";
import { describeSharedTurn } from "../../multiplayer/determinism";
import { acceptLiveScoreSnapshot, type LiveScoreSnapshot } from "../../multiplayer/live-score";
import { isHistoricalPeerScoreV1, verifiedPeerV2ScopeKey, ProvisionalV2ScoreInbox, V2_TERMINAL_REPAIR_GRACE_MS, type ProvisionalScorePin, type LiveScoreSnapshotV2 } from "../../multiplayer/live-score-v2";
import { emptyTerminalResults, latchFirstAcceptedTerminal, projectUnrankedResults, type TerminalResults } from "../../multiplayer/results-scoreboard";
import ResultsScoreboard from "./ResultsScoreboard";
import { terminalRankClientReleased, stepTerminalRankDraft, type RankOwnerPort } from "../../multiplayer/terminal-rank-client";
import { projectRankResultsDraft, type RankDisplayScope, type ValidatedRankProjection } from "../../multiplayer/rank-results-display";
import type { MultiplayerRoomTransport, AckProvenSocketOwner } from "../../multiplayer/transport";
import type {
  MultiplayerGameplayJudgementEvent,
  MultiplayerGameplayRuntime,
  MultiplayerGameplaySnapshot,
  VisibleGameplayInputTarget,
} from "../../multiplayer/gameplay-runtime";
import type { MatchManifest } from "../../multiplayer/types";
import { localResultsAtEnd, rememberNaturalResultsEnd, sameLocalResultsScope,
  rememberVisibleResults, localResultsReturnTiming, latchLocalResultsReturn, type LocalResults } from "../../multiplayer/local-results-presentation";
import {
  assessEpochHandoffHealth, epochHandoffHealthMessage,
  type EpochHandoffHealth, type EpochAudioClockProbe,
} from "../../multiplayer/epoch-handoff-health";
import type { PerformanceDiagnostics } from "../diagnostics/performance-diagnostics";
import PerformanceDiagnosticsOverlay from "../diagnostics/PerformanceDiagnosticsOverlay";
import transitionStyles from "./LiveMultiplayerGameplay.module.css";
import StageLaunchArtwork, {type LoadingArtworkVariant} from "./StageLaunchArtwork";
import PreparingStagePanel from "./PreparingStagePanel";
import { recordC3StartCheckpoint } from "./c3-start-trace";
import { localLaunchElapsedMs } from "../../multiplayer/lobby-launch-observation";

const NO_ARROWS: readonly ArrowToken[] = [];

// Only presentation state belongs here. The gauge and input target still
// follow the live clock, even while the same command stays on screen.
const CommandStrip = memo(function CommandStrip({
  command, turn, completedDirections, wrongDirection,
}: {
  command: readonly ArrowToken[];
  turn: number;
  completedDirections: number;
  wrongDirection: Direction | null;
}) {
  return (
    <div className={`command-strip ${transitionStyles.commandStripLayer}`}>
      {command.map((token, index) => {
        const completed = index < completedDirections;
        const direction = renderedArrowDirection(token, completed);
        const target = index === completedDirections;
        const state = completed ? "completed" : token.reverse ? "reverse" : "normal";
        return (
          <div
            data-direction={direction}
            data-reverse={token.reverse}
            aria-label={`${token.reverse ? "reverse " : ""}${direction}`}
            key={`${turn}-${index}-${direction}`}
            className={`command-key ${completed ? "done" : ""} ${token.reverse ? "reverse" : ""}
              ${target ? "target" : ""} ${target && wrongDirection && wrongDirection !== token.requiredDirection ? "wrong" : ""}`}
          >
            <GameCommandTokenVisual
              direction={direction}
              state={state}
              target={target}
              visualId={`multi-${turn}-${index}`}
            />
          </div>
        );
      })}
    </div>
  );
});

const formatTime = (timeMs: number) => {
  const total = Math.max(0, Math.floor(timeMs / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

/**
 * Multiplayer runtime remains authoritative for command, timing, score and turns.
 * This view uses the *existing solo GameShell HUD classes and sketch artwork*.
 * No locally generated gameplay timeline, fake opponents or CSS gauge clock.
 */
export default function LiveMultiplayerGameplay(props: {
  launchArtwork?: LoadingArtworkVariant;
  manifest: MatchManifest;
  resultsTrack?: { songId: string; title?: string };
  participantId: string;
  stageId: string;
  presentationJudgement?: MultiplayerGameplayJudgementEvent | null;
  runtime: MultiplayerGameplayRuntime;
  transport: WebAudioTransport;
  startAtServerMs: number;
  /** Actual frozen scheduling plan, observation only (no alternate audio clock). */
  remotePresentationLocalStartMonotonicMs?: number;
  /** Read-only epoch diagnostic, never the gameplay song clock. */
  estimatedServerOffsetMs: number;
  roomStatus: string;
  audioContextState?: AudioContextState | null;
  /** Realtime score metadata only; never participates in WebAudio scheduling. */
  scoreTransport?: MultiplayerRoomTransport | null;
  startRevision?: number;
  /** Dormant future server-owned scoring binding, never peer-selected. */
  verifiedScoringPin?: ProvisionalScorePin | null;
  retainedScheduledScoringPin?: ProvisionalScorePin | null;
  /** Actual mounted signed owner port only; absent for historical/unmounted paths. */
  rankOwner?: RankOwnerPort;
  performanceDiagnostics?: PerformanceDiagnostics | null;
  remotePresentationDiagnosticScope?: string;
  diagnosticAudioContext?: AudioContext | null;
  launchObservation?: { atMs: number; origin: "host-start" | "match-observed" } | null;
  /** Frozen authoritative LOADED acknowledgements for the transition UI. */
  loadedParticipantIds?: readonly string[];
  /** Present only for a reviewed, gated canonical match. */
  resultsReturn?: { onNaturalEnd: () => void; onReturnIntent: () => void; onRecheckReturn?: () => void };
  verifiedReturnedPeerIds?: readonly string[];
  resultsPortraits?: Readonly<Record<string, string>>;
}) {
  const [snapshot, setSnapshot] = useState<MultiplayerGameplaySnapshot>(() => props.runtime.snapshot());
  useEffect(() => { preloadCommandTokenAtlas(); }, []);
  const resultsHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const [revealedResults, setRevealedResults] = useState<LocalResults | null>(null);
  const resultsPanelRef = useRef<HTMLDivElement | null>(null);
  const resultsReturnRef = useRef(props.resultsReturn);
  resultsReturnRef.current = props.resultsReturn;
  const resultsReturnEnabled = Boolean(props.resultsReturn);
  const [returnTiming, setReturnTiming] = useState<{ results: LocalResults; seconds: number; intent: boolean } | null>(null);
  const resultsScope = useMemo(() => ({
    runtime: props.runtime, transport: props.transport,
    matchId: props.manifest.matchId, startRevision: props.startRevision,
  }), [props.runtime, props.transport, props.manifest.matchId, props.startRevision]);
  const naturalEndObserved = snapshot.audioEnded && snapshot.matchId === resultsScope.matchId
    && props.runtime.isAudioEnded;
  useEffect(() => {
    if (naturalEndObserved && props.transport.naturallyEnded && props.remotePresentationDiagnosticScope) {
      props.performanceDiagnostics?.completeRemotePresentationScope(props.remotePresentationDiagnosticScope);
    }
  }, [naturalEndObserved, props.transport, props.performanceDiagnostics, props.remotePresentationDiagnosticScope]);
  const visibleResults = naturalEndObserved && revealedResults
    && sameLocalResultsScope(revealedResults.scope, resultsScope) ? revealedResults : null;
  useEffect(() => {
    // Use the first observed natural end. The timeout controls only this local panel.
    if (!naturalEndObserved && props.runtime.isAudioEnded) {
      setRevealedResults(null);
      return;
    }
    const results = localResultsAtEnd(
      resultsScope, naturalEndObserved,
    );
    if (!results) {
      setRevealedResults(null);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    const reveal = () => {
      if (cancelled || !props.runtime.isAudioEnded) return;
      const remaining = results.showAtMs - performance.now();
      if (remaining > 0) timer = window.setTimeout(reveal, Math.ceil(remaining));
      else setRevealedResults(results);
    };
    reveal();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [naturalEndObserved, props.runtime, resultsScope]);
  useEffect(() => {
    if (visibleResults) resultsHeadingRef.current?.focus({ preventScroll: true });
  }, [visibleResults]);
  const requestResultsReturn = (manual: boolean) => {
    if (!visibleResults || !resultsReturnRef.current) return;
    if (latchLocalResultsReturn(visibleResults, performance.now(), manual)) {
      setReturnTiming({ results: visibleResults, seconds: 0, intent: true });
      resultsReturnRef.current.onReturnIntent();
    }
  };
  useEffect(() => {
    if (!visibleResults || !resultsReturnEnabled) return;
    let raf = 0;
    let painted = false;
    const observe = () => {
      const now = performance.now();
      const panel = resultsPanelRef.current;
      // An offscreen/background commit is not yet the visible reveal.
      if (document.visibilityState === "visible" && panel?.getClientRects().length
        && getComputedStyle(panel).visibility !== "hidden") {
        if (painted) rememberVisibleResults(visibleResults, now);
        painted = true;
      } else {
        painted = false;
      }
      const timing = localResultsReturnTiming(visibleResults, now);
      if (timing) {
        const seconds = Math.ceil(timing.remainingMs / 1000);
        setReturnTiming(previous => previous?.results === visibleResults
          && previous.seconds === seconds && previous.intent === timing.intent
          ? previous : { results: visibleResults, seconds, intent: timing.intent });
        if (!timing.intent && timing.remainingMs === 0
          && latchLocalResultsReturn(visibleResults, now, false)) {
          setReturnTiming({ results: visibleResults, seconds: 0, intent: true });
          resultsReturnRef.current?.onReturnIntent();
        }
      }
      if (!timing?.intent) raf = requestAnimationFrame(observe);
    };
    const wake = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(observe); };
    raf = requestAnimationFrame(observe);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pageshow", wake);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pageshow", wake);
    };
  }, [visibleResults, resultsReturnEnabled]);
  const currentReturnTiming = returnTiming?.results === visibleResults ? returnTiming : null;
  // A local help/status delay is NOT a return deadline or a new intent.
  // Keep the same frozen result and original signed recovery journey.
  const [recheckResults, setRecheckResults] = useState<LocalResults | null>(null);
  useEffect(() => {
    if (!visibleResults || !currentReturnTiming?.intent) {
      setRecheckResults(null);
      return;
    }
    const timer = window.setTimeout(() => setRecheckResults(visibleResults), 12_000);
    return () => window.clearTimeout(timer);
  }, [visibleResults, currentReturnTiming?.intent]);
  const canRecheckReturn = Boolean(visibleResults && currentReturnTiming?.intent
    && recheckResults === visibleResults && props.resultsReturn?.onRecheckReturn);
  const frozenSongId = props.manifest.content.songId;
  const frozenModeId = props.manifest.gameplay.modeId;
  const resultsTrackTitle = (props.resultsTrack?.songId === frozenSongId && props.resultsTrack.title)
    || "Chưa xác nhận tên bài";
  const resultsModeLabel = frozenModeId === BOSS_ROOM_MODE ? "Boss hiện đại" : frozenModeId === "solo-easy-battle" ? "Solo Easy"
    : frozenModeId === "team-easy" ? "Team Easy" : "Chưa xác nhận chế độ";
  const [stagePresentationReady, setStagePresentationReady] = useState(false);
  const [stagePresentationError, setStagePresentationError] = useState<string | null>(null);
  const [entryCurtainVisible, setEntryCurtainVisible] = useState(true);
  const curtainRef = useRef<HTMLDivElement | null>(null);
  const [launchElapsedMs, setLaunchElapsedMs] = useState<number | null>(null);
  const launchRecordedRef = useRef(false);
  // Capture the original local observation once; ordinary roster/score
  // updates must not reset the benchmark.
  const launchObservation = useRef(props.launchObservation);
  const [epochHandoffHealth, setEpochHandoffHealth] = useState<EpochHandoffHealth>("waiting");
  const [epochClockProbe, setEpochClockProbe] = useState<EpochAudioClockProbe>(() => props.transport.getEpochClockProbe());
  const [epochElapsedMs, setEpochElapsedMs] = useState(0);
  const lastEpochProbeAtRef = useRef(0);
  const loadedCount = props.manifest.participants.filter(p => props.loadedParticipantIds?.includes(p.participantId)).length;
  const allPreloaded = loadedCount === props.manifest.participants.length;
  const launchProgress = 25 * (
    Number(props.loadedParticipantIds?.includes(props.participantId))
    + Number(allPreloaded)
    + Number(Number.isFinite(props.startAtServerMs))
    + Number(stagePresentationReady)
  );
  const onStagePresentationReady = useCallback(() => {
    setStagePresentationReady(true);
    recordC3StartCheckpoint("gameplay-stage-ready");
  }, []);
  const onStagePresentationFailure = useCallback((message: string) => {
    setStagePresentationError(message);
    setStagePresentationReady(false);
  }, []);
  // Require the actual shared start, but an explicit presentation failure
  // must not keep the supported rhythm HUD blocked. No fake stage readiness.
  useEffect(() => {
    if ((!stagePresentationReady && !stagePresentationError) || !snapshot.started || snapshot.songTimeMs <= 0) return;
    const reveal = window.setTimeout(() => setEntryCurtainVisible(false), 350);
    return () => window.clearTimeout(reveal);
  }, [stagePresentationReady, stagePresentationError, snapshot.started, snapshot.songTimeMs > 0]);
  useEffect(() => {
    if (entryCurtainVisible || launchRecordedRef.current || stagePresentationError || !stagePresentationReady) return;
    let raf = 0;
    const observe = () => {
      const curtain = curtainRef.current;
      // Wait for the real CSS fade to finish, not merely 100% progress.
      if (!curtain || getComputedStyle(curtain).visibility !== "hidden") {
        raf = requestAnimationFrame(observe);
        return;
      }
      launchRecordedRef.current = true;
      const observation = launchObservation.current;
      if (observation) setLaunchElapsedMs(localLaunchElapsedMs(observation.atMs, performance.now()));
      recordC3StartCheckpoint("gameplay-curtain-hidden");
    };
    raf = requestAnimationFrame(observe);
    return () => cancelAnimationFrame(raf);
  }, [entryCurtainVisible, stagePresentationError, stagePresentationReady]);
  const legacyPeerScore=isHistoricalPeerScoreV1(props.manifest);
  const retainedPin=props.retainedScheduledScoringPin;
  const v2BindingKey=retainedPin&&props.transport.matchesReviewedTransportIdentity({...retainedPin.reviewedAudio,audioVersion:retainedPin.audioVersion})
    &&Math.abs(props.transport.durationMs-retainedPin.reviewedAudio.durationMs)<=1
    ?verifiedPeerV2ScopeKey(props.manifest,props.verifiedScoringPin,retainedPin,props.startRevision,props.startAtServerMs,props.runtime.getScoringCapability(),props.participantId):null;
  const retainedResultsBindingKey=verifiedPeerV2ScopeKey(props.manifest,retainedPin,retainedPin,props.startRevision,props.startAtServerMs,props.runtime.getScoringCapability(),props.participantId);
  const v2ScoreScopeKey=v2BindingKey?JSON.stringify([v2BindingKey,props.participantId]):null;
  const terminalRankKey=terminalRankClientReleased()&&v2BindingKey&&retainedResultsBindingKey
    ? JSON.stringify([v2BindingKey,retainedResultsBindingKey,props.participantId]):null;
  const terminalRankOwnerRef=useRef({runtime:props.runtime,owner:props.rankOwner,key:terminalRankKey});
  terminalRankOwnerRef.current={runtime:props.runtime,owner:props.rankOwner,key:terminalRankKey};
  const [terminalRank,setTerminalRank]=useState<{runtime:MultiplayerGameplayRuntime;owner:RankOwnerPort;key:string;expected:RankDisplayScope;projection:ValidatedRankProjection}|null>(null);
  useEffect(()=>{
    const owner=props.rankOwner,key=terminalRankKey,revision=props.startRevision;
    if(!terminalRankClientReleased()||!owner||!key||!naturalEndObserved||!props.transport.naturallyEnded
       ||revision===undefined||!v2BindingKey||!retainedResultsBindingKey)return;
    const expected:RankDisplayScope={roomId:props.manifest.roomId,matchId:props.manifest.matchId,
      actorParticipantId:props.participantId,generation:revision,epochMs:props.startAtServerMs,scoringVersion:"danceup-scoring-v2"};
    let disposed=false,timer:number|undefined,reads=0;
    const stillLive=()=>!disposed&&terminalRankOwnerRef.current.runtime===props.runtime
      &&terminalRankOwnerRef.current.owner===owner&&terminalRankOwnerRef.current.key===key
      &&props.runtime.isAudioEnded&&props.transport.naturallyEnded;
    const observe=async()=>{
      if(!stillLive()||++reads>16)return;
      const terminal=props.runtime.getLiveScoreV2Snapshot();
      if(!terminal||terminal.audioEnded!==true)return; // never fabricate/repair a ledger
      const result=await stepTerminalRankDraft({runtime:props.runtime,manifest:props.manifest,expected,owner,
        retainedBindingKey:retainedResultsBindingKey,terminal,trueNaturalEnd:stillLive(),stillLive});
      if(!stillLive())return;
      if(result?.projection){
        setTerminalRank({runtime:props.runtime,owner,key,expected,projection:result.projection});
        if(result.projection.status!=="pending")return;
      }
      // Bounded read-only reconciliation/state polling; never blocks existing
      // natural Results reveal, manual or 30s automatic same-room return.
      if(reads<16)timer=window.setTimeout(observe,2000);
    };
    void observe();
    return()=>{disposed=true;if(timer!==undefined)window.clearTimeout(timer);};
  },[terminalRankKey,props.rankOwner,props.runtime,props.transport,props.manifest,props.participantId,props.startRevision,props.startAtServerMs,naturalEndObserved,v2BindingKey,retainedResultsBindingKey]);
  const resultsScoreScopeKey = JSON.stringify([props.manifest.roomId, props.manifest.matchId, props.manifest.roomRevision,
    props.startRevision, props.startAtServerMs, props.participantId,...(retainedResultsBindingKey?[JSON.stringify([retainedResultsBindingKey,props.participantId])]:[])]);
  const v2ScopeRef=useRef(v2ScoreScopeKey);v2ScopeRef.current=v2ScoreScopeKey;
  const v2WireOwnerRef=useRef(props.scoreTransport);v2WireOwnerRef.current=props.scoreTransport;
  const v2InboxRef=useRef<{key:string;inbox:ProvisionalV2ScoreInbox}|null>(null);
  const v2TerminalSentRef=useRef<string|null>(null);
  const resultsScoreScopeRef = useRef(resultsScoreScopeKey);
  resultsScoreScopeRef.current = resultsScoreScopeKey;
  // A queued V1 callback must not overwrite the current score owner's live map.
  // Keep same-scope receipts across a real wire replacement, but reject its old callbacks.
  const v1ScoreOwnerRef = useRef({ scopeKey: legacyPeerScore ? resultsScoreScopeKey : null, wire: props.scoreTransport });
  v1ScoreOwnerRef.current = { scopeKey: legacyPeerScore ? resultsScoreScopeKey : null, wire: props.scoreTransport };
  const [scoreReceipts, setScoreReceipts] = useState<{
    matchId: string;
    byParticipant: Record<string, LiveScoreSnapshot | LiveScoreSnapshotV2>;
    v1ScopeKey?: string;
    v2ScopeKey?: string;
    terminal: TerminalResults;
  }>(() => ({ matchId: props.manifest.matchId, byParticipant: {}, terminal: emptyTerminalResults(resultsScoreScopeKey) }));
  const v1TerminalSentRef = useRef<string | null>(null);
  const [audioClockStalled, setAudioClockStalled] = useState(false);
  const [activeDirection, setActiveDirection] = useState<Direction | null>(null);
  const [wrongDirectionFeedback, setWrongDirectionFeedback] = useState<{target: VisibleGameplayInputTarget; direction: Direction} | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const hudArt = useLiveHudArt(Boolean(props.performanceDiagnostics),
    snapshot.started && !snapshot.audioEnded && !entryCurtainVisible && !menuOpen);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const pulse=usePulseControls();
  const [controlLayout, setControlLayout] = useState<ControlLayout>("space-left");
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>("center");
  const [matchCameraMode,setMatchCameraModeState] = useState<MatchCameraMode>("auto");
  const [controlSize, setControlSize] = useState<ControlSize>("default");
  const [controlSpacing, setControlSpacing] = useState(0);
  const [musicVolume, setMusicVolume] = useState(MUSIC_VOLUME_DEFAULT);
  const activeDirectionTimerRef = useRef<number | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const lastAudioProgressRef = useRef({ songMs: 0, observedAtMs: 0 });
  const keyboardInputRef = useRef<{
    pressSpace: (eventTimeStamp?: number, kind?: "keyboard" | "pointer", handlerEntryMs?: number) => void;
    pressDirection: (direction: Direction) => void;
    menuOpen: boolean;
    audioEnded: boolean;
    diagnostics: boolean;
  } | null>(null);

  useEffect(() => { props.performanceDiagnostics?.hudCommitted(); });
  useEffect(() => {
    const diagnostics = props.performanceDiagnostics;
    if (!diagnostics) return;
    diagnostics.setAudioReader(() => ({
      context: props.diagnosticAudioContext ?? null,
      songTimeMs: props.transport.getCurrentTimeMs(),
      playing: props.transport.playing, audioEnded: props.runtime.isAudioEnded,
    }));
    return () => diagnostics.setAudioReader(null);
  }, [props.performanceDiagnostics, props.diagnosticAudioContext, props.transport, props.runtime]);

  useEffect(() => {
    const storage = gamePrefsStorage();
    const saved = readGamePrefs(storage);
    setControlLayout(saved.layout);
    setCameraPreset(saved.camera);
    setMatchCameraModeState(readMatchCameraMode(storage));
    setControlSize(saved.size);
    setControlSpacing(saved.spacing);
    setMusicVolume(readMusicVolume(storage));
  }, []);


  useEffect(() => {
    let raf = 0;
    let disposed = false;
    lastAudioProgressRef.current = { songMs: 0, observedAtMs: 0 };
    const tick = () => {
      if (disposed) return;
      const songTimeMs = props.transport.getCurrentTimeMs();
      if (!props.runtime.isAudioEnded && props.transport.naturallyEnded) {
        props.runtime.markAudioEnded();
        if (props.runtime.isAudioEnded) {
          rememberNaturalResultsEnd(resultsScope, performance.now(), props.runtime.stats, props.runtime.maxPerfectStreak);
          resultsReturnRef.current?.onNaturalEnd();
        }
      }
      const now = performance.now();
      const progress = lastAudioProgressRef.current;
      if (progress.observedAtMs === 0 || songTimeMs > progress.songMs + 3) {
        progress.songMs = songTimeMs;
        progress.observedAtMs = now;
        setAudioClockStalled(false);
      } else if (props.runtime.isStarted && !props.runtime.isAudioEnded
        && now - progress.observedAtMs > 3000) {
        setAudioClockStalled(true);
      }
      const nextSnapshot = props.runtime.snapshot();
      setSnapshot(nextSnapshot);
      // Presentation-only watchdog: NTP estimate may describe lateness,
      // NEVER drive the actual WebAudio/song-time timeline.
      if (now - lastEpochProbeAtRef.current >= 750) {
        lastEpochProbeAtRef.current = now;
        const probe = props.transport.getEpochClockProbe();
        const elapsed = now + props.estimatedServerOffsetMs - props.startAtServerMs;
        setEpochClockProbe(probe);
        setEpochElapsedMs(elapsed);
        setEpochHandoffHealth(assessEpochHandoffHealth({
          elapsedSinceServerEpochMs: elapsed, songTimeMs: nextSnapshot.songTimeMs,
          runtimeStarted: nextSnapshot.started, audioEnded: nextSnapshot.audioEnded, probe,
        }));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { disposed = true; cancelAnimationFrame(raf); };
  }, [props.runtime, props.transport, props.estimatedServerOffsetMs, props.startAtServerMs, resultsScope]);

  useEffect(() => () => {
    if (activeDirectionTimerRef.current !== null) window.clearTimeout(activeDirectionTimerRef.current);
    if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
  }, []);

  // Cumulative score updates repair dropped broadcasts without replaying
  // individual judgement events. The data is client-reported, never a server
  // verified score, and NEVER owns the shared WebAudio/global-turn timeline.
  const publishLocalScore = useCallback(() => {
    const transport = props.scoreTransport;
    if (!transport || transport.status !== "connected"
      || transport.roomId !== props.manifest.roomId || transport.participantId !== props.participantId
      || props.startRevision === undefined
      || !props.manifest.participants.some(participant =>
        participant.participantId === props.participantId && participant.kind === "human"
      )) return;

    if (v2ScoreScopeKey) {
      if(v2ScopeRef.current!==v2ScoreScopeKey||v2WireOwnerRef.current!==transport
        ||resultsScoreScopeRef.current!==resultsScoreScopeKey)return;
      const update=props.runtime.getLiveScoreV2Snapshot();
      if(!update)return;
      void transport.send({kind:"player-score-snapshot-v2",roomRevision:props.manifest.roomRevision,
        matchId:props.manifest.matchId,startRevision:props.startRevision,update}).catch(()=>{/* provisional repair only */});
      return;
    }
    if (!legacyPeerScore || v1ScoreOwnerRef.current.scopeKey !== resultsScoreScopeKey
      || v1ScoreOwnerRef.current.wire !== transport) return; // never fall back from mismatched/unknown V2
    const update = props.runtime.getLiveScoreV1Snapshot();
    if (!update || update.matchId !== props.manifest.matchId || update.participantId !== props.participantId) return;
    // A disconnected/no-op attempt does not consume the immediate END send.
    // The existing cumulative repair interval still runs, including after END.
    const send = transport.send({
      kind: "player-score-snapshot",
      roomRevision: props.manifest.roomRevision,
      matchId: props.manifest.matchId,
      startRevision: props.startRevision,
      update,
    });
    if (update.audioEnded) v1TerminalSentRef.current = resultsScoreScopeKey;
    void send.catch(() => {
      // Lossy score/presence telemetry. The next cumulative snapshot repairs
      // reception when Realtime reconnects; never halt local gameplay.
    });
  }, [props.manifest, props.participantId, props.runtime, props.scoreTransport, props.startRevision, legacyPeerScore, v2ScoreScopeKey, resultsScoreScopeKey]);

  useEffect(() => {
    const transport = props.scoreTransport;
    if (!transport || props.startRevision === undefined || !legacyPeerScore
      || transport.roomId !== props.manifest.roomId || transport.participantId !== props.participantId) return;
    let active = true;
    const isCurrentV1Owner = () => active && v1ScoreOwnerRef.current.scopeKey === resultsScoreScopeKey
      && v1ScoreOwnerRef.current.wire === transport
      && transport.roomId === props.manifest.roomId && transport.participantId === props.participantId;
    const unsubscribeEvent = transport.onEvent(envelope => {
      if (!isCurrentV1Owner()) return;
      const payload = envelope.payload;
      if (payload.kind !== "player-score-snapshot"
        || envelope.roomId !== props.manifest.roomId
        || payload.matchId !== props.manifest.matchId
        || payload.roomRevision !== props.manifest.roomRevision
        || payload.startRevision !== props.startRevision) return;
      setScoreReceipts(current => {
        if (!isCurrentV1Owner()) return current;
        const existing = current.matchId === props.manifest.matchId && current.v1ScopeKey === resultsScoreScopeKey
          && !current.v2ScopeKey ? current.byParticipant : {};
        const priorScore=existing[payload.update?.participantId];
        if(priorScore&&"scoringVersion" in priorScore)return current;
        const accepted = acceptLiveScoreSnapshot({
          manifest: props.manifest,
          localParticipantId: props.participantId,
          senderParticipantId: envelope.senderParticipantId,
          candidate: payload.update,
          previous: priorScore,
        });
        if (!accepted) return current;
        return {
          matchId: props.manifest.matchId,
          v1ScopeKey: resultsScoreScopeKey,
          byParticipant: { ...existing, [accepted.participantId]: accepted },
          terminal: resultsScoreScopeRef.current === resultsScoreScopeKey
            ? latchFirstAcceptedTerminal(current.terminal, resultsScoreScopeKey, accepted) : current.terminal,
        };
      });
    });
    const repair = () => { if (isCurrentV1Owner()) publishLocalScore(); };
    const unsubscribeStatus = transport.onStatus(status => {
      if (status === "connected") repair();
    });
    repair();
    const interval = window.setInterval(repair, 2500);
    return () => {
      active = false;
      window.clearInterval(interval);
      unsubscribeStatus();
      unsubscribeEvent();
    };
  }, [props.scoreTransport, props.manifest, props.participantId, props.startRevision, publishLocalScore, legacyPeerScore, resultsScoreScopeKey]);

  // Dormant V2 subscription shares the same live transport and cumulative
  // repair cadence; its inbox is per exact canonical scope, not sender claims.
  useEffect(()=>{
    const wire=props.scoreTransport,pin=props.verifiedScoringPin,key=v2ScoreScopeKey,revision=props.startRevision;
    if(!wire||!pin||!retainedPin||!key||revision===undefined||wire.roomId!==props.manifest.roomId||wire.participantId!==props.participantId)return;
    if(v2InboxRef.current?.key!==key)v2InboxRef.current={key,inbox:new ProvisionalV2ScoreInbox({manifest:props.manifest,pin,expectedCanonicalPin:retainedPin,capability:props.runtime.getScoringCapability(),startRevision:revision,
      expectedEpochMs:props.startAtServerMs,localParticipantId:props.participantId})};
    const inbox=v2InboxRef.current.inbox;
    let active=true;
    const isCurrentV2Scope=()=>v2ScopeRef.current===key&&resultsScoreScopeRef.current===resultsScoreScopeKey&&v2InboxRef.current?.inbox===inbox;
    const isCurrentV2Owner=()=>active&&isCurrentV2Scope()&&v2WireOwnerRef.current===wire
      &&wire.roomId===props.manifest.roomId&&wire.participantId===props.participantId;
    const unsubscribeEvent=wire.onEvent(envelope=>{
      if(!isCurrentV2Owner())return;
      const naturalLocalEnd=props.runtime.isAudioEnded&&props.transport.naturallyEnded&&Math.abs(props.transport.durationMs-pin.reviewedAudio.durationMs)<=1;
      const accepted=inbox.receive(envelope,naturalLocalEnd?pin.reviewedAudio.durationMs:props.transport.getCurrentTimeMs());
      if(!accepted)return;
      // Receipt was synchronously accepted by the current wire. Preserve it if
      // only the wire changes before React commits, but never across an inbox/scope change.
      setScoreReceipts(current=>!isCurrentV2Scope()?current:({matchId:props.manifest.matchId,v2ScopeKey:key,byParticipant:{
        ...(current.v2ScopeKey===key?current.byParticipant:{}),[accepted.participantId]:accepted},
        terminal:resultsScoreScopeRef.current===resultsScoreScopeKey?latchFirstAcceptedTerminal(current.terminal,resultsScoreScopeKey,accepted):current.terminal}));
    });
    const repair=()=>{if(isCurrentV2Owner())publishLocalScore();};
    const unsubscribeStatus=wire.onStatus(status=>{if(status==="connected")repair();});
    repair();
    const interval=window.setInterval(repair,V2_TERMINAL_REPAIR_GRACE_MS);
    return()=>{active=false;window.clearInterval(interval);unsubscribeStatus();unsubscribeEvent();};
  },[props.scoreTransport,props.manifest,props.participantId,props.startRevision,props.startAtServerMs,props.verifiedScoringPin,retainedPin,props.transport,v2ScoreScopeKey,publishLocalScore,resultsScoreScopeKey]);

  // A peer may finish a fraction ahead of our local WebAudio. Hold the first
  // validated terminal without display, then release only at local media end.
  const v2MediaDuration=retainedPin?.reviewedAudio.durationMs;
  const v2LocalEnd=Boolean(v2ScoreScopeKey&&v2MediaDuration!==undefined&&snapshot.audioEnded&&props.runtime.isAudioEnded
    &&props.transport.naturallyEnded&&Math.abs(props.transport.durationMs-v2MediaDuration)<=1);
  const v2ClockReached=Boolean(v2ScoreScopeKey&&v2MediaDuration!==undefined&&(snapshot.songTimeMs>=v2MediaDuration||v2LocalEnd));
  useEffect(()=>{
    const key=v2ScoreScopeKey,holder=v2InboxRef.current;
    if(!key||!holder||holder.key!==key||!v2ClockReached||v2MediaDuration===undefined
      ||v2ScopeRef.current!==key||resultsScoreScopeRef.current!==resultsScoreScopeKey)return;
    // Local media, not wire availability, releases previously accepted pending terminals.
    const updates=holder.inbox.flush(v2LocalEnd?v2MediaDuration:props.transport.getCurrentTimeMs());
    if(updates.length)setScoreReceipts(current=>v2ScopeRef.current!==key||resultsScoreScopeRef.current!==resultsScoreScopeKey||v2InboxRef.current!==holder?current:({matchId:props.manifest.matchId,v2ScopeKey:key,byParticipant:{
      ...(current.v2ScopeKey===key?current.byParticipant:{}),...Object.fromEntries(updates.map(row=>[row.participantId,row]))},
      terminal:resultsScoreScopeRef.current===resultsScoreScopeKey?updates.reduce((prior,row)=>latchFirstAcceptedTerminal(prior,resultsScoreScopeKey,row),current.terminal):current.terminal}));
    if(v2LocalEnd&&v2TerminalSentRef.current!==key){v2TerminalSentRef.current=key;publishLocalScore();}
  },[v2ScoreScopeKey,v2ClockReached,v2LocalEnd,v2MediaDuration,props.manifest.matchId,props.transport,publishLocalScore,resultsScoreScopeKey]);

  useEffect(() => {
    const event = props.presentationJudgement;
    if (!event || event.matchId !== props.manifest.matchId
      || event.participantId !== props.participantId) return;
    publishLocalScore();
  }, [props.presentationJudgement, props.manifest.matchId, props.participantId, publishLocalScore]);

  // Publish V1 terminal facts as soon as genuine local media ends, rather than
  // waiting for the next 2.5s repair timer or a later presentation event.
  useEffect(() => {
    if (!legacyPeerScore || !naturalEndObserved || !props.transport.naturallyEnded
      || !props.runtime.isAudioEnded || v1TerminalSentRef.current === resultsScoreScopeKey) return;
    publishLocalScore();
  }, [legacyPeerScore, naturalEndObserved, props.transport, props.runtime, resultsScoreScopeKey, publishLocalScore]);

  // Official AI projection is local presentation of the immutable, deterministic
  // input transcript. No pretend socket sender or bot score submission. The
  // server independently computes its terminal score after the real match end.
  const bossOwnerRef=useRef<{key:string;runtime:MultiplayerGameplayRuntime;transport:WebAudioTransport;
    transcript:OfficialBossTranscript;projector:ReturnType<typeof createOfficialBossProjection>}|null>(null);
  const [bossStatsState,setBossStatsState]=useState<{key:string;runtime:MultiplayerGameplayRuntime;transport:WebAudioTransport;bossId:string;stats:GameStats}|null>(null);
  const bossKey=retainedResultsBindingKey&&props.manifest.gameplay.modeId===BOSS_ROOM_MODE?
    JSON.stringify([retainedResultsBindingKey,props.participantId]):null;
  useEffect(()=>{
    if(!bossKey||!retainedPin||!isOfficialBossFrozenRoster(props.manifest)){
      bossOwnerRef.current=null;setBossStatsState(null);return;
    }
    let owned=bossOwnerRef.current;
    if(!owned||owned.key!==bossKey||owned.runtime!==props.runtime||owned.transport!==props.transport){
      try{
        const transcript=computeOfficialBossTranscript(props.manifest,retainedPin.reviewedAudio);
        owned={key:bossKey,runtime:props.runtime,transport:props.transport,transcript,projector:createOfficialBossProjection(transcript)};
        bossOwnerRef.current=owned;
        // Consume existing cues on a new observation; never replay old events.
        owned.projector.sample(Math.min(transcript.durationMs,Math.max(0,props.transport.getCurrentTimeMs())),false,transcript);
      }catch{bossOwnerRef.current=null;setBossStatsState(null);return;}
    }
    const t=owned.transcript;
    const sample=owned.projector.sample(Math.min(t.durationMs,Math.max(0,props.transport.getCurrentTimeMs())),
      !!v2BindingKey&&stagePresentationReady&&snapshot.started&&!snapshot.audioEnded&&
      document.visibilityState==="visible",t);
    if(!sample){setBossStatsState(null);return;}
    setBossStatsState(previous=>previous?.key===bossKey&&previous.runtime===props.runtime&&previous.transport===props.transport&&previous.bossId===t.bossId&&
      previous.stats.score===sample.stats.score&&previous.stats.miss===sample.stats.miss?previous:
      {key:bossKey,runtime:props.runtime,transport:props.transport,bossId:t.bossId,stats:{...sample.stats}});
    if(sample.presentation&&sample.actionUntilSongTimeMs!==null){
      const e=sample.presentation;
      const presentation=createMultiplayerCharacterPresentationEvent(e.absoluteTurn+1,e.judgement,
        {atMs:e.atSongTimeMs,absoluteTurn:e.absoluteTurn,level:e.level,isFinish:e.isFinish},props.manifest.gameplay.seed);
      remotePresentationDispatchRef.current?.(t.bossId,{...presentation,presentationPerfectStreak:e.perfectStreak,
        remoteActionUntilSongTimeMs:sample.actionUntilSongTimeMs,
        localBossPlaybackUntilSongTimeMs:sample.playbackUntilSongTimeMs??undefined});
    }
  },[bossKey,retainedPin,v2BindingKey,props.manifest,props.runtime,props.transport,snapshot.songTimeMs,snapshot.started,
     snapshot.audioEnded,stagePresentationReady]);
  const bossStats=bossStatsState?.key===bossKey&&bossStatsState.runtime===props.runtime&&bossStatsState.transport===props.transport?bossStatsState:null;
  const bossPresentation=bossStats&&bossKey?{roomId:props.manifest.roomId,matchId:props.manifest.matchId,bossId:bossStats.bossId,score:bossStats.stats.score}:undefined;
  const currentRemoteScores = scoreReceipts.matchId === props.manifest.matchId
    && (v2ScoreScopeKey ? scoreReceipts.v2ScopeKey===v2ScoreScopeKey
      : legacyPeerScore && !scoreReceipts.v2ScopeKey && scoreReceipts.v1ScopeKey===resultsScoreScopeKey)
    ? scoreReceipts.byParticipant : {};
  const liveRankings = props.manifest.participants.map((participant, slot) => ({
    participant,
    slot,
    stats: participant.participantId === props.participantId
      ? snapshot.stats : participant.kind==="bot"&&bossStats?.bossId===participant.participantId?bossStats.stats:currentRemoteScores[participant.participantId]?.stats ?? null,
  })).sort((a, b) => {
    if (a.stats && b.stats) return b.stats.score - a.stats.score || a.slot - b.slot;
    if (a.stats) return -1;
    if (b.stats) return 1;
    return a.slot - b.slot;
  });

  const localParticipant = props.manifest.participants.find(
    participant => participant.participantId === props.participantId,
  );
  const ensemble = useMemo(() => resolveGameplayEnsemble(props.manifest, props.participantId), [props.manifest, props.participantId]);
  const captureScope=JSON.stringify([ensemble.key,props.manifest.roomId,props.manifest.matchId,props.startRevision,props.startAtServerMs]);
  const [capturedResultsPortraits,setCapturedResultsPortraits]=useState<{scope:string;byId:Record<string,string>}|null>(null);
  const fallbackPortraits=capturedResultsPortraits?.scope===captureScope?capturedResultsPortraits.byId:{};
  const resultPortraits:Record<string,string>=Object.create(null);
  const missingPortraits:Record<string,string>=Object.create(null);
  for(const actor of ensemble.actors){
    const id=actor.participantId;
    const primary=props.resultsPortraits&&Object.prototype.hasOwnProperty.call(props.resultsPortraits,id)?props.resultsPortraits[id]:undefined;
    const fallback=Object.prototype.hasOwnProperty.call(fallbackPortraits,id)?fallbackPortraits[id]:undefined;
    if(isCapturedPortrait(primary))resultPortraits[id]=primary;
    else if(isCapturedPortrait(fallback))resultPortraits[id]=fallback;
    else {
      const frozen=props.manifest.participants.find(p=>p.participantId===id&&p.kind==="human");
      if(frozen&&frozen.avatar.accessoryIds.length===0)missingPortraits[id]=gameplayPortraitLookKey(ensemble.key,actor);
    }
  }
  const portraitOwnerRef=useRef({scope:captureScope,missing:missingPortraits,naturalEndObserved});
  portraitOwnerRef.current={scope:captureScope,missing:missingPortraits,naturalEndObserved};
  const onCapturedResultsPortrait=useCallback((scope:string,id:string,look:string,src:string)=>{
    const current=()=>portraitOwnerRef.current.scope===scope&&portraitOwnerRef.current.naturalEndObserved&&portraitOwnerRef.current.missing[id]===look;
    if(!current()||!isCapturedPortrait(src))return;
    setCapturedResultsPortraits(previous=>{
      if(!current())return previous;
      const byId=previous?.scope===scope?previous.byId:{};
      if(isCapturedPortrait(byId[id]))return previous;
      return {scope,byId:{...byId,[id]:src}};
    });
  },[]);
  const ensembleScores = Object.fromEntries(liveRankings.map(row => [row.participant.participantId, row.stats?.score ?? null]));
  const remotePresentationDispatchRef = useRef<((id: string, event: CharacterPresentationEvent) => void) | null>(null);
  const remoteScopeKey = JSON.stringify([props.manifest.roomId, props.manifest.matchId, props.manifest.roomRevision,
    props.startRevision, props.startAtServerMs, props.participantId]);
  const returnedPeerProofRef=useRef<{key:string;ids:Set<string>}>({key:"",ids:new Set()});
  if(returnedPeerProofRef.current.key!==remoteScopeKey) returnedPeerProofRef.current={key:remoteScopeKey,ids:new Set()};
  if(snapshot.audioEnded && props.runtime.isAudioEnded && props.transport.naturallyEnded) {
    for(const id of props.verifiedReturnedPeerIds??[]) {
      if(id!==props.participantId && ensemble.actors.some(actor=>actor.participantId===id))returnedPeerProofRef.current.ids.add(id);
    }
  }
  const remoteCursors = useRef<{ key: string; peers: Map<string, RemoteJudgementCursor> }>({ key: "", peers: new Map() });
  const remoteScopeRef = useRef({ key: remoteScopeKey, manifest: props.manifest, wire: props.scoreTransport,
    runtime: props.runtime, audio: props.transport, roomStatus: props.roomStatus,
    localStartMonotonicMs: props.remotePresentationLocalStartMonotonicMs,
    diagnostics: props.performanceDiagnostics, diagnosticScope: props.remotePresentationDiagnosticScope });
  remoteScopeRef.current = { key: remoteScopeKey, manifest: props.manifest, wire: props.scoreTransport,
    runtime: props.runtime, audio: props.transport, roomStatus: props.roomStatus,
    localStartMonotonicMs: props.remotePresentationLocalStartMonotonicMs,
    diagnostics: props.performanceDiagnostics, diagnosticScope: props.remotePresentationDiagnosticScope };
  useEffect(() => {
    const wire = props.scoreTransport, revision = props.startRevision;
    if (remoteCursors.current.key !== remoteScopeKey) remoteCursors.current = { key: remoteScopeKey, peers: new Map() };
    if (!wire || revision === undefined || wire.roomId !== props.manifest.roomId || wire.participantId !== props.participantId) return;
    const { runtime, transport: audio, participantId } = props;
    const localStartMonotonicMs = props.remotePresentationLocalStartMonotonicMs;
    let active = true, raf = 0;
    const pending = new Map<string,{ held: HeldRemoteJudgement; socketOwner: AckProvenSocketOwner }>();
    const currentScope = () => {
      const scope = remoteScopeRef.current;
      return active && scope.key === remoteScopeKey && remoteCursors.current.key === remoteScopeKey &&
        scope.wire === wire && scope.runtime === runtime && scope.audio === audio &&
        scope.localStartMonotonicMs === localStartMonotonicMs ? scope : null;
    };
    const runtimeCurrent = (scope: NonNullable<ReturnType<typeof currentScope>>) =>
      (scope.roomStatus === "countdown" || scope.roomStatus === "playing") &&
      runtime.isStarted && !runtime.isAudioEnded && audio.playing && !audio.naturallyEnded;
    const visible = () => document.visibilityState === "visible";
    const traceValidation = (reason: RemoteJudgementTraceReason) => {
      const scope = currentScope();
      if (scope?.diagnosticScope) scope.diagnostics?.recordRemotePresentation(scope.diagnosticScope, "receive-validation", reason);
    };
    const clearHeld = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      const count = pending.size;
      pending.clear();
      for(let i=0;i<count;i++)traceValidation("queue-cleared");
    };
    const publish = (event: MultiplayerGameplayJudgementEvent, now: number) => {
      const scope = currentScope();
      if(!scope || wire.status !== "connected" || !runtimeCurrent(scope)) return;
      // Only accepted events advance the real cursor. Held/unavailable actors never replay.
      remoteCursors.current.peers.set(event.participantId, advanceRemoteJudgementCursor(event,now,
        remoteCursors.current.peers.get(event.participantId)));
      pending.delete(event.participantId);
      const presentation=createMultiplayerCharacterPresentationEvent(
        event.absoluteTurn + 1, event.judgement,
        { atMs: event.atSongTimeMs, absoluteTurn: event.absoluteTurn, level: event.level, isFinish: event.isFinish },
        scope.manifest.gameplay.seed,
      );
      const dispatch = remotePresentationDispatchRef.current;
      if(scope.diagnosticScope)scope.diagnostics?.recordRemotePresentation(scope.diagnosticScope, "receive-dispatch", dispatch ? "called" : "unavailable");
      dispatch?.(event.participantId,{...presentation, presentationPerfectStreak:event.perfectStreak,
        remoteActionUntilSongTimeMs:remoteActionUntilMs(event.targetSpaceMs,scope.manifest.gameplay.bpmExact,audio.durationMs,
          event.isFinish ? scope.manifest.gameplay.finishRestTurns : 0)});
    };
    const scheduleHeld = () => { if (!raf && active && pending.size) raf = requestAnimationFrame(flushHeld); };
    const flushHeld = () => {
      raf = 0;
      const scope = currentScope();
      if (!scope || wire.status !== "connected" || !runtimeCurrent(scope) || !visible()) { clearHeld(); return; }
      const now = audio.getCurrentTimeMs();
      const observedMonotonicMs = performance.now();
      const socketOwner = wire.getAckProvenSocketOwner?.();
      for (const [sender, entry] of pending) {
        if(entry.socketOwner !== socketOwner) { pending.delete(sender);traceValidation("queue-cleared");continue; }
        const resolution = resolveHeldRemoteJudgement(entry.held, { manifest:scope.manifest,
          localParticipantId:participantId, startRevision:revision!, nowSongTimeMs:now,
          durationMs:audio.durationMs, previous:remoteCursors.current.peers.get(sender), trace:traceValidation },
          { observedMonotonicMs, localStartMonotonicMs, visible:true });
        if(resolution.kind==="waiting")continue;
        pending.delete(sender);
        if(resolution.kind==="ready")publish(resolution.event,now);
      }
      scheduleHeld();
    };
    const onVisibility = () => { if (!visible()) clearHeld(); };
    document.addEventListener("visibilitychange",onVisibility);
    window.addEventListener("pagehide",clearHeld);
    const unsubscribeStatus = wire.onStatus(status=>{if(status!=="connected")clearHeld();});
    const unsubscribe = wire.onEvent(envelope => {
      if (envelope?.payload?.kind !== "player-judgement") return;
      const scope = currentScope();
      const diagnosticScope = scope?.diagnosticScope;
      const diagnostics = scope?.diagnostics;
      if (diagnosticScope) diagnostics?.recordRemotePresentation(diagnosticScope, "receive-envelope", "observed");
      if (!scope) return;
      if (wire.status !== "connected") {
        if(diagnosticScope)diagnostics?.recordRemotePresentation(diagnosticScope,"receive-scope","wire");
        clearHeld();return;
      }
      if (!runtimeCurrent(scope)) {
        if(diagnosticScope)diagnostics?.recordRemotePresentation(diagnosticScope,"receive-scope","runtime");
        clearHeld();return;
      }
      const now = audio.getCurrentTimeMs();
      const observedMonotonicMs = performance.now();
      const sender = envelope.senderParticipantId;
      const socketOwner = wire.getAckProvenSocketOwner?.();
      const old = pending.get(sender);
      if (old && old.socketOwner !== socketOwner) { pending.delete(sender); traceValidation("queue-cleared"); }
      if (diagnosticScope) diagnostics?.recordRemotePresentation(diagnosticScope,"receive-clock",
        observeRemotePresentationClock(now,observedMonotonicMs,localStartMonotonicMs));
      const admitted = admitOrHoldRemoteJudgement({ manifest:scope.manifest,
        localParticipantId:participantId, startRevision:revision, envelope, nowSongTimeMs:now,
        durationMs:audio.durationMs, previous:remoteCursors.current.peers.get(sender),
        ...(diagnosticScope && diagnostics ? { trace:traceValidation } : {}) },
        // Holding requires the exact currently ACK-proven socket owner. Legacy/unknown ownership
        // retains strict immediate presentation only, never buffered replay.
        { observedMonotonicMs, localStartMonotonicMs, visible: visible() && Boolean(socketOwner) },
        pending.get(sender)?.held);
      if (!admitted) return;
      if (admitted.kind === "ready") { publish(admitted.event,now); return; }
      if(!socketOwner)return;
      pending.set(sender,{held:admitted.pending,socketOwner});
      scheduleHeld();
    });
    return () => {
      clearHeld();active=false;unsubscribe();unsubscribeStatus();
      document.removeEventListener("visibilitychange",onVisibility);
      window.removeEventListener("pagehide",clearHeld);
    };
  }, [remoteScopeKey, props.scoreTransport, props.runtime, props.transport, props.remotePresentationLocalStartMonotonicMs]);
  const judgementEvent = props.presentationJudgement?.matchId === props.manifest.matchId
    && props.presentationJudgement.participantId === props.participantId
    ? props.presentationJudgement : null;
  const characterEvent = useMemo(() => judgementEvent
    ? createMultiplayerCharacterPresentationEvent(
      judgementEvent.absoluteTurn + 1, judgementEvent.judgement,
      {
        atMs: judgementEvent.atSongTimeMs,
        absoluteTurn: judgementEvent.absoluteTurn,
        level: judgementEvent.level,
        isFinish: judgementEvent.isFinish,
      },
      props.manifest.gameplay.seed,
    ) : null, [judgementEvent, props.manifest.gameplay.seed]);

  const getSongTimeMs = useCallback(() => props.transport.getCurrentTimeMs(), [props.transport]);
  const active = useMemo(
    () => describeSharedTurn(props.manifest, snapshot.activeCommandTurn),
    [props.manifest, snapshot.activeCommandTurn],
  );
  const arrowCommand = snapshot.commandVisible ? active.command : NO_ARROWS;
  const finishCommandVisible = snapshot.commandVisible && active.isFinish;

  // Capture only the command represented by this rendered view. The runtime
  // advances independently and will compare this identity before consuming input.
  const inputTarget: VisibleGameplayInputTarget | null = snapshot.started && !snapshot.audioEnded
    && snapshot.commandVisible && snapshot.matchId === props.manifest.matchId
    && snapshot.participantId === props.participantId && active.commandHash === snapshot.activeCommandHash
    ? { matchId: snapshot.matchId, participantId: snapshot.participantId,
        activeCommandTurn: snapshot.activeCommandTurn, activeCommandHash: snapshot.activeCommandHash }
    : null;
  const wrongDirection = wrongDirectionFeedback && inputTarget
    && wrongDirectionFeedback.target.matchId === inputTarget.matchId
    && wrongDirectionFeedback.target.participantId === inputTarget.participantId
    && wrongDirectionFeedback.target.activeCommandTurn === inputTarget.activeCommandTurn
    && wrongDirectionFeedback.target.activeCommandHash === inputTarget.activeCommandHash
      ? wrongDirectionFeedback.direction : null;
  // Opt-in observation only: use committed DOM inputs, not the speculative
  // runtime snapshot. Stable dependencies avoid an additional effect per RAF.
  const arrowDiagnosticActive = Boolean(props.performanceDiagnostics && snapshot.started
    && snapshot.songTimeMs >= 4000 && !snapshot.audioEnded && !entryCurtainVisible
    && !menuOpen && !visibleResults && stagePresentationReady && !stagePresentationError
    && props.transport.playing && !audioClockStalled
    && (!props.audioContextState || props.audioContextState === "running"));
  const diagnosticArrowCount = arrowDiagnosticActive ? arrowCommand.length : 0;
  const diagnosticTurn = arrowDiagnosticActive ? snapshot.activeCommandTurn : -1;
  const diagnosticArrowCompleted = diagnosticArrowCount ? snapshot.completedDirections : 0;
  const diagnosticArrowWrong = diagnosticArrowCount > 0 && wrongDirection !== null;
  useLayoutEffect(() => {
    props.performanceDiagnostics?.observeArrowStrip(arrowDiagnosticActive ? {
      count: diagnosticArrowCount, turn: diagnosticTurn,
      completed: diagnosticArrowCompleted, wrong: diagnosticArrowWrong,
    } : null);
  }, [props.performanceDiagnostics, arrowDiagnosticActive, diagnosticArrowCount,
    diagnosticTurn, diagnosticArrowCompleted, diagnosticArrowWrong]);
  useLayoutEffect(() => () => props.performanceDiagnostics?.observeArrowStrip(null), [props.performanceDiagnostics]);
  const nextArrow = arrowCommand[snapshot.completedDirections]?.requiredDirection ?? null;
  const audioInterrupted = Boolean(
    (props.audioContextState && props.audioContextState !== "running") || audioClockStalled,
  );
  const judgementVisible = snapshot.lastJudgement !== null
    && snapshot.judgementAtSongTimeMs !== null
    && snapshot.songTimeMs - snapshot.judgementAtSongTimeMs < 950;
  const songProgress = Math.min(100, 100 * snapshot.songTimeMs / Math.max(1, props.transport.durationMs));

  const pressDirection = (direction: Direction) => {
    if (!snapshot.started || snapshot.audioEnded || menuOpen) return;
    setActiveDirection(direction);
    if (activeDirectionTimerRef.current !== null) window.clearTimeout(activeDirectionTimerRef.current);
    activeDirectionTimerRef.current = window.setTimeout(() => setActiveDirection(null), 110);
    setWrongDirectionFeedback(inputTarget && nextArrow && nextArrow !== direction ? {target: inputTarget, direction} : null);
    props.runtime.handleVisibleDirection(direction, inputTarget);
  };
  const pressSpace = (eventTimeStamp?: number, kind: "keyboard" | "pointer" = "keyboard", enteredAtMs?: number) => {
    const diagnostics = props.performanceDiagnostics;
    const handlerEntryMs = diagnostics ? (enteredAtMs ?? performance.now()) : undefined;
    if (!snapshot.started || snapshot.audioEnded || menuOpen) return;
    setSpacePressed(true);
    if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = window.setTimeout(() => setSpacePressed(false), 110);
    diagnostics?.beginInput(eventTimeStamp, kind, props.transport.getCurrentTimeMs(), snapshot.activeTargetSpaceMs, handlerEntryMs);
    const result = props.runtime.handleVisibleSpace(inputTarget);
    diagnostics?.endInput(result);
  };

  // Keyboard is a native listener, unlike the React pointer handlers. Publish
  // the callback only after commit; abandoned/concurrent renders cannot replace
  // the target that matches the currently committed arrows.
  useLayoutEffect(() => {
    keyboardInputRef.current = {
      pressSpace, pressDirection, menuOpen, audioEnded: snapshot.audioEnded,
      diagnostics: Boolean(props.performanceDiagnostics),
    };
    return () => { keyboardInputRef.current = null; };
  });
  const pulseInput = useCallback((key: "space" | Direction, stamp: number, enteredAt: number) => {
    const committed = keyboardInputRef.current;
    if (!committed || committed.menuOpen || committed.audioEnded) return;
    if (key === "space") committed.pressSpace(stamp, "pointer", enteredAt);
    else committed.pressDirection(key);
  }, []);
  useEffect(() => {
    // Runtime snapshots may render every RAF. Never rebind a global listener
    // each frame just because HUD numbers/gauge changed.
    const onKey = (event: KeyboardEvent) => {
      const committed = keyboardInputRef.current;
      if (!committed || event.repeat || committed.menuOpen || committed.audioEnded) return;
      const handlerEntryMs = committed.diagnostics ? performance.now() : undefined;
      if (event.code === "Space") {
        event.preventDefault();
        committed.pressSpace(event.timeStamp, "keyboard", handlerEntryMs);
        return;
      }
      const map: Record<string, Direction> = {
        ArrowLeft: "left", ArrowUp: "up", ArrowDown: "down", ArrowRight: "right",
      };
      const direction = map[event.code];
      if (direction) {
        event.preventDefault();
        committed.pressDirection(direction);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const restoreGameplayPrefs = () => {
    setControlLayout(GAME_PREFS_DEFAULTS.layout);
    setCameraPreset(GAME_PREFS_DEFAULTS.camera);
    setMatchCameraModeState("auto");
    setControlSize(GAME_PREFS_DEFAULTS.size);
    setControlSpacing(GAME_PREFS_DEFAULTS.spacing);
    setMusicVolume(MUSIC_VOLUME_DEFAULT);
    props.transport.setMusicVolume(MUSIC_VOLUME_DEFAULT);
    const prefs = gamePrefsStorage();
    const saved = clearGamePrefs(prefs);
    const matchCameraCleared = clearMatchCameraMode(prefs);
    const pulseCleared=pulse.reset();
    return clearMusicVolumePref(prefs) && saved && matchCameraCleared && pulseCleared;
  };
  const closeMenu = () => { setExitConfirmOpen(false); setMenuOpen(false); };

  return (
    <main
      className="audition-page"
      data-audio-ended={snapshot.audioEnded ? "1" : "0"}
      data-match-id={props.manifest.matchId}
      data-room-status={props.roomStatus}
      data-audio-context={props.audioContextState ?? "unknown"}
      data-audio-stalled={audioClockStalled ? "1" : "0"}
      data-epoch-handoff-health={epochHandoffHealth}
      data-launch-origin={launchObservation.current?.origin}
      data-launch-elapsed-ms={launchElapsedMs ?? undefined}
      data-testid="multiplayer-gameplay-live"
    >
      {props.performanceDiagnostics && <PerformanceDiagnosticsOverlay diagnostics={props.performanceDiagnostics}
        scope={props.remotePresentationDiagnosticScope} allowCopy={Boolean(naturalEndObserved && props.transport.naturallyEnded)} />}
      {props.performanceDiagnostics && launchElapsedMs !== null && (
        <div data-testid="p57-launch-measurement" style={{ position: "fixed", top: 82, left: 8,
          zIndex: 101, padding: "4px 7px", color: "#fff", background: "#000c",
          font: "11px monospace", pointerEvents: "none" }}>
          {launchObservation.current?.origin === "host-start" ? "START" : "MATCH"} → GAME {(launchElapsedMs / 1000).toFixed(2)}s
        </div>
      )}
      <section className={`audition-stage ${transitionStyles.nameLayoutScope}`}>
        <div data-testid="gameplay-3d-stage" data-frozen-stage-id={props.stageId}>
          <Stage3D
            cameraPreset={cameraPreset}
            matchCameraMode={matchCameraMode}
            selectedStageId={props.stageId}
            ensemble={ensemble}
            ensembleScores={ensembleScores}
            resultsPortraitCapture={{scopeKey:captureScope,matchId:props.manifest.matchId,ensembleKey:ensemble.key,
              missing:missingPortraits,active:naturalEndObserved,onCapture:onCapturedResultsPortrait}}
            remotePresentationDispatchRef={remotePresentationDispatchRef}
            verifiedReturnedPeerIds={snapshot.audioEnded ? [...returnedPeerProofRef.current.ids] : undefined}
            isPlaying={snapshot.started && !snapshot.audioEnded}
            characterEvent={characterEvent}
            getSongTimeMs={getSongTimeMs}
            bpm={props.manifest.gameplay.bpmExact}
            performanceDiagnostics={props.performanceDiagnostics}
            remotePresentationDiagnosticScope={props.remotePresentationDiagnosticScope}
            cinematicMatchId={props.manifest.matchId}
            onPresentationReady={onStagePresentationReady}
            onPresentationFailure={onStagePresentationFailure}
          />
        </div>
        {stagePresentationError && !entryCurtainVisible && !snapshot.audioEnded && <small className={transitionStyles.stagePresentationNotice} role="status">Không thể hiển thị 3D. Thành phần điều khiển vẫn hoạt động.</small>}
        <div
          className={`${transitionStyles.entryCurtain} ${entryCurtainVisible && !snapshot.audioEnded ? "" : transitionStyles.entryCurtainHidden}`}
          ref={curtainRef}
          data-testid="gameplay-entry-curtain"
          data-visible={entryCurtainVisible && !snapshot.audioEnded ? "1" : "0"}
          data-stage-ready={stagePresentationReady ? "1" : "0"}
          data-stage-error={stagePresentationError ? "1" : "0"}
          data-epoch-handoff-health={epochHandoffHealth}
          aria-hidden="true"
        >
          <StageLaunchArtwork variant={props.launchArtwork}/>
          <PreparingStagePanel
            phase="playing"
            room={null}
            session={{
              matchId: props.manifest.matchId,
              roomRevision: props.manifest.roomRevision,
              startRevision: props.startRevision ?? 1,
              startAtServerMs: props.startAtServerMs,
              manifest: props.manifest,
              participants: props.manifest.participants.map(participant => ({
                participantId: participant.participantId,
                kind: participant.kind,
                role: participant.role,
                state: props.loadedParticipantIds?.includes(participant.participantId) ? "loaded" : "loading",
              })),
            }}
            localParticipantId={props.participantId}
            progressPercent={launchProgress}
            allParticipantsLoaded={allPreloaded}
            audioScheduled={true}
            stageReady={stagePresentationReady}
          >
            {stagePresentationError && <small role="alert">{stagePresentationError}</small>}
            {stagePresentationReady && snapshot.songTimeMs <= 0 &&
              <small>{epochHandoffHealthMessage(epochHandoffHealth)
                ? "Scene ready · WebAudio chưa bắt đầu" : "Scene ready · Waiting for shared epoch"}</small>}
            {entryCurtainVisible && epochHandoffHealthMessage(epochHandoffHealth) && (
              <div className={transitionStyles.epochHandoffFailure}
                data-testid="epoch-handoff-failure" role="alert">
                <strong>WEB AUDIO · SHARED EPOCH ĐÃ QUA</strong>
                <span>{epochHandoffHealthMessage(epochHandoffHealth)}</span>
                <small>
                  Context: {epochClockProbe.state} · Source: {epochClockProbe.sourceActive ? "scheduled" : "inactive"}
                  {" · "}Epoch +{Math.round(epochElapsedMs)}ms
                  {" · "}Audio: {epochClockProbe.contextTimeSec?.toFixed(2) ?? "—"}s
                  / {epochClockProbe.scheduledStartSec?.toFixed(2) ?? "—"}s
                </small>
                <small>Không phát bù hoặc dời shared epoch. Nếu dùng hai trình duyệt trên cùng iPhone,
                  hãy test trên hai thiết bị riêng và giữ cả hai ứng dụng ở màn hình trước START.</small>
              </div>
            )}
          </PreparingStagePanel>
        </div>
        {!snapshot.audioEnded && <div className="audition-hud" data-hud-keys={hudArt.keys ? "1" : "0"} data-hud-dpad-instant={hudArt.instantDpad ? "1" : "0"} data-hud-dpad-halo={hudArt.haloDpad ? "1" : "0"}>
          {/* Same GameShell song widget, not the discarded custom multiplayer HUD. */}
          <div className="hud-song">
            <div className="song-cover">♫</div>
            <div className="song-copy">
              <strong>{resultsTrackTitle}</strong>
              <span>BPM <b>{props.manifest.gameplay.bpmExact.toFixed(2)}</b></span>
              <div className="song-progress"><i style={{ width: `${songProgress}%` }} /></div>
              <small>{formatTime(snapshot.songTimeMs)} / {formatTime(props.transport.durationMs)}</small>
            </div>
          </div>
          {/* Opponent score/leaderboard in the solo mock are not authoritative.
              Never copy the placeholder numeric opponents into multiplayer. */}
          <div className="top-actions portrait-top-actions">
            <button ref={menuTriggerRef} type="button" disabled={entryCurtainVisible} onClick={() => setMenuOpen(true)} aria-label="Mở menu">
              <span aria-hidden="true">Ⅱ</span><small>MENU</small>
            </button>
          </div>
          <div className={`level-panel ${transitionStyles.gameplayScorePanel}`} aria-label="Tổng điểm của bạn">
            <strong data-testid="gameplay-score">{snapshot.stats.score.toLocaleString()}</strong>
          </div>
          {props.manifest.participants.length > 1 && (
            <div className="leaderboard" aria-label="Bảng điểm trực tiếp tạm tính, do client báo cáo" data-testid="gameplay-live-scores">
              {liveRankings.map((row, rank) => (
                <div className="rank-line blue" key={row.participant.participantId}
                  data-testid={`score-row-${row.participant.participantId}`}
                  data-score-origin={row.participant.participantId === props.participantId
                    ? "local" : row.stats ? "realtime" : "pending"}>
                  <b>{row.stats ? rank + 1 : "—"}</b>
                  <span className="avatar" aria-hidden="true" />
                  <span className="rank-copy">
                    <span>{row.participant.displayName}</span>
                    <strong data-testid={`live-score-${row.participant.participantId}`}>
                      {row.stats ? row.stats.score.toLocaleString() : "—"}
                    </strong>
                  </span>
                </div>
              ))}
            </div>
          )}
          {audioInterrupted && (
            <div className="audio-error" role="alert" data-testid="multiplayer-audio-health">
              <strong>🔇 SOUND ERROR</strong>
              <span>{props.audioContextState && props.audioContextState !== "running"
                ? "AudioContext bị tạm dừng." : "AUDIO STALLED · WebAudio song clock không tiến."}</span>
              <small>Shared epoch không được phép dời hoặc phát nhạc bù.</small>
            </div>
          )}
          <div
            className={`command-zone ${snapshot.started && snapshot.songTimeMs >= 4000 ? "visible" : "pre-intro"}`}
            data-command-hash={snapshot.activeCommandHash}
            data-command-visible={snapshot.commandVisible ? "1" : "0"}
            data-testid="gameplay-command"
          >
          {judgementVisible && snapshot.lastJudgement && (
            <JudgementLabel
              key={`judgement-${snapshot.judgementAtSongTimeMs}`}
              judgement={snapshot.lastJudgement}
              perfectStreak={snapshot.perfectStreak ?? 0}
            />
          )}
            <div className={`command-label ${finishCommandVisible ? "finish" : "normal"} ${transitionStyles.gameplayCommandLabel}`}>
              <span>
                <span className="command-level-prefix">LEVEL <b>{snapshot.activeCommandLevel}</b></span>
                {finishCommandVisible && <strong data-testid="finish-label" style={{ color: "#ffde79", textShadow: "0 0 10px #f43" }}> FINISH MOVE</strong>}
              </span>
            </div>
            <CommandStrip
              command={arrowCommand}
              turn={snapshot.activeCommandTurn}
              completedDirections={snapshot.completedDirections}
              wrongDirection={wrongDirection}
            />
            <div className="gameplay-gauge-hit-area" data-testid="gameplay-gauge" style={{ pointerEvents: "auto" }}>
              <AuditionGauge
                cachedZone={hudArt.glow}
                bpm={props.manifest.gameplay.bpmExact}
                value={snapshot.gaugePercent}
                spaceStartMs={props.manifest.gameplay.spaceStartMs}
                currentTimeMs={snapshot.songTimeMs}
                zoneStart={SCORE_ZONE_START}
                zoneEnd={SCORE_ZONE_END}

              />
            </div>
          </div>

          <PulseControls onResize={pulse.setDockSize} prefs={pulse.prefs} marks={pulse.marks} onMark={pulse.mark}
            disabled={entryCurtainVisible || menuOpen || snapshot.audioEnded || !snapshot.started}
            haloDpad={hudArt.haloDpad} activeDirection={activeDirection} spacePressed={spacePressed} target={nextArrow}
            onInput={pulseInput} />
          {menuOpen && (
            <PortraitGameMenu
              pulse={pulse}
              controlLayout={controlLayout}
              cameraPreset={cameraPreset}
              matchCamera={{mode:matchCameraMode,onChange:mode=>{setMatchCameraModeState(mode);setMatchCameraMode(gamePrefsStorage(),mode);}}}
              controlSize={controlSize}
              controlSpacing={controlSpacing}
              exitConfirmOpen={exitConfirmOpen}
              returnFocusRef={menuTriggerRef}
              onControlLayoutChange={value => { setControlLayout(value); setGamePref(gamePrefsStorage(), "layout", value); }}
              onCameraPresetChange={value => { setCameraPreset(value); setGamePref(gamePrefsStorage(), "camera", value); }}
              onControlSizeChange={value => { setControlSize(value); setGamePref(gamePrefsStorage(), "size", value); }}
              onControlSpacingChange={value => {
                const safe = normalizeControlSpacing(value);
                setControlSpacing(safe); setGamePref(gamePrefsStorage(), "spacing", safe);
              }}
              musicVolume={{ value: musicVolume, onChange: value => {
                if (!Number.isInteger(value) || value < 0 || value > 100) return;
                setMusicVolume(value);
                setMusicVolumePref(gamePrefsStorage(), value);
                props.transport.setMusicVolume(value);
              } }}
              onRestoreGameplayPrefs={restoreGameplayPrefs}
              onRequestExit={() => setExitConfirmOpen(true)}
              onCancelExit={() => setExitConfirmOpen(false)}
              onConfirmExit={() => window.location.assign("/rooms")}
              onClose={closeMenu}
            />
          )}
        </div>}
          {/* Legacy P5.5 E2E probes stay readable but are not a visible HUD element. */}
          <div style={{ position: "absolute", left: 0, bottom: 0, opacity: 0, pointerEvents: "none", fontSize: 1 }}>
            <span data-testid="gameplay-global-level">{snapshot.globalLevel ?? "READY"}</span>
            <span data-testid="gameplay-global-turn">T{snapshot.globalAbsoluteTurn}</span>
            <span data-testid="gameplay-song-time-ms">{Math.round(snapshot.songTimeMs)} ms</span>
            <span data-testid="gameplay-start-at-server-ms">{props.startAtServerMs}</span>
            <span data-testid="gameplay-local-player">{localParticipant?.displayName}</span>
          </div>
        {visibleResults && (
          <section className={transitionStyles.resultsOverlay} aria-label="Kết quả của bạn" data-testid="gameplay-audio-ended">
            <div className={transitionStyles.resultsPanel} ref={resultsPanelRef}>
              <h1 className={transitionStyles.resultsTitle} ref={resultsHeadingRef} tabIndex={-1}>
                <NextImage src="/ui/results/golden-laurel-left.png" width={48} height={80} unoptimized alt="" aria-hidden="true" className={transitionStyles.resultsTitleLaurel} />
                <span className={transitionStyles.resultsTitleWord}>Kết quả</span>
                <NextImage src="/ui/results/golden-laurel-right.png" width={48} height={81} unoptimized alt="" aria-hidden="true" className={transitionStyles.resultsTitleLaurel} />
              </h1>
              <p className={transitionStyles.resultsTrack} data-testid="results-track">{resultsTrackTitle} · {resultsModeLabel}</p>
              <ResultsScoreboard
                rows={projectUnrankedResults({ manifest: props.manifest, localParticipantId: props.participantId,
                  localNaturalScore: visibleResults.stats.score, scopeKey: resultsScoreScopeKey,
                  terminal: scoreReceipts.terminal, bossPresentation, verifiedReturnedPeerIds: [...returnedPeerProofRef.current.ids],
                  legacyV1Live: legacyPeerScore ? { scopeKey: resultsScoreScopeKey,
                    matchId: props.manifest.matchId, byParticipant: currentRemoteScores } : undefined })}
                legacyUnranked={legacyPeerScore}
                portraits={resultPortraits}
                rankedDisplay={terminalRank&&terminalRank.key===terminalRankKey&&terminalRank.runtime===props.runtime
                  &&terminalRank.owner===props.rankOwner?projectRankResultsDraft({manifest:props.manifest,
                    expected:terminalRank.expected,projection:terminalRank.projection,localParticipantId:props.participantId,
                    localNaturalScore:visibleResults.stats.score,scopeKey:resultsScoreScopeKey,terminal:scoreReceipts.terminal,bossPresentation,
                    verifiedReturnedPeerIds:[...returnedPeerProofRef.current.ids]}):undefined} />
              <h2 className={transitionStyles.resultsStatsHeading}>Thống kê của bạn</h2>
              <dl className={transitionStyles.resultsJudgments} aria-label="Thống kê lượt nhảy">
                <div><dt>Perfect</dt><dd>{visibleResults.stats.perfect}</dd></div>
                <div><dt>Great</dt><dd>{visibleResults.stats.great}</dd></div>
                <div><dt>Cool</dt><dd>{visibleResults.stats.cool}</dd></div>
                <div><dt>Bad</dt><dd>{visibleResults.stats.bad}</dd></div>
                <div><dt>Miss</dt><dd>{visibleResults.stats.miss}</dd></div>
              </dl>
              <div className={transitionStyles.resultsMetrics}>
                <p className={transitionStyles.resultsCombo}>Combo cao nhất <strong>{visibleResults.stats.maxCombo}</strong></p>
                {visibleResults.maxPerfectStreak !== undefined && (
                  <p className={transitionStyles.resultsCombo}>Max Perfect Streak <strong data-testid="results-max-perfect-streak">{visibleResults.maxPerfectStreak}</strong></p>
                )}
              </div>
              <div className={transitionStyles.resultsRewardPending} aria-label="Phần thưởng chưa xác nhận">
                <div className={transitionStyles.resultsRewardTile}>
                  <span className={`${transitionStyles.resultsRewardGlyph} ${transitionStyles.resultsRewardGlyphExp}`} aria-hidden="true">★</span>
                  <span><strong>EXP</strong><small>{frozenModeId===BOSS_ROOM_MODE?"Không thưởng trong TEST":"Đang xác nhận"}</small></span>
                </div>
                <div className={transitionStyles.resultsRewardTile}>
                  <span className={`${transitionStyles.resultsRewardGlyph} ${transitionStyles.resultsRewardGlyphCoin}`} aria-hidden="true">★</span>
                  <span><strong>Coin</strong><small>{frozenModeId===BOSS_ROOM_MODE?"Không thưởng trong TEST":"Đang xác nhận"}</small></span>
                </div>
              </div>
              {resultsReturnEnabled ? (
                <>
                  <small data-testid="results-return-status" aria-live="polite">
                    {canRecheckReturn ? "Chưa xác minh được kết quả trở về phòng. Hãy kiểm tra lại."
                      : currentReturnTiming?.intent ? "Đang đồng bộ trở về phòng…"
                      : currentReturnTiming ? `Trở về phòng chờ sau ${currentReturnTiming.seconds}s` : "Đang hiển thị kết quả…"}
                  </small>
                  <button type="button" data-testid="results-return-button"
                    disabled={!currentReturnTiming || (currentReturnTiming.intent && !canRecheckReturn)}
                    onClick={() => canRecheckReturn
                      ? resultsReturnRef.current?.onRecheckReturn?.()
                      : requestResultsReturn(true)}>{canRecheckReturn ? "Kiểm tra lại" : "Về cùng phòng chờ"}</button>
                </>
              ) : (
                <>
                  <small>Chưa thể trở về cùng phòng chờ.</small>
                  <button type="button" onClick={() => window.location.assign("/rooms")}>Thoát ra danh sách phòng</button>
                </>
              )}
            </div>
          </section>
        )}
      </section>
    </main>
  );
}
