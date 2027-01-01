"use client";

import {BOSS_ROOM_MODE,isReviewedBossSong} from "../../multiplayer/boss-room-contract";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {selectFrozenScoringVersion,mintMountedScoringCapability,sealedScoringPin,type FrozenScoringCapability} from "../../multiplayer/scoring-version";
import { textFieldFocus } from "../textFieldFocus";
import { getRoomStagePresentation, getStagePickerThumbnail, LEGACY_STAGES } from "./stage-picker-thumbnails";
import { configureSharedPlaybackSession, createWebAudioContext, primeReviewedAudioContext, verifyReviewedAudioGestureClock, WebAudioTransport } from "../../game/web-audio-transport";
import { gamePrefsStorage, readMusicVolume } from "../settings/game-prefs";
import { RoomMetadataTransportError, isRetryableRoomMetadataError } from "../../multiplayer/room-metadata-retry";
import {
  captureWaitingRecoveryScope, isWaitingRoomSyncTerminalError, shouldAutoRecoverWaitingRoom, waitingRecoverySnapshotMatches,
  waitingRoomSyncIndicatorState, waitingRoomSyncRetryDelay,
} from "../../multiplayer/waiting-room-auto-sync";
import { retryReadyCas } from "../../multiplayer/ready-cas-retry";
import { retryPreloadCas, type PreloadCasAction } from "../../multiplayer/preload-cas-retry";
import {
  canStartRoom,
  changeMode,
  changeSong,
  changeStage,
  closeSlot,
  openSlot,
  removeParticipant,
  setGuestReady,
} from "../../multiplayer/room-state";
import { applyServerRoomSnapshot, isCanonicalRoomSnapshot } from "../../multiplayer/room-sync";
import { deriveCanonicalFrozenScoringPin, type CanonicalFrozenScoringPin } from "../../multiplayer/scoring-pin";
import { activeBindingDraftEnabled, readOwnActiveBinding } from "../../multiplayer/active-binding-draft";
import { PlayingLifecycleDraft, readPlayingEpisodeAuthorityDraft } from "../../multiplayer/playing-lifecycle-draft";
import { latchLobbyPresence, projectRoomForPresence } from "../../multiplayer/lobby-presence";
import { SupabaseRealtimeRoomTransport } from "../../multiplayer/supabase-realtime-transport";
import { scheduleMultiplayerAudioGameplay } from "../../multiplayer/audio-gameplay-start";
import type { MultiplayerGameplayJudgementEvent, MultiplayerGameplayRuntime } from "../../multiplayer/gameplay-runtime";
import { validatePresentationJudgement, type RemoteJudgementTraceReason } from "../../multiplayer/remote-judgement";
import {
  freezeLobbyMatch,
  matchManifestMatchesRoom,
} from "../../multiplayer/lobby-match-freeze";
import type { MatchManifest } from "../../multiplayer/types";
import {
  beginLobbyPreload,
  restoreRoomMatchStartSession,
} from "../../multiplayer/lobby-start-handoff";
import {
  preloadFrozenLobbyMatch,
  prepareLobbyMatchFreezeInput,
  resolveFrozenLobbyMusic,
} from "./lobby-match-content";
import {
  allClientsLoaded,
  createLoadedAckForSession,
  deriveSharedCountdown,
} from "../../multiplayer/match-start-protocol";
import {
  estimateServerClockOffset,
  estimateServerNowMs,
  type ClockSyncEstimate,
  type ClockSyncSample,
  type SharedStartPlan,
} from "../../multiplayer/shared-clock";
import type { RoomTransportStatus } from "../../multiplayer/transport";
import {
  createP51WaitingRoomFixture,
  createP53QaGuestParticipant,
  createP53SyncedWaitingRoomBase,
} from "../../multiplayer/waiting-room-qa";
import { isReviewedAudioIdentity, WAITING_ROOM_MAX_PLAYERS, type RoomParticipant, type RoomSlotIndex, type RoomState } from "../../multiplayer/types";
import { avatarCharacterAssetId } from "../../multiplayer/avatar-character";
import { getCharacterCatalogEntry } from "../character/character-catalog";
import { roomContainsNonPlayableCharacter } from "../character/m3-lobby-appearance";
import { isM3CatalogAvatar } from "../character/m3-stage3d-qa-gate";
import LiveMultiplayerGameplay from "./LiveMultiplayerGameplay";
import type { MountedPanelControlPort } from "../../multiplayer/mounted-waiting-dispatcher";
import { useResultsReturn } from "./useResultsReturn";
import { useLobbyAssetWarmup } from "./useLobbyAssetWarmup";
import { useMountedWaitingPreparation } from "./useMountedWaitingPreparation";
import { useWaitingReviewedAudio } from "./useWaitingReviewedAudio";
import { WAITING_REVIEWED_AUDIO_CLIENT_ENABLED } from "../../multiplayer/waiting-reviewed-audio-contract";
import type { WaitingAudioProof } from "../../multiplayer/waiting-reviewed-audio";
import { isUniqueFreshFrozenLobbyMusic } from "./lobby-match-content";
import type { WaitingPresentation } from "../../multiplayer/waiting-preparation-coordinator";
import { useLobbyAudioWarmup } from "./useLobbyAudioWarmup";
import { useLobbyClockWarmup } from "./useLobbyClockWarmup";
import { lobbyAudioWarmupIdentity, usableWarmClock, warmClockMatchesProbe } from "../../multiplayer/lobby-media-warmup";
import StageLaunchArtwork, {chooseLoadingArtwork,type LoadingArtworkVariant} from "./StageLaunchArtwork";
import PreparingStagePanel from "./PreparingStagePanel";
import { recordC3StartCheckpoint } from "./c3-start-trace";
import { PerformanceDiagnostics } from "../diagnostics/performance-diagnostics";
import PerformanceDiagnosticsOverlay from "../diagnostics/PerformanceDiagnosticsOverlay";
import { readPerformanceDiagnosticsOptIn } from "../diagnostics/performance-diagnostics-opt-in";
import WaitingRoomStage3D, {
  qaM3StageRosterKey,
  type WaitingRoomCalibrationLayout,
  type WaitingRoomStageView,
  type WaitingRoomVisualPreset,
} from "./WaitingRoomStage3D";
import WaitingRoomGoldenTraceSvg, { type WaitingRoomGoldenTraceMode } from "./WaitingRoomGoldenTraceSvg";
import styles from "./WaitingRoomPanel.module.css";
import GoldenWaitingDockSkin from "./GoldenWaitingDockSkin";
import { WAITING_ROOM_PORTRAIT_LIMIT, waitingRoomPortraitKey } from "./waiting-room-portrait";

const QA_PINNED_RELEASE_WARMUP = process.env.NEXT_PUBLIC_VERCEL_ENV === "preview"
  && process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF === "pc1-preview/dm37-qa-b920bc8"
  && process.env.NEXT_PUBLIC_VERCEL_GIT_REPO_ID === "1346275720";

// A fresh signed read may replace an immutable RoomState object without
// changing its content. Local audio proof must reject actual mutation, not
// an equivalent object allocation during a 200ms sample.
function sameReviewedRoomSnapshot(expected: RoomState, current: RoomState): boolean {
  if (expected === current) return true;
  if (expected.roomId !== current.roomId || expected.revision !== current.revision
    || expected.status !== current.status) return false;
  const canonical = (snapshot: RoomState) => JSON.stringify(snapshot, (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : value);
  return canonical(expected) === canonical(current);
}

// Gate-ON may only prepare the exact current reviewed frozen binding.
function currentReviewedTransportIdentity(
  room: RoomState,
  session: ReturnType<typeof restoreRoomMatchStartSession>,
) {
  const binding = room.matchStart;
  if (!binding || typeof binding !== "object" || Array.isArray(binding)
    || !isReviewedAudioIdentity(binding.reviewedAudio)
    || typeof binding.matchId !== "string" || !binding.matchId
    || !Number.isSafeInteger(binding.roomRevision) || binding.roomRevision < 1
    || !Number.isSafeInteger(binding.startRevision) || binding.startRevision < 1
    || binding.matchId !== session.matchId || binding.roomRevision !== session.roomRevision
    || binding.startRevision !== session.startRevision
    || binding.manifest?.roomId !== session.manifest.roomId
    || binding.manifest?.matchId !== session.manifest.matchId
    || binding.manifest?.roomRevision !== session.manifest.roomRevision
    || room.roomId !== session.manifest.roomId) return null;
  try {
    if (!isCanonicalRoomSnapshot(room)) return null;
  } catch {
    return null;
  }
  const audioVersion = binding.manifest?.content?.audioVersion;
  if (typeof audioVersion !== "string" || !audioVersion || audioVersion.length > 512
    || audioVersion !== session.manifest.content.audioVersion) return null;
  return { ...binding.reviewedAudio, audioVersion };
}

type PanelKind = "song" | "stage" | "player" | null;
type SyncClientRole = "host" | "guest";
type LobbySyncOptions = {
  enabled: true;
  roomId: string;
  participantId: string;
  role: SyncClientRole;
};
type RealtimeConfig = {
  transport: "supabase-realtime";
  protocolVersion: 1;
  supabaseUrl: string;
  publishableKey: string;
};

type RoomApiResponse = {
  ok: boolean;
  snapshot?: RoomState | null;
  conflict?: boolean;
  error?: string;
};

type RoomMutationResult = {
  snapshot: RoomState;
  conflict: boolean;
};

type PreparedGameplayAudio = {
  sessionKey: string;
  transport: WebAudioTransport;
};

type ScheduledGameplay = {
  retainedScoringPin: (CanonicalFrozenScoringPin & {scoringVersion:"danceup-scoring-v2"}) | null;
  sessionKey: string;
  transport: WebAudioTransport;
  runtime: MultiplayerGameplayRuntime;
  plan: SharedStartPlan;
  startAtServerMs: number;
};

type ClockApiResponse = {
  protocolVersion?: number;
  serverReceiveMs?: number;
  serverSendMs?: number;
  error?: string;
};

const LOBBY_CLOCK_SAMPLE_COUNT = 5;
const LOBBY_CLOCK_MIN_SAMPLES = 3;

// Browser state can change across await; read it again through accessors
// rather than allowing TypeScript to preserve pre-await narrowing.
function isLobbyBrowserOnline() { return navigator.onLine !== false; }
function isLobbyAudioClosed(context: AudioContext) { return context.state === "closed"; }

async function fetchLobbyClockSample(timeoutMs = 4000, signal?: AbortSignal): Promise<ClockSyncSample> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  const clientSendMonotonicMs = performance.now();
  try {
    const response = await fetch("/api/multiplayer/clock", {
      method: "POST",
      cache: "no-store",
      signal: controller.signal,
    });
    const clientReceiveMonotonicMs = performance.now();
    const data = await response.json() as ClockApiResponse;
    if (!response.ok
      || data.protocolVersion !== 1
      || !Number.isFinite(data.serverReceiveMs)
      || !Number.isFinite(data.serverSendMs)) {
      throw new Error(data.error ?? `Clock sample failed (${response.status}).`);
    }
    return {
      clientSendMonotonicMs,
      serverReceiveMs: data.serverReceiveMs as number,
      serverSendMs: data.serverSendMs as number,
      clientReceiveMonotonicMs,
    };
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener("abort", abort);
  }
}

async function sampleLobbyServerClock(signal?: AbortSignal): Promise<ClockSyncEstimate> {
  const samples: ClockSyncSample[] = [];
  let lastError: unknown = null;

  for (let attempt = 0; attempt < LOBBY_CLOCK_SAMPLE_COUNT; attempt += 1) {
    try {
      if (signal?.aborted) throw new Error("Clock warmup cancelled.");
      samples.push(await fetchLobbyClockSample(4000, signal));
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
    }
  }

  if (samples.length < LOBBY_CLOCK_MIN_SAMPLES) {
    throw lastError instanceof Error
      ? lastError
      : new Error("Not enough server clock samples for shared countdown.");
  }
  return estimateServerClockOffset(samples);
}

async function postRoomMutation(payload: Record<string, unknown>, timeoutMs = 8000): Promise<RoomMutationResult> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch("/api/multiplayer/room", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (response.status >= 500 || response.status === 408 || response.status === 429) {
      throw new RoomMetadataTransportError(`Room service unavailable (${response.status}).`);
    }
    const data = await response.json() as RoomApiResponse;
    if (data.conflict && data.snapshot && isCanonicalRoomSnapshot(data.snapshot)) {
      return { snapshot: data.snapshot, conflict: true };
    }
    if (!response.ok || !data.ok || !data.snapshot) {
      throw new Error(data.error ?? `Room mutation failed (${response.status}).`);
    }
    if (!isCanonicalRoomSnapshot(data.snapshot)) throw new Error("Server returned an invalid room snapshot.");
    return { snapshot: data.snapshot, conflict: false };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new RoomMetadataTransportError("Room update timed out. Please retry.");
    }
    if (error instanceof SyntaxError) throw new RoomMetadataTransportError("Room response incomplete. Refresh canonical state.");
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function fetchRoomSnapshot(roomId: string, timeoutMs = 8000): Promise<RoomState> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`/api/multiplayer/room?roomId=${encodeURIComponent(roomId)}`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.status >= 500 || response.status === 408 || response.status === 429) {
      throw new RoomMetadataTransportError(`Room service unavailable (${response.status}).`);
    }
    const data = await response.json() as RoomApiResponse;
    if (!response.ok || !data.ok || !data.snapshot) {
      throw new Error(data.error ?? `Room fetch failed (${response.status}).`);
    }
    if (!isCanonicalRoomSnapshot(data.snapshot)) throw new Error("Server returned an invalid room snapshot.");
    return data.snapshot;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new RoomMetadataTransportError("Room refresh timed out. Please retry.");
    }
    if (error instanceof SyntaxError) throw new RoomMetadataTransportError("Room response incomplete. Retry canonical refresh.");
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

// Host START performs two read-only canonical checks (before and after content
// resolution). A transient GET timeout must not abandon an otherwise READY
// room; a second GET is safe because it neither mutates CAS nor starts a match.
// Each fetchRoomSnapshot call owns a fresh AbortController and an 8s deadline.
// Domain/invalid-snapshot errors are NOT retried.
async function fetchStartCanonicalSnapshot(roomId: string): Promise<RoomState> {
  try {
    return await fetchRoomSnapshot(roomId);
  } catch (error) {
    if (!isRetryableRoomMetadataError(error)) throw error;
    return fetchRoomSnapshot(roomId);
  }
}

type SongOption = {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  duration: string;
  difficulty: "Easy" | "Normal" | "Hard";
  playable: boolean;
  accent: string;
};

const SONGS: readonly SongOption[] = [
  { id: "aloha", title: "Aloha", artist: "Audition", bpm: 101, duration: "04:37", difficulty: "Easy", playable: true, accent: "A" },
  { id: "flying-temple", title: "Flying Temple", artist: "Tricks & Traps", bpm: 128, duration: "02:17", difficulty: "Normal", playable: true, accent: "F" },
  { id: "please-tell-me-why", title: "Please Tell Me Why", artist: "Audition", bpm: 80, duration: "04:26", difficulty: "Easy", playable: true, accent: "P" },
  { id: "hey-beautiful", title: "Hey Beautiful", artist: "Audition", bpm: 128, duration: "02:45", difficulty: "Easy", playable: false, accent: "H" },
  { id: "in-my-arms", title: "In My Arms", artist: "Kylie Minogue", bpm: 128, duration: "03:20", difficulty: "Normal", playable: false, accent: "I" },
  { id: "beat-city", title: "Beat City", artist: "Audition", bpm: 120, duration: "02:30", difficulty: "Hard", playable: false, accent: "B" },
  { id: "party-summer-night", title: "Party Summer Night", artist: "Audition", bpm: 96, duration: "02:18", difficulty: "Easy", playable: false, accent: "S" },
];

// Host options must use runnable Stage Catalog IDs, not placeholder venue
// names. RoomState/Supabase CAS keeps ownership of stage mutations and resets
// guest Ready as before. Retain labels for already-persisted legacy rooms.
const STAGES = [
  { id: "bright-stage-v1", name: "Bright Stage", detail: "Sân khấu sáng", icon: "✦" },
  { id: "neon-stage-v1", name: "Neon Stage", detail: "Sân khấu ánh sáng neon", icon: "◇" },
  { id: "basketball-court-v1", name: "Basketball Court", detail: "Sân bóng rổ graffiti", icon: "🏀" },
  { id: "classroom-v1", name: "Haunted Classroom", detail: "Lớp học ma · Cửa sổ đêm", icon: "👻" },
] as const;

function initials(name: string) {
  return name.split(/\s+/).map(part => part[0]).join("").slice(0, 2).toUpperCase();
}

function participantPortraitUrl(participant: RoomParticipant) {
  return getCharacterCatalogEntry(avatarCharacterAssetId(participant.avatar))?.portraitUrl ?? null;
}

function WaitingRoomCardImage({
  src, initials, testId,
}: { src: string | null; initials: string; testId: string }) {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  return <>
    {state !== "ready" && initials}
    {src && state !== "error" && (
      // Keep the fallback until the current local render is available.
      // eslint-disable-next-line @next/next/no-img-element
      <img alt="" aria-hidden="true" data-testid={testId} src={src}
        style={state === "ready" ? undefined : { display: "none" }}
        onLoad={() => setState("ready")} onError={() => setState("error")} />
    )}
  </>;
}

function statusLabel(participant: RoomParticipant) {
  if (participant.role === "host") return "HOST";
  if (participant.kind === "bot") return "READY";
  return participant.readyState === "ready" ? "READY" : "NOT READY";
}

function modeLabel(modeId: string) {
  return modeId === BOSS_ROOM_MODE ? "Boss hiện đại" : modeId === "solo-easy-battle" ? "Solo Easy" : modeId === "team-easy" ? "Team Easy" : modeId;
}

function activePreloadExit(room: RoomState, participantId: string) {
  const binding = room.matchStart;
  const actor = room.participants.find(item => item.participantId === participantId);
  if (room.status !== "preloading" || binding?.phase !== "preloading"
    || binding.startAtServerMs != null || !actor || actor.kind !== "human"
    || !binding.manifest.participants.some(item => item.participantId === participantId)) return null;
  if (actor.role === "host" ? room.hostParticipantId !== participantId : room.hostParticipantId === participantId) return null;
  return {
    key: JSON.stringify([room.roomId, binding.matchId, binding.roomRevision, binding.startRevision, participantId]),
    roomId: room.roomId,
    actorParticipantId: participantId,
    action: actor.role === "host" ? "cancel-preload" as const : "leave-preload" as const,
    matchId: binding.matchId,
    roomRevision: binding.roomRevision,
    startRevision: binding.startRevision,
    expectedRevision: room.revision,
  };
}
type PreloadExitIntent = NonNullable<ReturnType<typeof activePreloadExit>>;
type PreloadExitNotice = { key: string; message: string; unresolvedRevision?: number };

// Bind a confirmation to the actual canonical actor, target and roster revision.
function kickIntentKey(room: RoomState, actorParticipantId: string, targetParticipantId: string) {
  if (room.status !== "waiting" || room.matchStart || room.hostParticipantId !== actorParticipantId
    || targetParticipantId === actorParticipantId) return null;
  const actor = room.participants.find(item => item.participantId === actorParticipantId);
  const target = room.participants.find(item => item.participantId === targetParticipantId);
  if (!actor || actor.kind !== "human" || actor.role !== "host" || !target || target.role !== "guest" || (room.modeId===BOSS_ROOM_MODE&&target.kind==="bot")) return null;
  return JSON.stringify([room.roomId, room.revision, actorParticipantId, targetParticipantId,
    room.participants.map(item => [item.participantId, item.kind, item.role, item.displayName, item.slotIndex])]);
}

function roomRevisionReason(action: unknown): "participant" | "song" | "mode" | "slot" | "other" {
  if (action === "join" || action === "ready" || action === "leave"
    || action === "kick" || action === "transfer-host") return "participant";
  if (action === "song") return "song";
  if (action === "mode") return "mode";
  if (action === "stage" || action === "open-slot" || action === "close-slot") return "slot";
  return "other";
}

type WaitingRoomPanelProps = {
  initialSync?: {
    roomId: string;
    role: SyncClientRole;
    participantId?: string;
    /** Entry Flow reads an existing canonical room; QA still bootstraps. */
    entryFlow?: boolean;
  } | null;
  initialRoom?: RoomState;
  calibrationMode?: boolean;
  blueprintMode?: boolean;
  fixMapMode?: boolean;
  goldenTrace?: {
    enabled: boolean;
    opacity: number;
    mode: WaitingRoomGoldenTraceMode;
  } | null;
  visualPreset?: WaitingRoomVisualPreset;
  suppressLegacyAudioWarmup?: boolean;
  /** Dormant request: a mounted lifecycle owner may not enter legacy Panel.
   * Separate adapter must prove exact binding and replace legacy operations. */
  mountedLifecycleRequested?: boolean;
  mountedControl?: MountedPanelControlPort<RoomState>;
  onMountedWaitingLeaveConfirmed?: (port: MountedPanelControlPort<RoomState>) => ((accepted:boolean)=>void)|null;
};


export default function WaitingRoomPanel(props:WaitingRoomPanelProps){
  if(props.mountedLifecycleRequested){
    const persistent=props.mountedControl?.persistentRequested()===true;
    const verified=persistent?props.mountedControl?.renderCurrent():props.mountedControl?.current();
    if(!verified||!isCanonicalRoomSnapshot(verified.snapshot)||(!persistent&&(verified.snapshot.status!=="waiting"||verified.snapshot.matchStart)))
      return <main data-testid="mounted-waiting-panel-blocked" role="status">Chưa có xác minh đầy đủ cho phiên phòng. Không hiển thị trạng thái cũ.</main>;
    return <LegacyWaitingRoomPanel {...props} initialRoom={verified.snapshot} suppressLegacyAudioWarmup={persistent||props.suppressLegacyAudioWarmup}
      initialSync={{roomId:verified.snapshot.roomId,participantId:verified.actorId,role:verified.role,entryFlow:true}}/>;
  }
  return <LegacyWaitingRoomPanel {...props} mountedControl={undefined}/>;
}

function LegacyWaitingRoomPanel({
  initialSync = null,
  initialRoom,
  calibrationMode = false,
  blueprintMode = false,
  fixMapMode = false,
  goldenTrace = null,
  visualPreset = "default",
  suppressLegacyAudioWarmup = false,
  mountedControl,
  onMountedWaitingLeaveConfirmed,
}: WaitingRoomPanelProps) {
  const goldenEntry = Boolean(initialSync?.entryFlow);
  const [roomArtworkReady, setRoomArtworkReady] = useState(false);
  const showRoomArtwork = goldenEntry && visualPreset === "sketch" && !blueprintMode && !calibrationMode;
  const initialParticipantId = initialSync?.participantId
    ?? (initialSync?.role === "guest" ? "p51-guest" : "p51-host");
  const [room, setRoom] = useState(() => initialRoom ?? (initialSync
    ? createP53SyncedWaitingRoomBase(initialSync.roomId)
    : createP51WaitingRoomFixture()));
  const [portraits, setPortraits] = useState<{ roomId: string; byLook: Map<string, string> } | null>(null);
  const onAppearancePortrait = useCallback((scopeRoomId: string, appearanceKey: string, src: string) => {
    setPortraits(current => {
      const byLook = new Map(current?.roomId === scopeRoomId ? current.byLook : undefined);
      byLook.delete(appearanceKey);
      byLook.set(appearanceKey, src);
      if (byLook.size > WAITING_ROOM_PORTRAIT_LIMIT) byLook.delete(byLook.keys().next().value!);
      return { roomId: scopeRoomId, byLook };
    });
  }, []);
  const [viewParticipantId, setViewParticipantId] = useState(
    initialSync ? initialParticipantId : room.hostParticipantId,
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [stagePage, setStagePage] = useState(0);
  const [viewMode, setViewMode] = useState<WaitingRoomStageView>("wide");
  const [selectedParticipantId, setSelectedParticipantId] = useState<string | null>(
    goldenEntry ? room.hostParticipantId : initialSync ? initialParticipantId : room.hostParticipantId,
  );
  const [calibrationLayout, setCalibrationLayout] = useState<WaitingRoomCalibrationLayout>({});
  const [calibrationResetToken, setCalibrationResetToken] = useState(0);
  const [calibrationExport, setCalibrationExport] = useState("");
  const [panel, setPanel] = useState<PanelKind>(null);
  const goldenPickerRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!goldenEntry) return;
    const dialog = goldenPickerRef.current;
    if (room.status !== "waiting") {
      // Native dialogs are above all CSS stacking contexts. Discard picker
      // state even when the gameplay branch unmounts the actual DOM dialog.
      if (dialog?.open) dialog.close();
      // eslint-disable-next-line react-hooks/set-state-in-effect -- discard stale UI on a canonical lifecycle transition
      if (panel) setPanel(null);
      return;
    }
    if (panel && dialog && !dialog.open) dialog.showModal();
    // No native onClose state write: an older close event may arrive after a new picker opens.
    if (!panel && dialog?.open) dialog.close();
  }, [goldenEntry, panel, room.status]);
  const [songDraft, setSongDraft] = useState(room.selectedSongId ?? "aloha");
  const songPendingRef = useRef(false);
  const songStatusRef = useRef<HTMLParagraphElement>(null);
  const songCloseRef = useRef<HTMLButtonElement>(null);
  const [songPending, setSongPending] = useState(false);
  const [songFeedback, setSongFeedback] = useState<string | null>(null);
  const [songNeedsRefresh, setSongNeedsRefresh] = useState(false);
  // Draft/confirmation remains local to the legacy lobby QA surface.
  const [stageDraft, setStageDraft] = useState(room.selectedStageId);
  const stagePendingRef = useRef(false);
  const [stagePending, setStagePending] = useState(false);
  const [stageFeedback, setStageFeedback] = useState<string | null>(null);
  const [songSearch, setSongSearch] = useState("");
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [syncOptions, setSyncOptions] = useState<LobbySyncOptions | null>(() => initialSync
    ? {
        enabled: true,
        roomId: initialSync.roomId,
        participantId: initialParticipantId,
        role: initialSync.role,
      }
    : null);
  const [syncStatus, setSyncStatus] = useState<RoomTransportStatus>("idle");
  const [syncDetail, setSyncDetail] = useState<string | null>(null);
  const [browserOnline, setBrowserOnline] = useState(true);
  useEffect(() => {
    const update = () => setBrowserOnline(navigator.onLine !== false);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const [readyIntentPending, setReadyIntentPending] = useState(false);
  const [leaveIntentPending, setLeaveIntentPending] = useState(false);
  const [manualHostTransferPending, setManualHostTransferPending] = useState(false);
  const kickPendingRef = useRef(false);
  const [kickPending, setKickPending] = useState(false);
  const [leftRoom, setLeftRoom] = useState(false);
  const entryRemovedRef = useRef(false);
  const entryManualLeaveRef = useRef(false);
  const entryGuestReadRef = useRef<{ roomId: string; participantId: string; revision: number } | null>(null);
  const entryRemovalInFlightRef = useRef<Promise<boolean> | null>(null);
  const entryRemovalContextRef = useRef<{ scope: LobbySyncOptions | null; blocked: boolean }>({
    scope: null, blocked: true,
  });
  const allowRoomRecoveryRef = useRef(true);
  allowRoomRecoveryRef.current = !entryRemovedRef.current && !leftRoom && !leaveIntentPending;
  const [startIntentPending, setStartIntentPending] = useState(false);
  // Lock the logical reviewed START immediately, but do not tear down/render
  // the expensive launch visuals while proving the local audio clock.
  const [startGestureProofPending, setStartGestureProofPending] = useState(false);
  const startGestureAttemptRef = useRef<symbol | null>(null);
  const startVisualCommitRef = useRef<{ attempt: symbol; resolve: (committed: boolean) => void } | null>(null);
  useEffect(() => {
    const pending = startVisualCommitRef.current;
    if (!startIntentPending || startGestureProofPending || !pending
      || pending.attempt !== startGestureAttemptRef.current) return;
    // React passive unmount cleanup runs before passive mount effects for the
    // committed tree. Only then begin the existing manifest/preload work.
    startVisualCommitRef.current = null;
    pending.resolve(true);
  }, [startIntentPending, startGestureProofPending]);
  useEffect(() => () => {
    startGestureAttemptRef.current = null;
    const pending = startVisualCommitRef.current;
    startVisualCommitRef.current = null;
    pending?.resolve(false);
  }, []);
  const [frozenMatchManifest, setFrozenMatchManifest] = useState<MatchManifest | null>(null);
  const [presentParticipantIds, setPresentParticipantIds] = useState<readonly string[]>(
    initialSync ? [initialParticipantId] : [],
  );
  const [clockSyncState, setClockSyncState] = useState<{
    sessionKey: string;
    estimate: ClockSyncEstimate;
  } | null>(null);
  // Keep terminal clock failures separate from syncDetail: preload/audio
  // notifications must not mask the only recovery path on an iPhone.
  const [clockSyncFailure, setClockSyncFailure] = useState<{
    sessionKey: string;
    message: string;
  } | null>(null);
  const [clockRetryNonce, setClockRetryNonce] = useState(0);
  const [preloadRetryNonce, setPreloadRetryNonce] = useState(0);
  const [preloadCasFailure, setPreloadCasFailure] = useState<{ sessionKey: string; message: string; unsent?: boolean } | null>(null);
  // An actual frozen-content error must survive RoomState CAS conflict notices.
  const [preloadContentFailure, setPreloadContentFailure] = useState<{ sessionKey: string; message: string } | null>(null);
  const [countdownNowMonotonicMs, setCountdownNowMonotonicMs] = useState<number | null>(null);
  const [gameplayAudioReadyKey, setGameplayAudioReadyKey] = useState<string | null>(null);
  const [gameplaySchedule, setGameplaySchedule] = useState<ScheduledGameplay | null>(null);
  const [gameplayPresentationJudgement, setGameplayPresentationJudgement] = useState<MultiplayerGameplayJudgementEvent | null>(null);
  const [gameplayHandoffError, setGameplayHandoffError] = useState<string | null>(null);
  const [lateMountedAudio,setLateMountedAudio]=useState<{key:string;lateByMs:number}|null>(null);
  const [audioActivationNonce, setAudioActivationNonce] = useState(0);
  const [gameplayAudioContextState, setGameplayAudioContextState] =
    useState<AudioContextState | null>(null);
  const roomRef = useRef(room);
  const transportRef = useRef<SupabaseRealtimeRoomTransport | null>(null);
  const playingLifecycleRef = useRef<PlayingLifecycleDraft | null>(null);
  const playingTransitionRef = useRef<((before: RoomState, after: RoomState) => void) | null>(null);
  const preloadAttemptRef = useRef<string | null>(null);
  const loadedRecoveryRef = useRef<AbortController | null>(null);
  const automaticLoadedRecoveryKeyRef = useRef<string | null>(null);
  const automaticUnsentLoadedKeyRef = useRef<string | null>(null);
  const automaticUnsentSyncKeyRef = useRef<string | null>(null);
  const [loadedRecoveryPending, setLoadedRecoveryPending] = useState(false);
  const preloadExitInFlightRef = useRef<object | null>(null);
  const preloadExitMountedRef = useRef(false);
  const [preloadExitPending, setPreloadExitPending] = useState(false);
  const [preloadExitNotice, setPreloadExitNotice] = useState<PreloadExitNotice | null>(null);
  useEffect(() => {
    preloadExitMountedRef.current = true;
    return () => {
      preloadExitMountedRef.current = false;
      preloadExitInFlightRef.current = null;
    };
  }, []);
  // Local presentation latency only. Do not persist participant/room IDs
  // or use this monotonic timestamp for gameplay timing.
  const launchObservationRef = useRef<{
    sessionKey: string | null; atMs: number; origin: "host-start" | "match-observed";
  } | null>(null);
  // A successful asset preload remains cached when only its LOADED CAS needs retry.
  const preloadReadinessRef = useRef<{
    sessionKey: string;
    readiness: Awaited<ReturnType<typeof preloadFrozenLobbyMatch>>;
  } | null>(null);
  const countdownAttemptRef = useRef<string | null>(null);
  const clockRetryRequestedRef = useRef(false);
  const gameplayAudioContextRef = useRef<AudioContext | null>(null);
  const reviewedPrimeRef = useRef<{ context: AudioContext; stop: () => void } | null>(null);
  const reviewedClockFailureRef = useRef<AudioContext | null>(null);
  const reviewedReadyProbeRef = useRef<object | null>(null);
  const diagnosticsRef = useRef<PerformanceDiagnostics | null>(null);
  const [performanceDiagnostics, setPerformanceDiagnostics] = useState<PerformanceDiagnostics | null>(null);
  useEffect(() => {
    if (!readPerformanceDiagnosticsOptIn()) return;
    const diagnostics = new PerformanceDiagnostics();
    diagnosticsRef.current = diagnostics;
    diagnostics.start();
    setPerformanceDiagnostics(diagnostics);
    return () => { diagnosticsRef.current = null; diagnostics.dispose(); };
  }, []);
  const gameplayAudioRef = useRef<PreparedGameplayAudio | null>(null);
  const preloadedScoringRef=useRef<{sessionKey:string;capability:FrozenScoringCapability}|null>(null);
  const gameplayAudioPrepareAttemptRef = useRef<string | null>(null);
  const gameplayScheduleAttemptRef = useRef<string | null>(null);
  const terminalLateMountedAudioKeyRef = useRef<string | null>(null);
  // Track the immutable epoch independently of React effect dependencies.
  // Realtime updates, resampling and explicit audio gestures must not cancel
  // an in-flight source.start() for the SAME match/epoch.
  const audioScheduleIdentityRef = useRef<string | null>(null);
  const activeAudioScheduleAttemptRef = useRef<{ key: string; cancelled: boolean } | null>(null);
  const audioScheduleMountedRef = useRef(false);
  const gameplayRuntimeRef = useRef<MultiplayerGameplayRuntime | null>(null);
  const playingTransitionAttemptRef = useRef<string | null>(null);
  const [canonicalSync, setCanonicalSync] = useState<{
    key: string; state: "checking" | "verified" | "error"; message?: string;
  } | null>(null);
  const canonicalSyncRef = useRef(canonicalSync);
  const recoverRoomSyncRef = useRef<(() => Promise<void>) | null>(null);
  const activeRoomRecoveryRef = useRef<{ key: string; promise: Promise<void> } | null>(null);
  const readyAttemptRef = useRef<object | null>(null);
  const [readyFailure, setReadyFailure] = useState<{ desiredReady: boolean; message: string } | null>(null);
  const syncKey = syncOptions ? `${syncOptions.roomId}:${syncOptions.participantId}:${syncOptions.role}` : null;
  const setCanonicalHealth = (next: NonNullable<typeof canonicalSync>) => {
    canonicalSyncRef.current = next;
    setCanonicalSync(next);
  };
  const canonicalVerified = mountedControl
    ? Boolean(mountedControl.verifiedForRender()?.snapshot===roomRef.current)
    : !syncOptions || (canonicalSync?.key === syncKey
      && canonicalSync.state === "verified" && syncStatus === "connected");
  // Local speculative preparation only. A START must never wait on this hook;
  // frozen PRELOADING remains the sole LOADED authority.
  const waitingWarmupEnabled = Boolean(!mountedControl&&syncOptions && canonicalVerified
    && browserOnline && room.status === "waiting" && !leftRoom && !leaveIntentPending && !startIntentPending);
  const [qaWarmupRosterKey, setQaWarmupRosterKey] = useState<string | null>(null);
  const [qaPreparationStage, setQaPreparationStage] = useState<WaitingPresentation | null>(null);
  const currentQaRosterKey = QA_PINNED_RELEASE_WARMUP
    ? qaM3StageRosterKey(room.roomId, visualPreset, room.participants) : null;
  const avatarStageReady = !QA_PINNED_RELEASE_WARMUP || !room.participants.some(participant => isM3CatalogAvatar(participant.avatar))
    || qaWarmupRosterKey === currentQaRosterKey;
  // Mounted path restores only non-authoritative visual warmup. Do not
  // resurrect legacy audio fetch/decode or compete with the first avatar render.
  const mountedWarmupScope = Boolean(QA_PINNED_RELEASE_WARMUP && mountedControl && syncOptions && canonicalVerified && browserOnline
    && !leftRoom && !leaveIntentPending && !startIntentPending);
  const legacyAssetWarmup = useLobbyAssetWarmup(room, waitingWarmupEnabled && avatarStageReady, "legacy");
  const mountedPreloadClock = mountedWarmupScope && room.status === "preloading" && !!room.matchStart
    && room.participants.some(p => p.kind === "human" && p.loadState !== "loaded");
  const clockWarmupTrigger = mountedPreloadClock && room.matchStart
    ? JSON.stringify([room.matchStart.matchId, room.matchStart.roomRevision, room.matchStart.startRevision])
    : null;
  const preparationEvidence = mountedWarmupScope ? mountedControl?.scoringEvidence() : null;
  const preparationFence = preparationEvidence && preparationEvidence.snapshot===roomRef.current
    && preparationEvidence.actorId===syncOptions?.participantId && preparationEvidence.proof.role===syncOptions?.role
    && preparationEvidence.proof.phase===room.status
    ? JSON.stringify([preparationEvidence.proof.roomId,preparationEvidence.proof.incarnation,
        preparationEvidence.proof.entryOperationId,preparationEvidence.actorId,preparationEvidence.proof.role,
        preparationEvidence.proof.version])
    : null;
  const mountedVisualPreparation = useMountedWaitingPreparation({
    room, fence: preparationFence, generation: preparationEvidence?.proof.generation??null, enabled: mountedWarmupScope,
    presentation: qaPreparationStage?.rosterKey===currentQaRosterKey ? qaPreparationStage : null,
  });
  const assetWarmup = mountedControl ? mountedVisualPreparation : legacyAssetWarmup;
  // One provisional clock flight, independent of optional visual/cache work.
  // The original mandatory fresh clock and safe epoch guards remain unchanged.
  const mountedClockEnabled = Boolean(preparationFence && (mountedPreloadClock ||
    (mountedWarmupScope && room.status==="waiting" && qaPreparationStage?.rosterKey===currentQaRosterKey)));
  const warmClock = useLobbyClockWarmup(syncKey, waitingWarmupEnabled || mountedClockEnabled,
    sampleLobbyServerClock, mountedControl ? "once" : "periodic", clockWarmupTrigger,
    mountedControl ? preparationFence : undefined);
  const readReviewedAudioProof = (waiting:boolean):WaitingAudioProof|null => {
    if(!WAITING_REVIEWED_AUDIO_CLIENT_ENABLED||!mountedControl||!syncOptions)return null;
    const actual=roomRef.current,evidence=mountedControl.scoringEvidence(),p=evidence?.proof;
    if(!evidence||!p||evidence.snapshot!==actual||evidence.actorId!==syncOptions.participantId
      ||p.role!==syncOptions.role||p.phase!==actual.status||p.roomId!==actual.roomId||!actual.selectedSongId)return null;
    if(waiting){
      if(actual.status!=="waiting"||actual.matchStart!=null||p.match!==null)return null;
    }else{
      const m=actual.matchStart;
      if((actual.status!=="preloading"&&actual.status!=="countdown")||!m||!p.match
        ||p.match.matchId!==m.matchId||p.match.roomRevision!==m.roomRevision||p.match.startRevision!==m.startRevision
        ||p.generation!==m.startRevision||m.manifest.roomId!==actual.roomId
        ||m.manifest.content.songId!==actual.selectedSongId)return null;
    }
    return {actorId:evidence.actorId,songId:actual.selectedSongId,
      match:!waiting&&p.match?{matchId:p.match.matchId,roomRevision:p.match.roomRevision,startRevision:p.match.startRevision}:undefined,
      wire:{action:"waiting-reviewed-audio",
      roomId:p.roomId,incarnation:p.incarnation,entryOperationId:p.entryOperationId,sessionScope:p.sessionScope,
      role:p.role,revision:p.revision,generation:p.generation,version:p.version}};
  };
  const reviewedWaitingProof = readReviewedAudioProof(room.status==="waiting");
  const reviewedWaitingAudio = useWaitingReviewedAudio({room,proof:reviewedWaitingProof,
    enabled:WAITING_REVIEWED_AUDIO_CLIENT_ENABLED&&mountedWarmupScope&&room.status==="waiting"
      &&qaPreparationStage?.rosterKey===currentQaRosterKey
      &&Boolean(qaPreparationStage?.allActorsReady||qaPreparationStage?.mode==="fallback"),
    allowRetain:Boolean(mountedControl&&browserOnline&&!leftRoom&&!leaveIntentPending
      &&(room.status==="waiting"||room.status==="preloading"||room.status==="countdown")),
    readWaiting:()=>readReviewedAudioProof(true),readFrozen:()=>readReviewedAudioProof(false)});
  const audioWarmup = useLobbyAudioWarmup(leftRoom ? null : syncKey, room.selectedSongId,
    gameplayAudioContextRef.current, waitingWarmupEnabled && !suppressLegacyAudioWarmup, audioActivationNonce);
  const roomSyncVisual = waitingRoomSyncIndicatorState(
    canonicalSync?.key === syncKey ? canonicalSync.state : null,
    syncStatus === "connected", browserOnline,
  );
  const roomSyncVisualText = {
    synced: mountedControl?"✓ XÁC MINH":"✓ SYNC",
    syncing: mountedControl&&canonicalVerified?"✓ XÁC MINH":"↻ SYNC",
    reconnecting: mountedControl&&canonicalVerified?"✓ XÁC MINH":"↻ RETRY",
    offline: "○ OFFLINE",
  }[roomSyncVisual];

  // QA control: retain the Entry snapshot for roster/backdrop presentation,
  // but defer expensive WebGL stage creation until canonical sync completes.
  // After the first verified sync, retain the existing stage/recovery behavior.
  const [hasVerifiedRoomOnce, setHasVerifiedRoomOnce] = useState(() => !initialSync?.entryFlow);
  useEffect(() => {
    if (canonicalVerified) setHasVerifiedRoomOnce(true);
  }, [canonicalVerified]);

  useEffect(() => {
    roomRef.current = room;
  }, [room]);

  // The user gesture creates the AudioContext. Observe Safari's native
  // suspension state; never infer audio progress from RoomState PLAYING.
  useEffect(() => {
    const context = gameplayAudioContextRef.current;
    if (!context) return;
    const reflect = () => setGameplayAudioContextState(context.state);
    reflect();
    context.addEventListener("statechange", reflect);
    return () => context.removeEventListener("statechange", reflect);
  }, [audioActivationNonce]);

  useEffect(() => {
    audioScheduleMountedRef.current = true;
    return () => {
      audioScheduleMountedRef.current = false;
      if (activeAudioScheduleAttemptRef.current) {
        activeAudioScheduleAttemptRef.current.cancelled = true;
      }
      gameplayRuntimeRef.current?.stop();
    gameplayRuntimeRef.current = null;
    const prepared = gameplayAudioRef.current;
    gameplayAudioRef.current = null;
    if (prepared) void prepared.transport.destroy();
    reviewedPrimeRef.current?.stop();
    reviewedPrimeRef.current = null;
    reviewedClockFailureRef.current = null;
    reviewedReadyProbeRef.current = null;
    const context = gameplayAudioContextRef.current;
    gameplayAudioContextRef.current = null;
    if (context && context.state !== "closed") void context.close().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (room.matchStart?.manifest) {
      if (frozenMatchManifest?.matchId !== room.matchStart.matchId) {
        setFrozenMatchManifest(room.matchStart.manifest);
      }
      return;
    }
    if (!frozenMatchManifest) return;
    if (matchManifestMatchesRoom(frozenMatchManifest, room)) return;
    setFrozenMatchManifest(null);
    setSyncDetail("Room changed after Start freeze. Start again with the new room revision.");
  }, [frozenMatchManifest, room]);

  useEffect(() => {
    if (initialSync) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("sync") !== "1") return;

    const role: SyncClientRole = params.get("client") === "guest" ? "guest" : "host";
    const participantId = role === "guest" ? "p51-guest" : "p51-host";
    const requestedRoomId = params.get("room")?.trim() || "p53-room";
    const syncedRoom = createP53SyncedWaitingRoomBase(requestedRoomId);

    setRoom(syncedRoom);
    roomRef.current = syncedRoom;
    setViewParticipantId(participantId);
    setSelectedParticipantId(participantId);
    setPresentParticipantIds([participantId]);
    setLeftRoom(false);
    setSyncOptions({ enabled: true, roomId: requestedRoomId, participantId, role });
  }, [initialSync]);

  useEffect(() => {
    if (!syncOptions||(mountedControl&&!mountedControl.persistentRequested())) return;

    let disposed = false;
    let transport: SupabaseRealtimeRoomTransport | null = null;
    let mountedStage: ReturnType<NonNullable<typeof mountedControl>["registerStage"]>=null;
    let resumePromise: Promise<void> | null = null;
    let canonicalRefreshPromise: Promise<RoomState> | null = null;
    let retryTimer: number | null = null;
    let retryAttempt = 0;
    let preparationRetryKey: string | null = null;
    let preparationRetryCount = 0;
    let recoveryTerminal = false;
    let waitingRecoveryUnverified = false;
    let waitingRecoveryGeneration = 0;
    const inPlayingOrResults = () => roomRef.current.status === "playing" || roomRef.current.status === "results";
    // DORMANT: the actual sole DM43 mounted role/episode authority adapter is
    // absent. The placeholder always returns null; never infer it from public
    // RoomState, auth id alone, Presence, or Results POST.
    const playingLifecycle = activeBindingDraftEnabled() && initialSync?.entryFlow
      ? new PlayingLifecycleDraft({
        current: () => {
          const current=roomRef.current,binding=current.matchStart,authority=readPlayingEpisodeAuthorityDraft();
          if (!authority||!transport||disposed||entryRemovedRef.current||!allowRoomRecoveryRef.current
            ||current.status!=="playing"||!binding||!isCanonicalRoomSnapshot(current)
            ||current.roomId!==syncOptions.roomId||typeof binding.startAtServerMs!=="number"
            ||!Number.isSafeInteger(binding.startAtServerMs)||binding.startAtServerMs<=0
            ||!current.participants.some(p=>p.participantId===syncOptions.participantId&&p.kind==="human"&&p.role===syncOptions.role)
            ||!binding.manifest.participants.some(p=>p.participantId===syncOptions.participantId&&p.kind==="human"))return null;
          return {scope:{roomId:current.roomId,actorParticipantId:syncOptions.participantId,matchId:binding.matchId,
            startRevision:binding.startRevision,epochMs:binding.startAtServerMs,sessionScope:authority.sessionScope,
            entryOperationId:authority.entryOperationId,role:authority.role,episode:authority.episode},roomRevision:current.revision,role:syncOptions.role,
            authority,verifiedSocket:transport.status==="connected",visibleOnline:navigator.onLine!==false&&document.visibilityState==="visible",active:true};
        },
        read:readOwnActiveBinding,
        connect:owner=>transport?transport.connectPlayingReplacementDraft(owner):Promise.reject(new Error("Transport unavailable.")),
        admit:owner=>transport?.admitPlayingReplacementDraft(owner)??false,
        commit:(owner,eligible)=>transport?.commitPlayingReplacementDraft(owner,eligible)??false,
        cancel:owner=>transport?.cancelPlayingReplacementDraft(owner),
      }):null;
    const observePlayingTransition = (before: RoomState, after: RoomState) => {
      if (!playingLifecycle||mountedControl) return; // mounted observer supplies signed preloss authority first
      if (after.status!=="playing") {if(before.status==="playing")playingLifecycle.observeInvalidation();return;}
      if (before.status==="playing" && (!before.matchStart||!after.matchStart
        || before.matchStart.matchId!==after.matchStart.matchId||before.matchStart.startRevision!==after.matchStart.startRevision
        ||before.matchStart.startAtServerMs!==after.matchStart.startAtServerMs
        ||!after.participants.some(p=>p.kind==="human"&&p.participantId===syncOptions.participantId&&p.role===syncOptions.role))) {
        playingLifecycle.observeInvalidation();return;
      }
      if (before.status!=="countdown"||!before.matchStart||!after.matchStart
        ||before.roomId!==after.roomId||before.matchStart.matchId!==after.matchStart.matchId
        ||before.matchStart.startRevision!==after.matchStart.startRevision
        ||before.matchStart.startAtServerMs!==after.matchStart.startAtServerMs)return;
      playingLifecycle.observeNormalPlayingEntry();
    };
    const key = `${syncOptions.roomId}:${syncOptions.participantId}:${syncOptions.role}`;
    const health = (state: "checking" | "verified" | "error", message?: string) => {
      if (!disposed) setCanonicalHealth({ key, state, message });
    };
    // Only canonical GET + Realtime reconnect may run automatically; no
    // mutation retry, START replay, actor replacement or gameplay clock change.
    const scheduleWaitingRecovery = (error: unknown) => {
      if (disposed || recoveryTerminal || !allowRoomRecoveryRef.current || retryTimer || !shouldAutoRecoverWaitingRoom(
        roomRef.current.status, navigator.onLine !== false,
        document.visibilityState === "visible", error,
      )) return;
      const delay = waitingRoomSyncRetryDelay(retryAttempt++);
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (!disposed && !recoveryTerminal && allowRoomRecoveryRef.current && shouldAutoRecoverWaitingRoom(
          roomRef.current.status, navigator.onLine !== false,
          document.visibilityState === "visible",
        )) void recoverRoomSyncRef.current?.();
      }, delay);
    };
    // Automatic PREPARING recovery is scoped to one frozen attempt. It may
    // only run the existing authenticated read/ACK reconnect flow, twice.
    const preparationRecoveryScope = () => {
      const room = roomRef.current, match = room.matchStart;
      if (!mountedStage?.current() || !match || (room.status !== "preloading" && room.status !== "countdown")
        || !room.participants.some(p=>p.participantId===syncOptions.participantId&&p.kind==="human"&&p.role===syncOptions.role)) return null;
      return JSON.stringify([room.roomId,match.matchId,match.roomRevision,match.startRevision,syncOptions.participantId,syncOptions.role]);
    };
    const preparationRecoveryEligible = () => !disposed && !entryRemovedRef.current && !recoveryTerminal
      && allowRoomRecoveryRef.current && navigator.onLine !== false && document.visibilityState === "visible";
    const schedulePreparationRecovery = (error: unknown) => {
      const scope = preparationRecoveryScope(), failedSnapshot=roomRef.current;
      if (!scope || retryTimer || !preparationRecoveryEligible() || isWaitingRoomSyncTerminalError(error)) return;
      if (preparationRetryKey !== scope) { preparationRetryKey = scope; preparationRetryCount = 0; }
      if (preparationRetryCount >= 2) return;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (!preparationRecoveryEligible() || preparationRecoveryScope() !== scope || (roomRef.current!==failedSnapshot&&mountedStage?.verifiedSocket())
          || resumePromise || preparationRetryCount >= 2) return;
        preparationRetryCount++;
        void resumeFromServer(scope);
      }, preparationRetryCount === 0 ? 500 : 1500);
    };
    const syncError = (error: unknown) => {
      if (disposed || entryRemovedRef.current) return;
      if (isWaitingRoomSyncTerminalError(error)) {
        recoveryTerminal = true;
        if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      }
      const message = error instanceof Error ? error.message : "Room synchronization failed.";
      health("error", roomRef.current.status === "waiting"
        ? "Đang kết nối lại phòng…" : "Chưa đồng bộ được phòng. Hãy thử đồng bộ lại.");
      setSyncStatus(transport?.status === "connected" ? "connected" : "error");
      setSyncDetail(message);
      scheduleWaitingRecovery(error);
      schedulePreparationRecovery(error);
    };
    readyAttemptRef.current = null;
    setReadyIntentPending(false);
    setReadyFailure(null);
    let guestJoinedThisSession = false;
    const cleanups: Array<() => void> = [];
    if (playingLifecycle) {
      playingLifecycleRef.current=playingLifecycle;
      playingTransitionRef.current=observePlayingTransition;
      const onOffline=()=>{mountedStage?.observeLoss();playingLifecycle.observeLoss("environment");};
      window.addEventListener("offline",onOffline);
      cleanups.push(()=>window.removeEventListener("offline",onOffline));
    }
    let confirmedPresenceIds: readonly string[] = [syncOptions.participantId];

    const commitConfirmedPresence = () => {
      if (disposed) return;
      setPresentParticipantIds(confirmedPresenceIds);
    };

    const applyCanonicalSnapshot = (snapshot: RoomState) => {
      if (disposed || entryRemovedRef.current||(mountedStage&&!mountedStage.current())) return;
      if(mountedStage&&mountedControl?.renderCurrent()?.snapshot!==snapshot)return;
      if (snapshot.roomId !== syncOptions.roomId || !isCanonicalRoomSnapshot(snapshot)) {
        setSyncDetail("Rejected invalid server room snapshot.");
        return;
      }
      if (snapshot.revision < roomRef.current.revision) return;

      const priorRoom=roomRef.current;
      invalidateEntryGuestRead(snapshot);
      roomRef.current = snapshot;
      if(mountedStage&&priorRoom.status==="preloading"&&priorRoom.matchStart&&snapshot.status==="waiting"&&snapshot.matchStart===null){
        // Verified same-owner cancellation; release only retired preload
        // resources by exact old immutable session key. Keep existing
        // context and connected room socket for this waiting owner.
        const old=priorRoom.matchStart;
        const oldKey=`${old.matchId}:${old.roomRevision}:${old.startRevision}:${syncOptions.participantId}`;
        const attempt=activeAudioScheduleAttemptRef.current;
        if(attempt?.key.startsWith(oldKey+":"))attempt.cancelled=true;
        if(gameplayRuntimeRef.current?.snapshot().matchId===old.matchId){gameplayRuntimeRef.current.stop();gameplayRuntimeRef.current=null;}
        const prepared=gameplayAudioRef.current;
        if(prepared?.sessionKey===oldKey){gameplayAudioRef.current=null;void prepared.transport.destroy();}
        setGameplaySchedule(value=>value?.sessionKey===oldKey?null:value);
        setGameplayAudioReadyKey(value=>value===oldKey?null:value);
        setClockSyncState(value=>value?.sessionKey===oldKey?null:value);
        if(preloadReadinessRef.current?.sessionKey===oldKey)preloadReadinessRef.current=null;
        if(preloadAttemptRef.current===oldKey)preloadAttemptRef.current=null;
        if(countdownAttemptRef.current===oldKey)countdownAttemptRef.current=null;
        setFrozenMatchManifest(null);
      }
      setRoom(snapshot);
      playingTransitionRef.current?.(priorRoom,snapshot);
      if (initialSync?.entryFlow) {
        const local = snapshot.participants.find(item =>
          item.participantId === syncOptions.participantId
        );
        if (local?.kind === "human" && local.role !== syncOptions.role) {
          // Rebind presence and host actions to canonical authority. A
          // promoted Guest must become the real Host without page reload.
          setSyncOptions(current => current?.participantId === local.participantId
            ? { ...current, role: local.role } : current);
          setSyncDetail(local.role === "host"
            ? "Bạn đã được chuyển quyền Host."
            : "Quyền Host đã chuyển; bạn hiện là Guest.");
          setViewMode("center");
          setStagePage(0);
          setSelectedParticipantId(local.role === "host"
            ? local.participantId : snapshot.hostParticipantId);
        }
      }

      const memberIds = new Set(snapshot.participants.map(item => item.participantId));
      confirmedPresenceIds = confirmedPresenceIds.filter(
        participantId => participantId === syncOptions.participantId || memberIds.has(participantId),
      );
      commitConfirmedPresence();

      if (syncOptions.role === "guest") {
        const localStillPresent = snapshot.participants.some(
          item => item.participantId === syncOptions.participantId,
        );
        if (localStillPresent) {
          guestJoinedThisSession = true;
        } else if (guestJoinedThisSession) {
          setSyncDetail("This participant was removed from the room.");
        }
      }
    };

    if(mountedControl){
      mountedStage=mountedControl.registerStage({
        current:()=>roomRef.current,
        adopt:snapshot=>applyCanonicalSnapshot(snapshot),
        // Exact opaque underlying ACK-proven identity from the coordinated
        // transport getter. The transport instance is NOT the socket owner.
        socket:()=>{const token=transport?.getAckProvenSocketOwner();return token?{owner:token,connected:true}:null;},
        onPlayingVerified:()=>playingLifecycle?.observeNormalPlayingEntry(),
        cancelRecovery:()=>playingLifecycle?.observeInvalidation(),
        detach:()=>{disposed=true;playingLifecycle?.observeInvalidation();const old=transport;transport=null;if(transportRef.current===old)transportRef.current=null;old?.disconnect();},
      });
      if(!mountedStage)return;
    }
    const ensureGuestJoined = async (initialSnapshot: RoomState) => {
      if (syncOptions.role !== "guest") return initialSnapshot;
      if (initialSnapshot.participants.some(item => item.participantId === syncOptions.participantId)) {
        guestJoinedThisSession = true;
        return initialSnapshot;
      }
      if (guestJoinedThisSession) return initialSnapshot;
      // Entry joins happen on the browser through CAS before mounting.
      // Do not silently resurrect a removed/kicked participant.
      if (initialSync?.entryFlow) {
        throw new Error("Bạn không còn trong phòng. Hãy trở lại sảnh.");
      }

      const guest = createP53QaGuestParticipant();
      let current = initialSnapshot;

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const result = await postRoomMutation({
          action: "join",
          roomId: syncOptions.roomId,
          expectedRevision: current.revision,
          participantId: guest.participantId,
          displayName: guest.displayName,
          slotIndex: guest.slotIndex,
          characterId: guest.avatar.characterId,
          characterAssetId: guest.avatar.characterAssetId,
        });
        current = result.snapshot;
        applyCanonicalSnapshot(current);

        if (current.participants.some(item => item.participantId === syncOptions.participantId)) {
          guestJoinedThisSession = true;
          return current;
        }
        if (!result.conflict) break;
      }

      throw new Error("Guest could not join the current room state.");
    };

    const ensureTransportConnected = async () => {
      if (!transport || disposed) return;
      // Preserve established non-Waiting preparation behavior. Waiting resume
      // uses the transport's coalesced ACK probe, not its optimistic status.
      if (mountedStage ? transport.getAckProvenSocketOwner() !== null && roomRef.current.status !== "waiting" : transport.status === "connected" && roomRef.current.status !== "waiting") return;
      await transport.connect();
    };

    const recoverEstablishedWaitingRoom = async () => {
      const activeTransport = transport;
      if (!activeTransport) throw new Error("Waiting recovery scope changed.");
      const wasConnected = String(activeTransport.status) === "connected";
      let existingSocketProbed = false;
      let replacementOpened = false;
      const scope = captureWaitingRecoveryScope(roomRef.current, syncOptions);
      const eligible = () => navigator.onLine !== false && document.visibilityState === "visible";
      const current = () => Boolean(scope && !disposed && !recoveryTerminal && allowRoomRecoveryRef.current
        && !entryRemovedRef.current && waitingRecoverySnapshotMatches(roomRef.current, scope));
      const guard = () => {
        if (scope && roomRef.current.roomId === scope.roomId && roomRef.current.status !== "waiting") {
          // A normal realtime phase transition supersedes this Waiting-only
          // attempt. Do not tear down an already healthy match socket.
          throw new Error("Waiting recovery superseded by room phase.");
        }
        if (!current()) throw new Error("Waiting recovery scope changed.");
        if (!eligible()) throw new Error("Waiting recovery paused offline or hidden.");
      };
      waitingRecoveryUnverified = true;
      waitingRecoveryGeneration += 1;
      try {
        guard();
        if (!scope) throw new Error("Waiting recovery scope changed.");
        if (initialSync?.entryFlow) {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 8000);
          try {
            const response = await fetch("/api/auth", {
              credentials: "same-origin", cache: "no-store", signal: controller.signal,
            });
            if (!response.ok) {
              if (response.status === 401 || response.status === 403) throw new Error("Waiting recovery scope changed.");
              throw new Error("Waiting recovery identity unavailable.");
            }
            const identity = await response.json() as { authenticated?: unknown; user?: { id?: unknown } | null };
            guard();
            if (identity?.authenticated !== true || typeof identity.user?.id !== "string"
              || scope.participantId !== "player-" + identity.user.id) throw new Error("Waiting recovery scope changed.");
          } finally { window.clearTimeout(timer); }
        }
        const readWaiting = async (minimumRevision = scope.revision) => {
          guard();
          const latest = await fetchRoomSnapshot(scope.roomId);
          guard();
          if (latest.roomId === scope.roomId
            && latest.revision < Math.max(minimumRevision, roomRef.current.revision)) {
            throw new Error("Waiting recovery snapshot is stale.");
          }
          if (latest.roomId === scope.roomId && latest.revision > roomRef.current.revision && latest.revision >= minimumRevision
            && (latest.status === "preloading" || latest.status === "countdown" || latest.status === "playing")
            && latest.participants.some(item => item.participantId === scope.participantId && item.kind === "human" && item.role === scope.role)) {
            // A normal START may have happened during the callback fence. Only
            // an authenticated existing connection may converge through this
            // normal canonical apply; never create a Playing subscription.
            if (!initialSync?.entryFlow || !wasConnected || replacementOpened || activeTransport.status !== "connected") {
              throw new Error("Waiting recovery superseded by room phase.");
            }
            if (!existingSocketProbed) {
              // connect() on the existing connected owner only probes its ACK.
              await activeTransport.connect();
              existingSocketProbed = true;
              guard();
            }
            if (activeTransport.status !== "connected" || latest.revision <= roomRef.current.revision) {
              throw new Error("Waiting recovery superseded by room phase.");
            }
            applyCanonicalSnapshot(latest);
            return null;
          }
          if (!waitingRecoverySnapshotMatches(latest, scope)) {
            // Preserve the existing independently authenticated Guest removal
            // path, but never attempt a join from a recovery read.
            if (latest.status === "waiting" && !latest.matchStart) {
              await observeEntryGuestRead(syncOptions, latest, () => current() && eligible());
            }
            throw new Error("Waiting recovery scope changed.");
          }
          return latest;
        };
        const before = await readWaiting();
        if (!before) return;
        guard();
        // A connection originally marked connected that lost ownership before
        // this call is a replacement, not an existing verified socket.
        const probingExistingSocket = wasConnected && activeTransport.status === "connected";
        replacementOpened = !probingExistingSocket;
        await activeTransport.connect();
        existingSocketProbed = probingExistingSocket;
        guard();
        const latest = await readWaiting(before.revision);
        if (!latest) return;
        guard();
        applyCanonicalSnapshot(latest);
      } catch (error) {
        // A fresh subscription without a verified post-subscribe read must
        // not survive. A terminal mismatch also closes an existing socket.
        const terminal = isWaitingRoomSyncTerminalError(error);
        if (terminal) {
          recoveryTerminal = true;
          if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
        }
        if ((!wasConnected || replacementOpened || terminal)
          && (activeTransport.status === "connected" || activeTransport.status === "connecting")) activeTransport.disconnect();
        throw error;
      } finally {
        waitingRecoveryUnverified = false;
      }
    };

    const refreshCanonicalRoom = (hint=false) => {
      if (canonicalRefreshPromise) return canonicalRefreshPromise;
      if(mountedStage)return (hint?mountedStage.refreshHint():mountedStage.refresh()).then(result=>{
        // The dispatcher explicitly distinguishes a busy, deferred advisory
        // hint from a genuine unavailable/failed signed phase read.
        if(!result||disposed)throw Error("Mounted phase not verified.");
        if(result==="deferred")return roomRef.current;
        return result.snapshot;
      });
      if (waitingRecoveryUnverified || recoveryTerminal) return Promise.resolve(roomRef.current);
      const generation = waitingRecoveryGeneration;
      const current = () => !disposed && !entryRemovedRef.current && !recoveryTerminal
        && !waitingRecoveryUnverified && generation === waitingRecoveryGeneration;

      canonicalRefreshPromise = (async () => {
        const latest = await fetchRoomSnapshot(syncOptions.roomId);
        if (!current()) return latest;
        if (await observeEntryGuestRead(syncOptions, latest, current) || !current()) return latest;
        applyCanonicalSnapshot(latest);
        return latest;
      })().catch(error => {
        if (current()) syncError(error);
        else return roomRef.current;
        throw error;
      }).finally(() => {
        canonicalRefreshPromise = null;
      });

      return canonicalRefreshPromise;
    };

    const connect = async (preparationScope?:string) => {
        if (transport) {
          if(mountedStage){
            // Never enter legacy waiting recovery/guest bootstrap for this owner.
            if(inPlayingOrResults())throw Error("Playing replacement requires verified I29 owner.");
            const pre=await mountedStage.refresh();if(!pre||disposed)throw Error("Mounted phase not verified.");
            // A signed late observation must never authorize a replacement
            // socket or a new audio onset in the already-playing phase.
            if(inPlayingOrResults()||(preparationScope&&preparationRecoveryScope()!==preparationScope))return;
            if(navigator.onLine===false||document.visibilityState!=="visible"||!mountedStage.current()||(preparationScope&&!preparationRecoveryEligible()))throw Error("Mounted preparation paused.");
            await ensureTransportConnected();if(disposed||inPlayingOrResults()||(preparationScope&&preparationRecoveryScope()!==preparationScope))return;
            const post=await mountedStage.refresh();if(!post||disposed)throw Error("Mounted phase not verified.");
            return;
          }
          if (roomRef.current.status === "waiting") {
            await recoverEstablishedWaitingRoom();
          } else {
            // Existing PRELOADING/COUNTDOWN resume only. Playing/Results
            // recovery lacks an authenticated read-only incarnation binding.
            if (inPlayingOrResults()) {
              throw new Error("Waiting recovery scope changed.");
            }
            await ensureTransportConnected();
            if (!disposed && !inPlayingOrResults()) {
              await refreshCanonicalRoom();
            }
          }
          return;
        }
        setSyncStatus("connecting");
        setSyncDetail("Connecting authoritative room…");

        const waitingRoomLoadTimeoutMs = 60_000;

        // Parallelize only independent reads; keep post-subscription
        // canonical refresh and the existing verified gate unchanged.
        const configTask = (async () => {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), waitingRoomLoadTimeoutMs);
          try {
            const configResponse = await fetch("/api/multiplayer/realtime-config", { cache: "no-store", signal: controller.signal });
            if (!configResponse.ok) throw new Error(`Realtime config failed (${configResponse.status}).`);
            return await configResponse.json() as RealtimeConfig;
          } finally { window.clearTimeout(timer); }
        })();
        const [config, entrySnapshot] = await Promise.all([
          configTask,
          mountedStage ? mountedStage.refresh().then(x=>{if(!x)throw Error("Mounted phase not verified.");return x.snapshot;}) : initialSync?.entryFlow ? fetchRoomSnapshot(syncOptions.roomId, waitingRoomLoadTimeoutMs) : Promise.resolve(null),
        ]);
        if (disposed) return;

        // QA keeps bootstrap; entry requires an existing canonical room.
        if(mountedStage&&!entrySnapshot)throw Error("Mounted phase not verified.");
        const initialSnapshot = entrySnapshot
          ?? (await postRoomMutation({
              action: "bootstrap",
              roomId: syncOptions.roomId,
            })).snapshot;
        if (disposed) return;

        if (!mountedStage && entrySnapshot && await observeEntryGuestRead(syncOptions, entrySnapshot, () => !disposed)) return;
        if (disposed || entryRemovedRef.current) return;
        applyCanonicalSnapshot(initialSnapshot);
        const joinedSnapshot = mountedStage?initialSnapshot:await ensureGuestJoined(initialSnapshot);
        if (disposed) return;

        const localParticipant = initialSync?.entryFlow
          ? joinedSnapshot.participants.find(item => item.participantId === syncOptions.participantId)
          : syncOptions.role === "guest"
            ? createP53QaGuestParticipant()
            : joinedSnapshot.participants.find(item => item.participantId === syncOptions.participantId);
        if (!localParticipant) throw new Error("Local sync participant is unavailable.");

        if(mountedStage&&!mountedStage.current())throw Error("Mounted stage revoked.");
        transport = new SupabaseRealtimeRoomTransport({
          supabaseUrl: config.supabaseUrl,
          publishableKey: config.publishableKey,
          roomId: syncOptions.roomId,
          presence: {
            participantId: localParticipant.participantId,
            displayName: localParticipant.displayName,
            kind: localParticipant.kind,
            role: localParticipant.role,
            roomRevision: joinedSnapshot.revision,
          },
        });
        transportRef.current = transport;

        cleanups.push(transport.onStatus((status, detail) => {
          if (disposed || entryRemovedRef.current || recoveryTerminal || waitingRecoveryUnverified) return;
          setSyncStatus(status);
          if (status === "error" || status === "disconnected") {
            mountedStage?.observeLoss();
            playingLifecycle?.observeLoss("transport");
            syncError(new Error(detail ?? "Realtime disconnected."));
          }
          if (detail) setSyncDetail(detail);
        }));

        cleanups.push(transport.onPresence(presence => {
          if (disposed || entryRemovedRef.current || recoveryTerminal || waitingRecoveryUnverified) return;

          // Presence is a discovery signal, not room membership authority.
          // Once a remote participant has been observed online in this page
          // session, keep it latched while the authoritative RoomState still
          // contains that participant. iOS may suspend Safari/Chrome for an
          // arbitrary duration and temporarily drop realtime presence.
          confirmedPresenceIds = latchLobbyPresence(
            confirmedPresenceIds,
            presence.map(item => item.participantId),
            syncOptions.participantId,
          );
          commitConfirmedPresence();

          const knownIds = new Set(roomRef.current.participants.map(item => item.participantId));
          const discoveredRemoteMember = presence.some(item => (
            item.participantId !== syncOptions.participantId
            && !knownIds.has(item.participantId)
          ));
          if (discoveredRemoteMember) void refreshCanonicalRoom().catch(syncError);
        }));

        cleanups.push(transport.onEvent(event => {
          if (disposed || entryRemovedRef.current || recoveryTerminal || waitingRecoveryUnverified) return;

          if (event.payload.kind === "room-revision") {
            if (event.payload.roomRevision > roomRef.current.revision) {
              void refreshCanonicalRoom(true).catch(syncError);
            }
            return;
          }

          if (event.payload.kind !== "server-room-snapshot") return;
          if(mountedStage){void refreshCanonicalRoom(true).catch(syncError);return;}
          const result = applyServerRoomSnapshot(roomRef.current, event.senderParticipantId, event.payload);
          if (!result.accepted) {
            if (result.reason !== "stale-revision") {
              setSyncDetail(`Server snapshot rejected: ${result.reason}.`);
            }
            return;
          }
          applyCanonicalSnapshot(result.room);
        }));

        await transport.connect();
        if (disposed) return;

        await refreshCanonicalRoom();
        if (disposed) return;

    };

    const resumeFromServer = (preparationScope?:string) => {
      if (disposed || recoveryTerminal || !allowRoomRecoveryRef.current || inPlayingOrResults()) return Promise.resolve();
      if (transport && roomRef.current.status === "waiting"
        && (navigator.onLine === false || document.visibilityState !== "visible")) return Promise.resolve();
      if (resumePromise) return resumePromise;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      health("checking", "Đang xác minh trạng thái phòng…");
      resumePromise = (async () => {
        try {
          await connect(preparationScope);
          if (disposed || entryRemovedRef.current || (preparationScope&&preparationRecoveryScope()!==preparationScope)) return;
          if (inPlayingOrResults()) return;
          if (transport?.status !== "connected" || (mountedStage&&!mountedStage.verifiedSocket())) throw new Error("Realtime is not connected.");
          health("verified");
          setSyncStatus("connected");
          setSyncDetail("Server-authoritative room synced.");
          retryAttempt = 0;
          if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
        } catch (error) { syncError(error); }
        finally {
          if (activeRoomRecoveryRef.current?.promise === resumePromise) activeRoomRecoveryRef.current = null;
          resumePromise = null;
        }
      })();
      activeRoomRecoveryRef.current = { key, promise: resumePromise };
      return resumePromise;
    };
    // Recovery exists before initialization; failures cannot strand the page.
    const handleForeground = () => {
      if (document.visibilityState === "visible") {
        if (roomRef.current.status==="playing") playingLifecycle?.resume();
        void resumeFromServer();
      } else {mountedStage?.observeLoss();playingLifecycle?.observeLoss("environment");}
    };
    document.addEventListener("visibilitychange", handleForeground);
    for (const event of ["pageshow", "focus", "online"]) {
      window.addEventListener(event, handleForeground);
      cleanups.push(() => window.removeEventListener(event, handleForeground));
    }
    cleanups.push(() => document.removeEventListener("visibilitychange", handleForeground));
    recoverRoomSyncRef.current = resumeFromServer;
    // Initial connection and every subsequent transient failure share one
    // backoff policy, including Safari background/foreground transitions.
    void resumeFromServer();

    return () => {
      disposed = true;
      playingLifecycle?.observeInvalidation();
      mountedStage?.release();
      if (playingLifecycleRef.current===playingLifecycle) playingLifecycleRef.current=null;
      if (playingTransitionRef.current===observePlayingTransition) playingTransitionRef.current=null;
      if (retryTimer) clearTimeout(retryTimer);
      if (recoverRoomSyncRef.current === resumeFromServer) recoverRoomSyncRef.current = null;
      if (activeRoomRecoveryRef.current?.promise === resumePromise) activeRoomRecoveryRef.current = null;
      readyAttemptRef.current = null;
      for (const cleanup of cleanups) cleanup();
      if (transportRef.current === transport) transportRef.current = null;
      transport?.disconnect();
    };
  }, [syncOptions,mountedControl]);

  const resultsReturn = useResultsReturn(roomRef, room, syncOptions?.participantId, snapshot => {
    const previous = roomRef.current.revision;
    adoptServerSnapshot(snapshot);
    if (snapshot.revision > previous && transportRef.current?.status === "connected") {
      void transportRef.current.send({ kind: "room-revision", roomRevision: snapshot.revision, reason: "other" })
        .catch(() => undefined);
    }
  }, mountedControl);
  const ownReturned = resultsReturn.current?.state?.phase === "returned";
  const returnedWhilePeersResolve = Boolean(ownReturned && room.matchStart);
  const pendingHistoricalReadback = Boolean(resultsReturn.current && room.status === "waiting" && !ownReturned);
  const resultsReadOnly = returnedWhilePeersResolve || pendingHistoricalReadback;

  // A detached, authenticated RETURN deliberately installs WAITING without
  // minting a verified realtime socket. Transport loss during PLAYING did
  // not schedule Waiting recovery; explicitly wake that existing read/ACK
  // lane once after our own exact canonical returned snapshot is adopted.
  const returnedWitness = resultsReturn.current?.state;
  const postReturnReproofKey = mountedControl && syncOptions && returnedWitness?.phase === "returned"
    && returnedWitness.roomStatus === "waiting" && room.status === "waiting" && room.matchStart === null
    && returnedWitness.roomId === room.roomId && returnedWitness.actorParticipantId === syncOptions.participantId
    && returnedWitness.snapshotRevision === room.revision
    ? JSON.stringify([returnedWitness.roomId, returnedWitness.actorParticipantId, returnedWitness.incarnation,
      returnedWitness.matchId, returnedWitness.startRevision, returnedWitness.epochMs, returnedWitness.snapshotRevision])
    : null;
  const postReturnReproofAttemptRef = useRef<string | null>(null);
  const recoverPostReturn = useCallback((automatic: boolean) => {
    if (!postReturnReproofKey || !mountedControl || !syncOptions || canonicalVerified || !browserOnline
      || !allowRoomRecoveryRef.current || navigator.onLine === false || document.visibilityState !== "visible"
      || roomRef.current !== room || room.status !== "waiting" || room.matchStart !== null
      || mountedControl.verifiedForRender()?.snapshot === room) return;
    const observed = mountedControl.renderCurrent();
    const recover = recoverRoomSyncRef.current;
    if (!recover || observed?.snapshot !== room || observed.actorId !== syncOptions.participantId
      || observed.role !== syncOptions.role) return;
    if (automatic) {
      if (postReturnReproofAttemptRef.current === postReturnReproofKey) return;
      postReturnReproofAttemptRef.current = postReturnReproofKey;
    }
    // Existing coalesced recovery does signed pre/post reads and a real ACK
    // probe; it owns bounded retry/backoff. No START or room mutation here.
    void recover();
  }, [postReturnReproofKey, mountedControl, syncOptions, canonicalVerified, browserOnline, room]);
  useEffect(() => { recoverPostReturn(true); }, [recoverPostReturn]);

  // Room GET is public. Only a previously observed genuine Entry Guest and
  // a current authenticated identity can turn a later absence into local exit.
  entryRemovalContextRef.current = {
    scope: initialSync?.entryFlow ? syncOptions : null,
    blocked: leftRoom || leaveIntentPending || startIntentPending || preloadExitPending
      || Boolean(frozenMatchManifest) || resultsReadOnly,
  };
  const invalidateEntryGuestRead = (snapshot: RoomState) => {
    const proof = entryGuestReadRef.current;
    if (!proof || proof.roomId !== snapshot.roomId || snapshot.revision < proof.revision) return;
    const local = snapshot.participants.find(item => item.participantId === proof.participantId);
    if (snapshot.status !== "waiting" || snapshot.matchStart
      || (local && (local.kind !== "human" || local.role !== "guest"))) entryGuestReadRef.current = null;
  };
  const observeEntryGuestRead = async (scope: LobbySyncOptions, snapshot: RoomState, active: () => boolean): Promise<boolean> => {
    const current = () => {
      const context = entryRemovalContextRef.current;
      return active() && !entryRemovedRef.current && !entryManualLeaveRef.current && !context.blocked
        && context.scope?.role === "guest" && scope.role === "guest"
        && context.scope.roomId === scope.roomId && context.scope.participantId === scope.participantId
        && roomRef.current.roomId === scope.roomId && roomRef.current.status === "waiting"
        && !roomRef.current.matchStart
        && !roomRef.current.participants.some(item => item.participantId === scope.participantId
          && (item.kind !== "human" || item.role !== "guest"));
    };
    const validRead = (read: RoomState) => read.roomId === scope.roomId
      && Number.isSafeInteger(read.revision) && read.revision >= roomRef.current.revision
      && read.status === "waiting" && !read.matchStart && isCanonicalRoomSnapshot(read);
    if (!current() || !validRead(snapshot)) return false;
    const local = snapshot.participants.find(item => item.participantId === scope.participantId);
    if (local) {
      if (local.kind === "human" && local.role === "guest") {
        entryGuestReadRef.current = { roomId: scope.roomId, participantId: scope.participantId, revision: snapshot.revision };
      } else invalidateEntryGuestRead(snapshot);
      return false;
    }
    const proof = entryGuestReadRef.current;
    if (!proof || proof.roomId !== scope.roomId || proof.participantId !== scope.participantId
      || snapshot.revision <= proof.revision) return false;
    if (entryRemovalInFlightRef.current) return entryRemovalInFlightRef.current;

    const operation = (async () => {
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 8000);
        let identity: { authenticated?: unknown; user?: { id?: unknown } | null };
        try {
          const response = await fetch("/api/auth", {
            credentials: "same-origin", cache: "no-store", signal: controller.signal,
          });
          if (!response.ok) return false;
          identity = await response.json() as typeof identity;
        } finally { window.clearTimeout(timer); }
        if (identity?.authenticated !== true || typeof identity.user?.id !== "string"
          || scope.participantId !== "player-" + identity.user.id) return false;
        if (!current() || entryGuestReadRef.current !== proof) return false;

        // Re-read after auth so a concurrent rejoin or phase transition cannot
        // be mistaken for removal while the auth request was in flight.
        const latest = await fetchRoomSnapshot(scope.roomId);
        if (!current() || entryGuestReadRef.current !== proof || !validRead(latest)
          || latest.revision < snapshot.revision || latest.revision <= proof.revision
          || latest.participants.some(item => item.participantId === scope.participantId)) return false;

        entryRemovedRef.current = true;
        allowRoomRecoveryRef.current = false;
        readyAttemptRef.current = null;
        setReadyIntentPending(false);
        setLeftRoom(true);
        setPanel(null);
        setPresentParticipantIds([]);
        try { transportRef.current?.disconnect(); } catch { /* Navigation also closes the transport. */ }
        setSyncStatus("disconnected");
        setSyncDetail("Bạn không còn trong phòng đang chờ.");
        window.location.assign("/rooms");
        return true;
      } catch { return false; }
    })();
    entryRemovalInFlightRef.current = operation;
    try { return await operation; }
    finally {
      if (entryRemovalInFlightRef.current === operation) entryRemovalInFlightRef.current = null;
    }
  };
  // The frozen playing snapshot contains old READY/LOADED values. Do not
  // present them as current readiness while the canonical return journey owns the gate.
  const resultsReadOnlyControlLabel = "ĐANG ĐỒNG BỘ";
  const displayRoom = useMemo(
    () => resultsReadOnly ? room : syncOptions
      ? projectRoomForPresence(room, presentParticipantIds, syncOptions.participantId)
      : room,
    [presentParticipantIds, room, syncOptions, resultsReadOnly],
  );
  // Resolve the local viewer before all derived PRELOADING state. Accessing
  // viewer inside localPreloadLoaded before this declaration causes a TDZ
  // ReferenceError immediately after START CAS succeeds in Safari.
  const viewer = room.participants.find(item => item.participantId === viewParticipantId)
    ?? (initialSync?.entryFlow ? room.participants[0]
      : syncOptions?.role === "guest" ? createP53QaGuestParticipant() : room.participants[0]);
  const matchStartSession = useMemo(() => {
    if (!room.matchStart) return null;
    try {
      return restoreRoomMatchStartSession(room.matchStart, room.participants);
    } catch {
      return null;
    }
  }, [room.matchStart, room.participants]);
  const launchArtworkRef=useRef<LoadingArtworkVariant|null>(null);
  if((startIntentPending||matchStartSession)&&launchArtworkRef.current===null)launchArtworkRef.current=chooseLoadingArtwork();
  else if(!startIntentPending&&!matchStartSession&&room.status==="waiting"&&!room.matchStart)launchArtworkRef.current=null;
  const launchArtwork=launchArtworkRef.current??"yuna";
  const allParticipantsLoaded = matchStartSession ? allClientsLoaded(matchStartSession) : false;
  const localPreloadLoaded = matchStartSession?.participants.some(
    participant => participant.participantId === viewer.participantId && participant.state === "loaded",
  ) ?? false;
  // The fourth checkpoint (scene + AnimationMixer) is reached in the 3D
  // presentation; the Waiting Room must never claim stage-ready early.
  const launchProgressPercent = 25 * (
    Number(localPreloadLoaded)
    + Number(allParticipantsLoaded)
    + Number(matchStartSession?.startAtServerMs != null)
  );
  const matchStartSessionKey = matchStartSession && syncOptions
    ? `${matchStartSession.matchId}:${matchStartSession.roomRevision}:${matchStartSession.startRevision}:${syncOptions.participantId}`
    : null;
  useEffect(() => {
    return () => {loadedRecoveryRef.current?.abort();};
  },[matchStartSessionKey,mountedControl]);
  useEffect(() => {
    if (!matchStartSessionKey) return;
    const prior = launchObservationRef.current;
    if (prior?.sessionKey === matchStartSessionKey) return;
    launchObservationRef.current = prior?.sessionKey === null && prior.origin === "host-start"
      ? { ...prior, sessionKey: matchStartSessionKey }
      : { sessionKey: matchStartSessionKey, atMs: performance.now(), origin: "match-observed" };
    recordC3StartCheckpoint("frozen-match-observed");
  }, [matchStartSessionKey]);
  const clockSyncEstimate = matchStartSessionKey && clockSyncState?.sessionKey === matchStartSessionKey
    ? clockSyncState.estimate
    : null;
  const activeClockSyncFailure = matchStartSessionKey
    && clockSyncFailure?.sessionKey === matchStartSessionKey
    && !clockSyncEstimate
    ? clockSyncFailure
    : null;
  const activePreloadCasFailure = matchStartSessionKey
    && preloadCasFailure?.sessionKey === matchStartSessionKey
    && room.status === "preloading"
    && room.participants.some(item => item.participantId === syncOptions?.participantId && item.loadState !== "loaded")
    ? preloadCasFailure
    : null;
  const activePreloadContentFailure = matchStartSessionKey
    && preloadContentFailure?.sessionKey === matchStartSessionKey
    && room.status === "preloading"
    && room.participants.some(item => item.participantId === syncOptions?.participantId && item.loadState !== "loaded")
    ? preloadContentFailure
    : null;
  const currentReviewedIdentity = suppressLegacyAudioWarmup && matchStartSession
    ? currentReviewedTransportIdentity(room, matchStartSession) : null;
  const reviewedAudioReady = suppressLegacyAudioWarmup
    ? Boolean(currentReviewedIdentity && gameplayAudioReadyKey === matchStartSessionKey
      && gameplayAudioRef.current && gameplayAudioRef.current.sessionKey === matchStartSessionKey
      && gameplayAudioRef.current.transport.matchesReviewedTransportIdentity(currentReviewedIdentity))
    : !room.matchStart?.reviewedAudio || gameplayAudioReadyKey === matchStartSessionKey;
  audioScheduleIdentityRef.current = !returnedWhilePeersResolve && matchStartSessionKey
    && (!suppressLegacyAudioWarmup || reviewedAudioReady)
    && matchStartSession?.startAtServerMs != null
    ? `${matchStartSessionKey}:${matchStartSession.startAtServerMs}`
    : null;
  // Terminal only for this exact missed mounted V2 epoch, never a new match.
  const activeLateMountedAudio=matchStartSessionKey&&matchStartSession?.startAtServerMs!=null
    &&lateMountedAudio?.key===`${matchStartSessionKey}:${matchStartSession.startAtServerMs}`?lateMountedAudio:null;
  const activeMissedMountedStart=room.status==="playing"&&mountedControl?.observationOnlyPlaying?.()===true;
  // Own canonical return (including a historical readback after the last
  // actor resolves) releases only this exact old local runtime/transport.
  // Ordinary roster revisions or pending reports never stop audio.
  useEffect(() => {
    const witness = resultsReturn.current?.state;
    const old = gameplaySchedule;
    if (witness?.phase !== "returned" || !old || old.runtime.snapshot().matchId !== witness.matchId
      || old.startAtServerMs !== witness.epochMs) return;
    const oldKey = old.sessionKey;
    const attempt = activeAudioScheduleAttemptRef.current;
    if (attempt?.key === `${oldKey}:${old.startAtServerMs}`) attempt.cancelled = true;
    if (gameplayRuntimeRef.current === old.runtime) {
      old.runtime.stop();
      gameplayRuntimeRef.current = null;
    }
    if (gameplayAudioRef.current?.sessionKey === oldKey
      && gameplayAudioRef.current.transport === old.transport) {
      gameplayAudioRef.current = null;
      void old.transport.destroy();
    }
    setGameplaySchedule(value => value === old ? null : value);
    setGameplayAudioReadyKey(value => value === oldKey ? null : value);
    setClockSyncState(value => value?.sessionKey === oldKey ? null : value);
    if (preloadReadinessRef.current?.sessionKey === oldKey) preloadReadinessRef.current = null;
    if (preloadAttemptRef.current === oldKey) preloadAttemptRef.current = null;
    if (countdownAttemptRef.current === oldKey) countdownAttemptRef.current = null;
    setGameplayPresentationJudgement(null);
    setGameplayHandoffError(null);
    setPanel(null);
    setSettingsOpen(false);
  }, [resultsReturn.current?.state, gameplaySchedule]);

  const estimatedServerNowMs = clockSyncEstimate && countdownNowMonotonicMs !== null
    ? estimateServerNowMs(countdownNowMonotonicMs, clockSyncEstimate.offsetMs)
    : null;
  const countdownState = useMemo(() => {
    if ((room.status !== "countdown" && room.status !== "playing")
      || matchStartSession?.startAtServerMs === null
      || matchStartSession?.startAtServerMs === undefined
      || estimatedServerNowMs === null) {
      return null;
    }
    return deriveSharedCountdown(matchStartSession.startAtServerMs, estimatedServerNowMs);
  }, [
    estimatedServerNowMs,
    matchStartSession?.startAtServerMs,
    room.status,
  ]);
  const gameplayActive = Boolean(
    gameplaySchedule
    && gameplaySchedule.sessionKey === matchStartSessionKey
    && estimatedServerNowMs !== null
    && estimatedServerNowMs >= gameplaySchedule.startAtServerMs,
  );
  useEffect(() => {
    if (leftRoom || returnedWhilePeersResolve || room.status === "waiting" || activeLateMountedAudio) {
      reviewedPrimeRef.current?.stop();
      reviewedPrimeRef.current = null;
      return;
    }
    if (!gameplayActive || !gameplaySchedule) return;
    const prime = reviewedPrimeRef.current;
    if (!prime) return;
    let timer: number | undefined;
    const check = () => {
      if (reviewedPrimeRef.current !== prime || gameplaySchedule.transport.getCurrentTimeMs() <= 0) return;
      prime.stop();
      reviewedPrimeRef.current = null;
      if (timer !== undefined) window.clearInterval(timer);
    };
    check();
    if (reviewedPrimeRef.current === prime) timer = window.setInterval(check, 100);
    return () => { if (timer !== undefined) window.clearInterval(timer); };
  }, [leftRoom, returnedWhilePeersResolve, room.status, activeLateMountedAudio, gameplayActive, gameplaySchedule]);
  const hostView = syncOptions
    ? syncOptions.participantId === room.hostParticipantId
    : viewer.participantId === room.hostParticipantId;
  const startWaitAuthority = "Đang xác nhận trạng thái phòng…";
  const startWaitSong = "Đang xác nhận bài nhạc…";
  const startWaitStage = "Đang xác nhận sân khấu…";
  const assessStartGate = (snapshot: RoomState) => {
    if(mountedControl&&!mountedControl.persistentRequested())return {allowed:false,reason:"Chưa xác minh quyền bắt đầu trận."};
    if (resultsReadOnly) return { allowed: false, reason: "Đang đồng bộ phòng." };
    if (mountedControl && (songPending || songPendingRef.current)) return { allowed:false, reason:startWaitSong };
    if (mountedControl && (stagePending || stagePendingRef.current)) return { allowed:false, reason:startWaitStage };
    if (!canonicalVerified) return { allowed: false, reason: "Chưa xác minh trạng thái phòng. Hãy đồng bộ lại." };
    if (mountedControl && syncOptions) {
      const live=mountedControl.current();
      if (!live || live.snapshot!==snapshot || snapshot!==roomRef.current
        || live.actorId!==syncOptions.participantId || live.role!=="host")
        return {allowed:false,reason:startWaitAuthority};
    }
    if (roomContainsNonPlayableCharacter(snapshot.participants.map(item => item.avatar))) {
      return { allowed: false, reason: "Nhân vật hoặc trang phục chưa hợp lệ để bắt đầu." };
    }
    return canStartRoom(snapshot);
  };
  const startGate = assessStartGate(room);
  const [, updateStartAvailability] = useState(0);
  // current() is a synchronous view of the already-mounted owner. Background
  // read occupancy can clear without a React render; only recheck this local
  // flag while the START button is visibly waiting (no network or warmup).
  useEffect(() => {
    if (!mountedControl || !syncOptions || !hostView || room.status!=="waiting"
      || !canonicalVerified || resultsReadOnly || startGate.reason!==startWaitAuthority) return;
    const tick = () => {
      if (document.visibilityState!=="visible") return;
      const live=mountedControl.current();
      if(live?.snapshot===roomRef.current && live.actorId===syncOptions.participantId && live.role==="host")
        updateStartAvailability(value=>value+1);
    };
    const timer=window.setInterval(tick,500);
    return()=>window.clearInterval(timer);
  },[mountedControl,syncOptions,hostView,room.status,canonicalVerified,resultsReadOnly,startGate.reason]);
  const participantById = useMemo(
    () => new Map(displayRoom.participants.map(item => [item.participantId, item])),
    [displayRoom.participants],
  );
  const visibleSlots = useMemo(
    () => displayRoom.slots.filter(slot => slot.slotIndex < WAITING_ROOM_MAX_PLAYERS),
    [displayRoom.slots],
  );
  const orderedParticipants = useMemo(
    () => [...displayRoom.participants]
      .filter(item => item.slotIndex < WAITING_ROOM_MAX_PLAYERS)
      .sort((a, b) => a.slotIndex - b.slotIndex),
    [displayRoom.participants],
  );
  const sketchVisualSlots = useMemo(() => {
    if (visualPreset !== "sketch") return visibleSlots;
    const leftToRightSlotOrder = [2, 1, 0, 4, 3];
    return leftToRightSlotOrder
      .map(slotIndex => visibleSlots.find(slot => slot.slotIndex === slotIndex))
      .filter((slot): slot is (typeof visibleSlots)[number] => Boolean(slot));
  }, [visibleSlots, visualPreset]);
  const goldenSlots = useMemo(() => {
    const ordered = [2, 1, 0, 4, 3].map(slotIndex => visibleSlots.find(slot => slot.slotIndex === slotIndex));
    // Dock order is presentation-only; stage positions and slot actions keep the canonical slot IDs.
    const host = ordered.findIndex(slot => slot?.state === "occupied" &&
      slot.participantId === displayRoom.hostParticipantId);
    if (host >= 0 && host !== 2) [ordered[host], ordered[2]] = [ordered[2], ordered[host]];
    return ordered.filter((slot): slot is (typeof visibleSlots)[number] => Boolean(slot));
  }, [visibleSlots, displayRoom.hostParticipantId]);
  const selectedParticipant = selectedParticipantId
    ? displayRoom.participants.find(item => item.participantId === selectedParticipantId) ?? null
    : null;

  const kickActorId = syncOptions?.participantId ?? viewParticipantId;
  const kickHardLocked = Boolean(frozenMatchManifest || startIntentPending || leaveIntentPending
    || manualHostTransferPending || readyIntentPending || songPending || stagePending
    || preloadExitPending || leftRoom || (syncOptions && (!browserOnline
      || syncOptions.role !== "host" || syncOptions.roomId !== room.roomId)));
  const kickLocked = kickHardLocked || Boolean(syncOptions && !canonicalVerified);
  const kickContextRef = useRef({ syncKey, actorId: kickActorId, targetId: selectedParticipantId, panel, hardLocked: kickHardLocked });
  kickContextRef.current = { syncKey, actorId: kickActorId, targetId: selectedParticipantId, panel, hardLocked: kickHardLocked };
  const kickAvailable = Boolean(hostView && selectedParticipant && room.status === "waiting"
    && !room.matchStart && !frozenMatchManifest
    && kickIntentKey(room, kickActorId, selectedParticipant.participantId));

  const exportCalibrationLayout = () => {
    const payload = {
      version: 1,
      mode: "waiting-room-wide-calibration",
      focusParticipantId: selectedParticipantId,
      placements: orderedParticipants.map(participant => ({
        participantId: participant.participantId,
        displayName: participant.displayName,
        slotIndex: participant.slotIndex,
        ...(calibrationLayout[participant.participantId] ?? {}),
      })),
    };
    const text = JSON.stringify(payload, null, 2);
    setCalibrationExport(text);
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
  };

  const resetCalibrationLayout = () => {
    setCalibrationExport("");
    setCalibrationLayout({});
    setCalibrationResetToken(token => token + 1);
  };

  const stagePageCount = Math.max(1, Math.ceil(orderedParticipants.length / 2));
  const safeStagePage = Math.min(stagePage, stagePageCount - 1);
  const currentSong = SONGS.find(song => song.id === room.selectedSongId) ?? SONGS[0];
  const currentStage = getRoomStagePresentation(room.selectedStageId);
  const stageName = currentStage?.name ?? "Chưa xác định";
  const filteredSongs = SONGS.filter(song =>
    !songSearch.trim()
    || `${song.title} ${song.artist} ${song.bpm}`.toLowerCase().includes(songSearch.trim().toLowerCase()),
  );

  const adoptServerSnapshot = (snapshot: RoomState) => {
    if (entryRemovedRef.current) return;
    if(mountedControl?.persistentRequested()&&mountedControl.renderCurrent()?.snapshot!==snapshot)throw Error("Mounted phase proof required.");
    if (snapshot.roomId !== room.roomId || !isCanonicalRoomSnapshot(snapshot)) {
      throw new Error("Server returned an invalid room snapshot.");
    }
    if (snapshot.revision < roomRef.current.revision) return;
    const priorRoom=roomRef.current;
    invalidateEntryGuestRead(snapshot);
    roomRef.current = snapshot;
    setRoom(snapshot);
    playingTransitionRef.current?.(priorRoom,snapshot);
    if (initialSync?.entryFlow && syncOptions) {
      const local = snapshot.participants.find(item =>
        item.participantId === syncOptions.participantId
      );
      if (local?.kind === "human" && local.role !== syncOptions.role) {
        setSyncOptions(current => current?.participantId === local.participantId
          ? { ...current, role: local.role } : current);
        if (local.role === "host") {
          setSyncDetail("Bạn đã được chuyển quyền Host.");
          setViewMode("center");
          setSelectedParticipantId(local.participantId);
          setStagePage(0);
        } else {
          setSyncDetail("Quyền Host đã chuyển; bạn hiện là Guest.");
          setViewMode("center");
          setSelectedParticipantId(snapshot.hostParticipantId);
          setStagePage(0);
        }
      }
    }
  };

  const runServerMutation = async (payload: Record<string, unknown>, successDetail?: string, timeoutMs = 8000, onLoadedNotSent?:()=>void) => {
    if (!syncOptions) throw new Error("Realtime room sync is not enabled.");
    if(mountedControl){
      if(!mountedControl.current()){
        if(payload.action==="loaded")onLoadedNotSent?.();
        throw new Error("Phiên phòng chưa được xác minh.");
      }
      const snapshot=await mountedControl.control(payload,onLoadedNotSent);
      // Parent mounted owner rechecks and publishes canonical state. This
      // old panel can have unmounted during control; no local stale adoption.
      if(!snapshot)throw new Error("Chưa xác minh kết quả. Kiểm tra biên nhận gốc.");
      return {snapshot,conflict:false};
    }
    const beforeRevision = roomRef.current.revision;
    const result = await postRoomMutation({
      roomId: syncOptions.roomId,
      ...payload,
    }, timeoutMs);
    adoptServerSnapshot(result.snapshot);

    if (!result.conflict && result.snapshot.revision > beforeRevision) {
      const currentTransport = transportRef.current;
      if (currentTransport?.status === "connected") {
        try {
          void currentTransport.send({
            kind: "room-revision",
            roomRevision: result.snapshot.revision,
            reason: roomRevisionReason(payload.action),
          }).catch(() => undefined);
        } catch {
          // Mutation is already authoritative on the server. Foreground refresh
          // remains the recovery path if this best-effort realtime hint fails.
          setSyncDetail("Room updated; realtime notification will recover on refresh.");
        }
      }
    }

    if (result.conflict) {
      setSyncDetail("Room changed on another client. State refreshed; retry the action.");
    } else if (successDetail) {
      setSyncDetail(successDetail);
    }
    return result;
  };

  const exitPreparingStage = async (readOnly: boolean) => {
    if(mountedControl){
      // Only the persistent signed owner may issue the exact existing
      // abnormal preload intent; an uncertain write is lookup-only.
      if(!mountedControl.persistentRequested())return;
      if(readOnly){await mountedControl.reconcilePreloadExit();return;}
      if(!syncOptions||navigator.onLine===false||preloadExitInFlightRef.current)return;
      const own=mountedControl.current();
      if(!own||own.snapshot!==roomRef.current||own.actorId!==syncOptions.participantId)return;
      const intent=activePreloadExit(own.snapshot,own.actorId);if(!intent)return;
      const operation={};preloadExitInFlightRef.current=operation;setPreloadExitPending(true);
      try{
        const result=await mountedControl.exitPreload({action:intent.action,expectedRevision:intent.expectedRevision,
          actorParticipantId:intent.actorParticipantId,matchId:intent.matchId,roomRevision:intent.roomRevision,startRevision:intent.startRevision});
        if(preloadExitInFlightRef.current!==operation||!preloadExitMountedRef.current)return;
        if(result==="waiting"){setPreloadExitNotice(null);setSyncDetail("Đã trở lại phòng chờ.");}
        else if(result===null)setPreloadExitNotice({key:intent.key,message:"Chưa xác nhận kết quả. Chỉ kiểm tra biên nhận cũ.",unresolvedRevision:intent.expectedRevision});
        // Guest confirmed left is published by terminal owner after exact
        // compare-clear; do not navigate/adopt from this now-old Panel.
      }finally{
        if(preloadExitInFlightRef.current===operation&&preloadExitMountedRef.current){preloadExitInFlightRef.current=null;setPreloadExitPending(false);}
      }
      return;
    }
    if (!initialSync?.entryFlow || !syncOptions || !navigator.onLine
      || canonicalSyncRef.current?.key !== syncKey || canonicalSyncRef.current?.state !== "verified"
      || transportRef.current?.status !== "connected" || preloadExitInFlightRef.current) return;
    const intent = activePreloadExit(roomRef.current, syncOptions.participantId);
    if (!intent) return;
    const unresolved = preloadExitNotice?.key === intent.key ? preloadExitNotice.unresolvedRevision : undefined;
    if (readOnly !== (unresolved !== undefined)) return;
    const operation = {};
    const current = () => preloadExitMountedRef.current && preloadExitInFlightRef.current === operation;
    preloadExitInFlightRef.current = operation;
    setPreloadExitPending(true);
    setPreloadExitNotice(preloadExitNotice => preloadExitNotice?.key === intent.key ? preloadExitNotice : null);

    const receiptApplied = (snapshot: RoomState, attempted: PreloadExitIntent) => {
      const included = snapshot.participants.some(item => item.participantId === attempted.actorParticipantId);
      return snapshot.status === "waiting" && !snapshot.matchStart
        && (attempted.action === "leave-preload" ? !included : included);
    };
    const assertCurrentSnapshot = (snapshot: RoomState) => {
      if (snapshot.roomId !== intent.roomId || snapshot.revision < roomRef.current.revision) {
        throw new Error("Stale or different room response.");
      }
    };
    const adopt = (snapshot: RoomState) => {
      assertCurrentSnapshot(snapshot);
      adoptServerSnapshot(snapshot);
    };
    const finish = async (snapshot: RoomState) => {
      assertCurrentSnapshot(snapshot);
      const announce = () => {
        const transport = transportRef.current;
        if (transport?.status !== "connected") return;
        return transport.send({
          kind: "room-revision", roomRevision: snapshot.revision, reason: "participant",
        }).catch(() => undefined);
      };
      if (intent.action === "cancel-preload") {
        // The Host stays connected. A dropped discovery hint must not keep
        // a Host in Preparing after the server has confirmed cancellation.
        adopt(snapshot);
        setPreloadExitNotice(null);
        setSyncDetail("Đã trở lại phòng chờ.");
        void announce();
        return;
      }
      // REST is the authority. Bounded ACK gives frozen peers a chance to
      // learn the revision before a departing Guest closes its connection.
      await announce();
      if (!current() || roomRef.current.roomId !== intent.roomId) return;
      if (snapshot.revision >= roomRef.current.revision) adopt(snapshot);
      const latest = roomRef.current;
      setPreloadExitNotice(null);
      // An accepted receipt can be superseded while its hint is in flight.
      if (latest.participants.some(item => item.participantId === intent.actorParticipantId)) return;
      setLeftRoom(true);
      transportRef.current?.disconnect();
      window.location.assign("/rooms");
    };
    const reconcile = async (unresolvedRevision: number | undefined) => {
      try {
        const snapshot = await fetchRoomSnapshot(intent.roomId);
        if (!current()) return;
        if (receiptApplied(snapshot, intent) && snapshot.revision > intent.expectedRevision) {
          await finish(snapshot);
          return;
        }
        adopt(snapshot);
        const sameAttempt = activePreloadExit(snapshot, intent.actorParticipantId)?.key === intent.key;
        if (!sameAttempt) {
          setPreloadExitNotice(null);
          return;
        }
        // An unchanged read after a timeout does not prove the old CAS didn't reach
        // the server. Keep this attempt read-only until a later revision fences it.
        const stillUnresolved = unresolvedRevision !== undefined && snapshot.revision <= unresolvedRevision;
        setPreloadExitNotice({
          key: intent.key,
          message: stillUnresolved
            ? "Chưa xác nhận được kết quả. Hãy kiểm tra lại trạng thái phòng."
            : "Phòng vừa cập nhật. Bạn có thể chọn lại thao tác.",
          unresolvedRevision: stillUnresolved ? unresolvedRevision : undefined,
        });
      } catch {
        if (current()) setPreloadExitNotice({
          key: intent.key,
          message: "Chưa xác minh được trạng thái phòng. Hãy đồng bộ lại.",
          unresolvedRevision: unresolvedRevision ?? intent.expectedRevision,
        });
      }
    };

    try {
      if (readOnly) {
        await reconcile(unresolved);
        return;
      }
      const { action, roomId, actorParticipantId, matchId, roomRevision, startRevision, expectedRevision } = intent;
      const result = await postRoomMutation({
        action, roomId, actorParticipantId, matchId, roomRevision, startRevision, expectedRevision,
      });
      if (!current()) return;
      if (result.conflict) {
        adopt(result.snapshot);
        await reconcile(undefined);
        return;
      }
      if (result.snapshot.revision !== intent.expectedRevision + 1 || !receiptApplied(result.snapshot, intent)) {
        throw new Error("Unexpected preparing-stage receipt.");
      }
      await finish(result.snapshot);
    } catch {
      if (current()) await reconcile(intent.expectedRevision);
    } finally {
      if (current()) {
        preloadExitInFlightRef.current = null;
        setPreloadExitPending(false);
      }
    }
  };
  const preparingExit = initialSync?.entryFlow && syncOptions && canonicalVerified && browserOnline && !leftRoom
    ? activePreloadExit(room, syncOptions.participantId) : null;
  const preparingExitNotice = preparingExit && preloadExitNotice?.key === preparingExit.key ? preloadExitNotice : null;

  const retryClockSynchronization = () => {
    // Explicit owner/user gesture only after a terminal sampling failure.
    // No implicit retry on focus, Realtime or RoomState revision changes.
    if (!matchStartSessionKey || !activeClockSyncFailure
      || !allParticipantsLoaded || clockRetryRequestedRef.current
      || countdownAttemptRef.current !== null
      || (room.status !== "preloading"
        && room.status !== "countdown" && room.status !== "playing")) return;
    clockRetryRequestedRef.current = true;
    setClockSyncFailure(null);
    setClockRetryNonce(value => value + 1);
  };

  const activateGameplayAudioFromGesture = () => {
    if(activeLateMountedAudio||mountedControl?.observationOnlyPlaying?.())return false; // A missed shared start cannot be retried or cleared.
    try {
      let context = gameplayAudioContextRef.current;
      const reviewedGesture = Boolean(mountedControl && suppressLegacyAudioWarmup);
      const current = roomRef.current;
      const actor = current.participants.find(p => p.participantId === syncOptions?.participantId);
      const beforeOwnLoaded = Boolean(actor?.kind === "human" && (current.status === "waiting" ||
        (current.status === "preloading" && current.matchStart?.startAtServerMs == null
          && actor.loadState !== "loaded")));
      if (reviewedGesture && beforeOwnLoaded) {
        configureSharedPlaybackSession();
        // Recreate only a proven failed local context, from a new real gesture,
        // at a verified current pre-LOADED scope; never replace a scheduled source.
        if (context && reviewedClockFailureRef.current === context
          && mountedControl?.verifiedForRender()?.snapshot === current && !gameplaySchedule) {
          reviewedPrimeRef.current?.stop();
          reviewedPrimeRef.current = null;
          const previous = gameplayAudioRef.current;
          gameplayAudioRef.current = null;
          gameplayAudioPrepareAttemptRef.current = null;
          setGameplayAudioReadyKey(null);
          if (previous) void previous.transport.destroy();
          if (context.state !== "closed") void context.close().catch(() => undefined);
          gameplayAudioContextRef.current = null;
          reviewedClockFailureRef.current = null;
          context = null;
        }
      }
      let freshContext = false;
      if (!context || context.state === "closed") {
        context = createWebAudioContext();
        gameplayAudioContextRef.current = context;
        freshContext = true;
      }
      if (reviewedGesture && beforeOwnLoaded) {
        reviewedPrimeRef.current?.stop();
        reviewedPrimeRef.current = null;
        reviewedPrimeRef.current = { context, stop: primeReviewedAudioContext(context,
          current.status === "waiting" ? { freshContext } : undefined) };
      }
      setGameplayHandoffError(null);
      setAudioActivationNonce(current => current + 1);
      setGameplayAudioContextState(context.state);
      // Waiting READY/START call the gesture clock probe synchronously below.
      // The existing explicit PRELOADING activation still resumes directly.
      if (reviewedGesture && beforeOwnLoaded && current.status === "preloading") {
        // The new trusted gesture resumes even a reportedly running context.
        // The single authoritative bound clock probe is just before LOADED.
        const exactContext = context;
        void exactContext.resume().then(() => {
          if (gameplayAudioContextRef.current === exactContext) setGameplayAudioContextState(exactContext.state);
        }).catch(() => { /* The pre-LOADED probe exposes a real clock failure. */ });
      } else if (!(reviewedGesture && beforeOwnLoaded && current.status === "waiting") && context.state !== "running") {
        void context.resume().then(() => {
          setGameplayAudioContextState(context.state);
        }).catch(error => {
          setGameplayHandoffError(
            error instanceof Error ? error.message : "WebAudio activation failed.",
          );
        });
      }
      return true;
    } catch (error) {
      if (mountedControl && suppressLegacyAudioWarmup) {
        const current = roomRef.current;
        const actor = current.participants.find(p => p.participantId === syncOptions?.participantId);
        if (actor?.kind === "human" && (current.status === "waiting"
          || (current.status === "preloading" && current.matchStart?.startAtServerMs == null && actor.loadState !== "loaded"))) {
          reviewedClockFailureRef.current = gameplayAudioContextRef.current;
          reviewedPrimeRef.current?.stop();
          reviewedPrimeRef.current = null;
        }
      }
      setGameplayHandoffError(
        error instanceof Error ? error.message : "WebAudio is unavailable.",
      );
      return false;
    }
  };

  useEffect(() => {
    if (!syncOptions || room.status !== "preloading" || !matchStartSession || !reviewedAudioReady) return;

    const localParticipant = room.participants.find(
      participant => participant.participantId === syncOptions.participantId,
    );
    if (!localParticipant || localParticipant.kind !== "human") return;

    const identity = {
      matchId: matchStartSession.matchId,
      roomRevision: matchStartSession.roomRevision,
      startRevision: matchStartSession.startRevision,
    };
    const identityKey = `${identity.matchId}:${identity.roomRevision}:${identity.startRevision}:${localParticipant.participantId}`;

    if (localParticipant.loadState === "loaded") {
      preloadAttemptRef.current = identityKey;
      return;
    }
    if (preloadAttemptRef.current === identityKey) return;
    preloadAttemptRef.current = identityKey;
    // Clear only when a new attempt starts; old-session errors are hidden by
    // the frozen match identity, never by an unrelated Realtime notice.
    setPreloadContentFailure(previous => previous?.sessionKey === identityKey ? null : previous);

    // Bind every ON LOADED retry to the actual decoded transport and both
    // latest and supplied canonical snapshots, not just the frozen tuple.
    const reviewedPreloadTransport = suppressLegacyAudioWarmup ? gameplayAudioRef.current : null;
    const reviewedPreloadIdentity = suppressLegacyAudioWarmup
      ? currentReviewedTransportIdentity(roomRef.current, matchStartSession) : null;
    const reviewedPreloadMatches = (snapshot: RoomState) => {
      const approved = currentReviewedTransportIdentity(snapshot, matchStartSession);
      return Boolean(approved && reviewedPreloadIdentity && reviewedPreloadTransport
        && gameplayAudioRef.current === reviewedPreloadTransport
        && reviewedPreloadTransport.sessionKey === identityKey
        && approved.sha256 === reviewedPreloadIdentity.sha256
        && approved.audioVersion === reviewedPreloadIdentity.audioVersion
        && approved.durationMs === reviewedPreloadIdentity.durationMs
        && reviewedPreloadTransport.transport.matchesReviewedTransportIdentity(approved));
    };

    let cancelled = false;
    let unsentLoaded = false;
    const submitPreloadMutation = (
      action: PreloadCasAction,
      ack?: ReturnType<typeof createLoadedAckForSession>,
      verifiedLoadedSnapshot?: RoomState,
    ) => {
      if(mountedControl)return (async()=>{
        if(cancelled)throw Error("Mounted preload canceled.");
        const current=verifiedLoadedSnapshot??await mountedControl.refreshStage();
        if(action==="loaded"&&!current&&!cancelled)unsentLoaded=true;
        if(!current||cancelled||current.status!=="preloading"||current.matchStart?.matchId!==identity.matchId
          ||current.matchStart.roomRevision!==identity.roomRevision||current.matchStart.startRevision!==identity.startRevision)throw Error("Mounted preload phase not verified.");
        if(action==="loaded"&&(!ack||!reviewedPreloadMatches(current)||current!==roomRef.current))
          throw Error("Reviewed audio binding changed before mounted LOADED.");
        if(action==="loaded"&&current.participants.some(p=>p.participantId===localParticipant.participantId&&p.loadState==="loaded"))return current;
        if (action === "loaded" && suppressLegacyAudioWarmup && reviewedPreloadTransport) {
          const audioContext = gameplayAudioContextRef.current;
          const stillCurrent = () => {
            const latest = roomRef.current;
            return !cancelled && audioContext !== null && audioContext === gameplayAudioContextRef.current
              && latest.status === "preloading" && sameReviewedRoomSnapshot(current, latest)
              && mountedControl.verifiedForRender()?.snapshot === latest
              && reviewedPreloadMatches(current) && reviewedPreloadMatches(latest);
          };
          try {
            await reviewedPreloadTransport.transport.getSchedulingContextTimeSec(stillCurrent, "preload");
          } catch (error) {
            // No LOADED was issued by this attempt. Do not fake content failure
            // or an ambiguous receipt when only the local clock failed.
            if (stillCurrent()) {
              reviewedClockFailureRef.current = audioContext;
              reviewedPrimeRef.current?.stop();
              reviewedPrimeRef.current = null;
              setGameplayAudioReadyKey(null);
              setGameplayHandoffError(error instanceof Error ? error.message : "Reviewed audio clock unavailable.");
            }
            throw error;
          }
          if (!stillCurrent()) throw Error("Reviewed preload changed during audio clock proof.");
          if (reviewedClockFailureRef.current === audioContext) reviewedClockFailureRef.current = null;
        }
        const result=await runServerMutation({action,expectedRevision:current.revision,actorParticipantId:localParticipant.participantId,
          matchId:identity.matchId,roomRevision:identity.roomRevision,startRevision:identity.startRevision,...(ack?{ack}:{})},
          undefined,8000,action==="loaded"?()=>{unsentLoaded=true;}:undefined);
        return result.snapshot;
      })();
      return retryPreloadCas({
      action,
      identity,
      participantId: localParticipant.participantId,
      readCurrent: () => roomRef.current,
      cancelled: () => cancelled,
      refreshCanonical: async timeoutMs => {
        const latest = await fetchRoomSnapshot(syncOptions.roomId, timeoutMs);
        if (!cancelled) adoptServerSnapshot(latest);
        return latest;
      },
      mutate: (current, timeoutMs) => {
        if (suppressLegacyAudioWarmup && action === "loaded"
          && (cancelled || !reviewedPreloadMatches(roomRef.current)
            || !reviewedPreloadMatches(current)
            || current.revision !== roomRef.current.revision
            || current.status !== "preloading" || roomRef.current.status !== "preloading")) {
          throw new Error("Reviewed audio binding changed before LOADED retry.");
        }
        if(action==="loaded"&&ack?.content.scoringVersion==="danceup-scoring-v2"&&(!current.matchStart||!roomRef.current.matchStart
          ||current.matchStart.manifest.gameplay.scoringVersion!==ack.content.scoringVersion
          ||roomRef.current.matchStart.manifest.gameplay.scoringVersion!==ack.content.scoringVersion
          ||current.matchStart.manifest.gameplay.configHash!==ack.content.gameplayConfigHash
          ||current.matchStart.manifest.content.chartHash!==ack.content.chartHash
          ||!reviewedPreloadMatches(current)||!reviewedPreloadMatches(roomRef.current)))throw new Error("Reviewed scoring capability changed.");
        return runServerMutation({
          action,
          expectedRevision: current.revision,
          actorParticipantId: localParticipant.participantId,
          matchId: identity.matchId,
          roomRevision: identity.roomRevision,
          startRevision: identity.startRevision,
          ...(ack ? { ack } : {}),
        }, undefined, timeoutMs);
      },
      // LOADING is an advisory metadata update. Do not spend the entire ACK
      // recovery budget fighting over a state that LOADED can supersede.
      ...(action === "preload-loading" ? { maxAttempts: 2, maxDurationMs: 9_000 } : {}),
    });};

    void (async () => {
      // Content readiness must not be gated on a LOADING metadata POST.
      // LOADED remains the authoritative, content-validated CAS handshake.
      // A timed-out LOADING POST may have committed; the LOADED retry resolves
      // its canonical revision without replaying a stale mutation.
      if(!mountedControl)void submitPreloadMutation("preload-loading").catch(() => {
        // LOADING is best-effort. Report a failure only if the content preload
        // or its LOADED/FAILED acknowledgement actually fails below.
      });
      if (roomRef.current.participants.some(
        item => item.participantId === localParticipant.participantId && item.loadState === "loaded",
      )) return;

      recordC3StartCheckpoint("preloading-assets-begin");
      const reviewedMountedAudio = Boolean(mountedControl && suppressLegacyAudioWarmup);
      if (reviewedMountedAudio && !reviewedPreloadMatches(roomRef.current)) {
        throw new Error("Reviewed audio binding changed before frozen asset preload.");
      }
      let readiness = preloadReadinessRef.current?.sessionKey === identityKey
        ? preloadReadinessRef.current.readiness : null;
      if (!readiness) {
        try {
          readiness = await preloadFrozenLobbyMatch(matchStartSession.manifest,
            reviewedMountedAudio ? "reviewed-mounted" : "legacy");
          if (cancelled) return;
          recordC3StartCheckpoint("preloading-assets-ready");
          preloadReadinessRef.current = { sessionKey: identityKey, readiness };
        } catch (error) {
          if (cancelled) return;
          recordC3StartCheckpoint("preloading-assets-error");
          // Only a genuine asset/content preload error may mark FAILED.
          // Keep the cause independently visible across subsequent CAS conflicts.
          const message = error instanceof Error ? error.message : "Match content preload failed.";
          setPreloadContentFailure({ sessionKey: identityKey, message });
          setSyncDetail(message);
          try {
            await submitPreloadMutation("preload-failed");
          } catch (mutationError) {
            if (cancelled) return;
            if (preloadAttemptRef.current === identityKey) preloadAttemptRef.current = null;
            setPreloadCasFailure({
              sessionKey: identityKey,
              message: mutationError instanceof Error ? mutationError.message : "Failed to report preload error.",
            });
          }
          return;
        }
      }

      if (cancelled) return;
      const offered=roomRef.current.matchStart?.manifest.gameplay.scoringVersion!==undefined;
      const freshScoring=offered&&mountedControl?await mountedControl.refreshScoringEvidence():null;
      if(cancelled)return;
      const current = roomRef.current;
      if (!current.matchStart || current.status !== "preloading") return;
      if(offered&&mountedControl&&!freshScoring)unsentLoaded=true;
      if(offered&&(!freshScoring||freshScoring.snapshot!==current
        ||current.matchStart.matchId!==identity.matchId||current.matchStart.roomRevision!==identity.roomRevision
        ||current.matchStart.startRevision!==identity.startRevision))throw new Error("PRELOAD · Chưa xác minh được quyền và cấu hình điểm của trận.");
      if (suppressLegacyAudioWarmup && !reviewedPreloadMatches(current)) {
        throw new Error("Reviewed audio binding changed.");
      }
      const approvedAudio = current.matchStart.reviewedAudio;
      if (approvedAudio && (gameplayAudioRef.current?.sessionKey !== identityKey
        || !gameplayAudioRef.current.transport.matchesReviewedAudio(approvedAudio))) {
        throw new Error("Chưa xác minh được tài nguyên âm thanh của trận đấu.");
      }
      const currentSession = restoreRoomMatchStartSession(current.matchStart, current.participants);
      const localScoringCapability=offered&&mountedControl&&freshScoring&&reviewedPreloadTransport&&reviewedPreloadMatches(current)
        ?mintMountedScoringCapability({read:()=>{
          const live=mountedControl.scoringEvidence();
          return live?.snapshot===freshScoring.snapshot&&live.proof===freshScoring.proof?live:null;
        },current,actorId:localParticipant.participantId,transport:reviewedPreloadTransport.transport,
          previous:preloadedScoringRef.current?.sessionKey===identityKey?preloadedScoringRef.current.capability:null}):null;
      if(offered&&!localScoringCapability)throw new Error("PRELOAD · Cấu hình điểm hoặc âm thanh đã kiểm duyệt không còn khớp.");
      const scoringCapability=selectFrozenScoringVersion(currentSession.manifest,localScoringCapability,{actorId:localParticipant.participantId,phase:"preloading"});
      if(localScoringCapability)preloadedScoringRef.current={sessionKey:identityKey,capability:localScoringCapability};
      if(scoringCapability==="danceup-scoring-v2"&&(!approvedAudio||!reviewedPreloadMatches(current)))throw new Error("Reviewed scoring/audio capability unavailable.");
      const ack = createLoadedAckForSession(currentSession, localParticipant.participantId, {
        ...readiness,...(scoringCapability==="danceup-scoring-v2"?{scoringVersion:scoringCapability,scoringCapability:localScoringCapability}:{}),
      });
      recordC3StartCheckpoint("preloading-loaded-ack-request");
      const loadedSnapshot = await submitPreloadMutation("loaded", ack, freshScoring?.snapshot);
      if (cancelled || !loadedSnapshot?.matchStart) return;
      if (suppressLegacyAudioWarmup && (!reviewedPreloadMatches(loadedSnapshot)
        || !reviewedPreloadMatches(roomRef.current))) throw new Error("Reviewed audio binding changed.");

      recordC3StartCheckpoint("preloading-loaded-ack-confirmed");
      const loadedSession = restoreRoomMatchStartSession(
        loadedSnapshot.matchStart,
        loadedSnapshot.participants,
      );
      setPreloadCasFailure(previous => previous?.sessionKey === identityKey ? null : previous);
      setPreloadContentFailure(previous => previous?.sessionKey === identityKey ? null : previous);
      setSyncDetail(
        allClientsLoaded(loadedSession)
          ? "ALL CLIENTS LOADED."
          : `${localParticipant.displayName} LOADED; waiting for remaining clients.`,
      );
    })().catch(error => {
      if (cancelled) return;
      // Network failure or terminal CAS contention leaves assets intact.
      // Expose a user-gesture retry of the same frozen ACK, not preload-failed.
      if (preloadAttemptRef.current === identityKey) preloadAttemptRef.current = null;
      const message = error instanceof Error ? error.message : "Preload ACK synchronization failed.";
      if (reviewedClockFailureRef.current && reviewedClockFailureRef.current === gameplayAudioContextRef.current) {
        setPreloadCasFailure(previous => previous?.sessionKey === identityKey ? null : previous);
      } else setPreloadCasFailure({ sessionKey: identityKey, message, ...(unsentLoaded?{unsent:true}:{}) });
      setSyncDetail(message);
    });

    return () => {
      cancelled = true;
      if (preloadAttemptRef.current === identityKey) preloadAttemptRef.current = null;
    };
    // Only frozen match identity/phase and explicit retry own the preload task.
    // RoomState revisions and Realtime presence must not restart asset loading.
  }, [
    matchStartSession?.matchId,
    matchStartSession?.roomRevision,
    matchStartSession?.startRevision,
    room.status,
    syncOptions?.participantId,
    preloadRetryNonce,
    reviewedAudioReady,
    currentReviewedIdentity?.sha256,
    currentReviewedIdentity?.durationMs,
    currentReviewedIdentity?.audioVersion,
  ]);

  // Own confirmed LOADED must not depend on a lossy peer notification to
  // observe the original signed Countdown. Narrow read-only acquisition,
  // scoped to this preload and visible document; no epoch or lease mutation.
  const ownCountdownAcquisition=Boolean(mountedControl&&syncOptions&&room.status==="preloading"&&matchStartSessionKey
    &&room.participants.some(p=>p.participantId===syncOptions.participantId&&p.kind==="human"&&p.loadState==="loaded"));
  useEffect(()=>{
    if(!mountedControl||!ownCountdownAcquisition||!matchStartSessionKey)return;
    let stopped=false,controller:AbortController|null=null,interval:number|null=null;
    const tick=()=>{
      if(stopped||controller||document.visibilityState!=="visible"||navigator.onLine===false)return;
      const c=new AbortController();controller=c;const timeout=window.setTimeout(()=>c.abort(),12_000);
      void mountedControl.acquireCountdown(c.signal).then(snapshot=>{
        if(!stopped&&!c.signal.aborted&&snapshot?.status==="countdown"&&snapshot===roomRef.current
          &&!mountedControl.verifiedForRender()&&allowRoomRecoveryRef.current&&document.visibilityState==="visible"&&navigator.onLine!==false)
          void recoverRoomSyncRef.current?.();
      }).catch(()=>null).finally(()=>{window.clearTimeout(timeout);if(controller===c)controller=null;});
    };
    const pause=()=>{if(interval!==null){window.clearInterval(interval);interval=null;}controller?.abort();};
    const visible=()=>{if(document.visibilityState!=="visible"){pause();return;}if(!stopped&&interval===null){tick();interval=window.setInterval(tick,2_000);}};
    document.addEventListener("visibilitychange",visible);visible();
    return()=>{stopped=true;document.removeEventListener("visibilitychange",visible);pause();};
  },[mountedControl,ownCountdownAcquisition,matchStartSessionKey]);

  // D01: an NTP sample belongs to the frozen match + participant,
  // NOT to Realtime connection status, RoomState phase or clockSyncState.
  // Re-rendering any of those must not discard an in-flight sample while
  // leaving countdownAttemptRef latched forever (Safari refresh recovery).
  useEffect(() => {
    if (!syncOptions || !matchStartSession || !matchStartSessionKey || !allParticipantsLoaded || returnedWhilePeersResolve) return;
    if (room.status !== "preloading" && room.status !== "countdown" && room.status !== "playing") return;

    const localParticipant = room.participants.find(
      participant => participant.participantId === syncOptions.participantId,
    );
    if (!localParticipant || localParticipant.kind !== "human") return;

    const sessionKey = matchStartSessionKey;
    const forceFreshClock = clockRetryRequestedRef.current;
    clockRetryRequestedRef.current = false;
    if (clockSyncState?.sessionKey === sessionKey) return;

    const attemptKey = sessionKey;
    if (countdownAttemptRef.current === attemptKey) return;
    countdownAttemptRef.current = attemptKey;

    let cancelled = false;
    let samplingCompleted = false;

    void (async () => {
      setSyncDetail(
        room.status === "preloading"
          ? "ALL CLIENTS LOADED · sampling shared server clock…"
          : "Recovering shared server clock…",
      );
      // Bounded retries for transient clock-endpoint/network failures.
      // All attempts target the SAME immutable session; none can issue or
      // move an epoch. Final failures are surfaced rather than latched.
      recordC3StartCheckpoint("shared-clock-begin");
      let estimate: ClockSyncEstimate | null = null;
      const cachedClock = warmClock.current;
      // A provisional clock is never authoritative on its own. One fresh
      // probe must confirm the offset after the match's all-loaded gate.
      if (!forceFreshClock && syncKey && document.visibilityState === "visible"
        && isLobbyBrowserOnline() && usableWarmClock(cachedClock, syncKey, performance.now(), Date.now())) {
        try {
          recordC3StartCheckpoint("shared-clock-probe-begin");
          const probe = await fetchLobbyClockSample();
          recordC3StartCheckpoint("shared-clock-probe-end");
          if (warmClock.current === cachedClock && !cancelled
            && document.visibilityState === "visible" && isLobbyBrowserOnline()
            && usableWarmClock(cachedClock, syncKey, performance.now(), Date.now())
            && warmClockMatchesProbe(cachedClock, probe)) {
            estimate = cachedClock.estimate;
            recordC3StartCheckpoint("shared-clock-warmup-reused");
          }
        } catch { /* Ordinary full sampling remains the fallback. */ }
      }
      for (let samplingAttempt = 0; !estimate && samplingAttempt < 3; samplingAttempt += 1) {
        if (cancelled) return;
        try {
          recordC3StartCheckpoint("shared-clock-full-sampling-begin");
          estimate = await sampleLobbyServerClock();
          recordC3StartCheckpoint("shared-clock-full-sampling-end");
          break;
        } catch (error) {
          if (cancelled) return;
          if (samplingAttempt === 2) throw error;
          await new Promise<void>(resolve => {
            window.setTimeout(resolve, 250 * (samplingAttempt + 1));
          });
        }
      }
      if (cancelled || !estimate) return;
      samplingCompleted = true;
      recordC3StartCheckpoint("shared-clock-ready");
      setClockSyncFailure(null);
      setClockSyncState({ sessionKey, estimate });

      if (QA_PINNED_RELEASE_WARMUP) {
        const sameFrozenQaRoom = (snapshot: RoomState) => {
          const binding = snapshot.matchStart;
          return snapshot.roomId === syncOptions.roomId
            && (snapshot.status === "preloading" || snapshot.status === "countdown" || snapshot.status === "playing")
            && !!binding && binding.matchId === matchStartSession.matchId
            && binding.roomRevision === matchStartSession.roomRevision
            && binding.startRevision === matchStartSession.startRevision
            && snapshot.participants.some(item => item.participantId === syncOptions.participantId
              && item.kind === "human" && item.role === syncOptions.role);
        };
        if (cancelled || !sameFrozenQaRoom(roomRef.current)) {
          recordC3StartCheckpoint("qa-shared-clock-canonical-mismatch");
          return;
        }
        recordC3StartCheckpoint("qa-shared-clock-canonical-refresh-begin");
        let refreshed: RoomState | null = null;
        try {
          refreshed = mountedControl?await mountedControl.refreshStage():await fetchRoomSnapshot(syncOptions.roomId);
        } catch {
          // This extra read is advisory. The original revision CAS remains
          // authoritative if the current frozen match is still valid.
          recordC3StartCheckpoint("qa-shared-clock-canonical-refresh-failed");
        }
        if (cancelled) return;
        if (!sameFrozenQaRoom(roomRef.current) || (refreshed !== null && !sameFrozenQaRoom(refreshed))) {
          recordC3StartCheckpoint("qa-shared-clock-canonical-mismatch");
          return;
        }
        if (refreshed !== null) {
          // A newer canonical notification/CAS may have arrived while this GET
          // was in flight. Never regress the already-adopted revision.
          if (refreshed.revision >= roomRef.current.revision) {
            adoptServerSnapshot(refreshed);
          } else {
            recordC3StartCheckpoint("qa-shared-clock-canonical-stale");
          }
          recordC3StartCheckpoint("qa-shared-clock-canonical-refresh-end");
        }
        recordC3StartCheckpoint(roomRef.current.matchStart?.startAtServerMs != null
          ? "qa-shared-clock-canonical-epoch-present"
          : "qa-shared-clock-canonical-epoch-absent");
      }

      if (roomRef.current.status === "countdown" || roomRef.current.status === "playing") {
        setSyncDetail(`${roomRef.current.status.toUpperCase()} synced · RTT ${Math.round(estimate.minRoundTripMs)} ms.`);
        return;
      }

      for (let attempt = 0; attempt < (mountedControl?1:3); attempt += 1) {
        if(mountedControl&&!await mountedControl.refreshStage())throw Error("Mounted clock phase not verified.");
        const current = roomRef.current;
        const binding = current.matchStart;
        if (!binding
          || binding.matchId !== matchStartSession.matchId
          || binding.roomRevision !== matchStartSession.roomRevision
          || binding.startRevision !== matchStartSession.startRevision) {
          throw new Error("Active match-start session changed before countdown issue.");
        }
        if (current.status === "countdown" || current.status === "playing") return;
        if (current.status !== "preloading") {
          throw new Error("Shared countdown can only issue from PRELOADING.");
        }

        recordC3StartCheckpoint("shared-epoch-cas-request");
        const result = await runServerMutation({
          action: "issue-countdown",
          expectedRevision: current.revision,
          actorParticipantId: localParticipant.participantId,
          matchId: matchStartSession.matchId,
          roomRevision: matchStartSession.roomRevision,
          startRevision: matchStartSession.startRevision,
        });

        recordC3StartCheckpoint(result.conflict ? "shared-epoch-cas-conflict" : "shared-epoch-cas-response");
        if (result.snapshot.status === "countdown") {
          setSyncDetail(`COUNTDOWN · shared epoch issued · RTT ${Math.round(estimate.minRoundTripMs)} ms.`);
          return;
        }
        if (!result.conflict) break;
      }

      throw new Error("Shared countdown epoch could not win the canonical RoomState CAS.");
    })().catch(error => {
      if (cancelled) return;
      if (countdownAttemptRef.current === attemptKey) countdownAttemptRef.current = null;
      const message = error instanceof Error ? error.message : "Shared countdown synchronization failed.";
      // Only sampling failures are recoverable by re-sampling. A separate
      // countdown-CAS failure must not masquerade as a recoverable clock error.
      if (!samplingCompleted) setClockSyncFailure({ sessionKey, message });
      setSyncDetail(message);
    });

    return () => {
      // Only an actual frozen-session change, lost all-loaded gate or
      // unmount cleans this effect. Release ONLY our own latch so the
      // next valid session/reconnect can sample again.
      cancelled = true;
      if (countdownAttemptRef.current === attemptKey) countdownAttemptRef.current = null;
    };
    // Match + participant are the ONLY clock-sampling ownership inputs.
    // Realtime syncStatus, phase, clockSyncState and RoomState revisions
    // are deliberately excluded: async callbacks read roomRef.current.
  }, [
    allParticipantsLoaded,
    matchStartSessionKey,
    clockRetryNonce,
    returnedWhilePeersResolve,
  ]);

  useEffect(() => {
    if ((room.status !== "countdown" && room.status !== "playing")
      || !clockSyncEstimate
      || matchStartSession?.startAtServerMs === null
      || matchStartSession?.startAtServerMs === undefined) {
      setCountdownNowMonotonicMs(null);
      return;
    }

    const update = () => setCountdownNowMonotonicMs(performance.now());
    update();
    const intervalId = window.setInterval(update, 100);
    return () => window.clearInterval(intervalId);
  }, [
    clockSyncEstimate,
    matchStartSession?.startAtServerMs,
    matchStartSessionKey,
    room.status,
  ]);

  useEffect(() => {
    if (!syncOptions || !matchStartSession || !matchStartSessionKey || returnedWhilePeersResolve) return;
    if (roomRef.current.status !== "preloading"
      && roomRef.current.status !== "countdown"
      && roomRef.current.status !== "playing") return;

    const localParticipant = roomRef.current.participants.find(
      participant => participant.participantId === syncOptions.participantId,
    );
    if (!localParticipant || localParticipant.kind !== "human") return;

    const context = gameplayAudioContextRef.current;
    if (!context || context.state === "closed") return;
    const requireReviewedIdentity = () => {
      const identity = currentReviewedTransportIdentity(roomRef.current, matchStartSession);
      if (!identity) throw new Error("Reviewed audio binding is missing or changed.");
      return identity;
    };
    if (suppressLegacyAudioWarmup && !currentReviewedTransportIdentity(roomRef.current, matchStartSession)) {
      setGameplayAudioReadyKey(null);
      setGameplayHandoffError("Reviewed audio binding is missing or changed.");
      return;
    }
    if (gameplayAudioRef.current?.sessionKey === matchStartSessionKey
      && (!suppressLegacyAudioWarmup || gameplayAudioRef.current.transport.matchesReviewedTransportIdentity(requireReviewedIdentity()))) {
      setGameplayAudioReadyKey(matchStartSessionKey);
      return;
    }

    const attemptKey = `${matchStartSessionKey}:activation-${audioActivationNonce}`;
    if (gameplayAudioPrepareAttemptRef.current === attemptKey) return;
    gameplayAudioPrepareAttemptRef.current = attemptKey;

    let cancelled = false;
    void (async () => {
      const initialReviewed = suppressLegacyAudioWarmup ? requireReviewedIdentity() : null;
      const music = await resolveFrozenLobbyMusic(matchStartSession.manifest);
      if (cancelled) return;

      const activeContext = gameplayAudioContextRef.current;
      if (!activeContext || activeContext.state === "closed") {
        throw new Error("WebAudio context disappeared before gameplay preparation.");
      }

      const previous = gameplayAudioRef.current;
      if (previous && (previous.sessionKey !== matchStartSessionKey
        || (initialReviewed && !previous.transport.matchesReviewedTransportIdentity(initialReviewed)))) {
        gameplayRuntimeRef.current?.stop();
        gameplayRuntimeRef.current = null;
        gameplayAudioRef.current = null;
        await previous.transport.destroy();
      }

      // resolveFrozenLobbyMusic above verifies the canonical audio AND chart
      // fingerprint first. Adopt only the same metadata and same context.
      const binding = roomRef.current.matchStart;
      const reviewed = binding?.matchId === matchStartSession.matchId ? binding.reviewedAudio : undefined;
      if (reviewed && (!binding || binding.startRevision !== matchStartSession.startRevision
        || binding.manifest.content.audioVersion !== matchStartSession.manifest.content.audioVersion)) {
        throw new Error("Reviewed audio binding changed.");
      }
      const reviewedIdentity = suppressLegacyAudioWarmup ? requireReviewedIdentity() : reviewed ? {
        sha256: reviewed.sha256, durationMs: reviewed.durationMs,
        audioVersion: matchStartSession.manifest.content.audioVersion,
      } : undefined;
      if (initialReviewed && (!reviewedIdentity
        || initialReviewed.sha256 !== reviewedIdentity.sha256
        || initialReviewed.durationMs !== reviewedIdentity.durationMs
        || initialReviewed.audioVersion !== reviewedIdentity.audioVersion)) {
        throw new Error("Reviewed audio binding changed during preparation.");
      }
      // Flag-ON C never starts or adopts speculative legacy warmup, including
      // a late legacy result. Reviewed transport has its own validated cache.
      const warmed = reviewedIdentity || suppressLegacyAudioWarmup ? null
        : await audioWarmup.cache.current.take(lobbyAudioWarmupIdentity(music), activeContext);
      if (cancelled || gameplayAudioContextRef.current !== activeContext || isLobbyAudioClosed(activeContext)) {
        if (warmed) await warmed.destroy();
        return;
      }
      // Optional candidate is taken synchronously after the existing fresh
      // frozen resolver; no waiting on a possibly hung native optional tail.
      const encodedCandidate=reviewedIdentity&&suppressLegacyAudioWarmup
        ? reviewedWaitingAudio.take(matchStartSession.manifest,music,reviewedIdentity,
          isUniqueFreshFrozenLobbyMusic(music,matchStartSession.manifest.content.songId))
        : null;
      const transport = warmed ?? new WebAudioTransport(music.audioUrl, activeContext, "force-cache", reviewedIdentity,encodedCandidate);
      if (warmed) recordC3StartCheckpoint("gameplay-audio-warmup-reused");
      try {
        await transport.prepare();
        if (suppressLegacyAudioWarmup && !transport.matchesReviewedTransportIdentity(requireReviewedIdentity())) {
          throw new Error("Reviewed audio binding changed during preparation.");
        }
        if (reviewed && !transport.matchesReviewedAudio(reviewed)) {
          throw new Error("Âm thanh đã tải không khớp tài nguyên được duyệt. Không thể gửi LOADED.");
        }
      } catch (error) {
        await transport.destroy();
        throw error;
      }
      if (cancelled) {
        await transport.destroy();
        return;
      }

      // Apply device-local output volume before the shared epoch can be scheduled.
      transport.setMusicVolume(readMusicVolume(gamePrefsStorage()));
      gameplayAudioRef.current = { sessionKey: matchStartSessionKey, transport };
      recordC3StartCheckpoint("gameplay-audio-ready");
      setGameplayAudioReadyKey(matchStartSessionKey);
      setGameplayHandoffError(null);
      setSyncDetail("P5.5 gameplay audio decoded and ready for the shared epoch.");
    })().catch(error => {
      if (cancelled) return;
      gameplayAudioPrepareAttemptRef.current = null;
      setGameplayAudioReadyKey(null);
      setGameplayHandoffError(
        error instanceof Error ? error.message : "Gameplay audio preparation failed.",
      );
    });

    return () => {
      cancelled = true;
    };
  }, [
    audioActivationNonce,
    matchStartSessionKey,
    returnedWhilePeersResolve,
    suppressLegacyAudioWarmup,
    currentReviewedIdentity?.sha256,
    currentReviewedIdentity?.durationMs,
    currentReviewedIdentity?.audioVersion,
  ]);

  useEffect(() => {
    if (!syncOptions
      || !matchStartSession
      || !matchStartSessionKey
      || !clockSyncEstimate
      || returnedWhilePeersResolve || gameplayAudioReadyKey !== matchStartSessionKey) return;
    if (matchStartSession.startAtServerMs === null) return;
    if (gameplaySchedule?.sessionKey === matchStartSessionKey) return;

    const prepared = gameplayAudioRef.current;
    if (!prepared || prepared.sessionKey !== matchStartSessionKey) return;
    const reviewedScheduleIdentity = suppressLegacyAudioWarmup && reviewedAudioReady
      ? currentReviewedTransportIdentity(roomRef.current, matchStartSession) : null;
    const reviewedScheduleCurrent = () => {
      const actual = roomRef.current;
      const approved = currentReviewedTransportIdentity(actual, matchStartSession);
      return Boolean(approved && reviewedScheduleIdentity
        && gameplayAudioRef.current === prepared
        && approved.sha256 === reviewedScheduleIdentity.sha256
        && approved.durationMs === reviewedScheduleIdentity.durationMs
        && approved.audioVersion === reviewedScheduleIdentity.audioVersion
        && actual.matchStart?.startAtServerMs === matchStartSession.startAtServerMs
        && (actual.status === "countdown" || actual.status === "playing")
        && prepared.transport.matchesReviewedTransportIdentity(approved));
    };
    if (suppressLegacyAudioWarmup && (!reviewedAudioReady || !reviewedScheduleCurrent())) return;
    // Depend on the immutable match/epoch, not the reconstructed
    // matchStartSession object. RoomState revision / presence changes must
    // never cancel scheduling mid-flight while keeping the attempt latch.
    const attemptKey = `${matchStartSessionKey}:${matchStartSession.startAtServerMs}`;
    if (mountedControl?.observationOnlyPlaying?.() || terminalLateMountedAudioKeyRef.current === attemptKey || gameplayScheduleAttemptRef.current === attemptKey) return;
    const canonicalStartBinding=roomRef.current.matchStart;
    const offered=canonicalStartBinding?.manifest.gameplay.scoringVersion!==undefined;
    gameplayScheduleAttemptRef.current = attemptKey;

    const attempt = { key: attemptKey, cancelled: false };
    activeAudioScheduleAttemptRef.current = attempt;
    diagnosticsRef.current?.startRemotePresentationScope(attemptKey);
    const abandoned = () => attempt.cancelled
      || mountedControl?.observationOnlyPlaying?.()===true
      || !audioScheduleMountedRef.current
      || audioScheduleIdentityRef.current !== attemptKey
      || (suppressLegacyAudioWarmup && (activeAudioScheduleAttemptRef.current !== attempt
        || !reviewedScheduleCurrent()));
    let scheduledRuntime: MultiplayerGameplayRuntime | null = null;
    let retainedScoringPin:ScheduledGameplay["retainedScoringPin"]=null;
    void (async()=>{
      let scheduledScoringCapability:FrozenScoringCapability|null=null;
      if(offered){
        const control=mountedControl,previous=preloadedScoringRef.current;
        if(!control||previous?.sessionKey!==matchStartSessionKey||!reviewedScheduleCurrent())
          throw new Error("COUNTDOWN · Chưa xác minh được quyền và cấu hình điểm của trận.");
        const mint=(e:ReturnType<typeof control.scoringEvidence>)=>{
          if(!e||abandoned()||preloadedScoringRef.current!==previous||e.snapshot!==roomRef.current||!reviewedScheduleCurrent())return null;
          // The mint itself verifies the signed phase, exact same-document
          // owner, actual media and previous immutable capability + epoch.
          return mintMountedScoringCapability({read:()=>{
            const live=control.scoringEvidence();
            return live?.snapshot===e.snapshot&&live.proof===e.proof?live:null;
          },current:roomRef.current,actorId:syncOptions.participantId,transport:prepared.transport,previous:previous.capability});
        };
        // Existing ACK-proven signed canonical countdown may already be current.
        // Only an unavailable exact mint needs one bounded fresh read.
        scheduledScoringCapability=mint(control.scoringEvidence());
        if(!scheduledScoringCapability){
          const fresh=await control.refreshScoringEvidence();
          if(abandoned())return null;
          scheduledScoringCapability=mint(fresh);
        }
        if(!scheduledScoringCapability)throw new Error("COUNTDOWN · Cấu hình điểm hoặc âm thanh đã kiểm duyệt không còn khớp.");
      }
      selectFrozenScoringVersion(matchStartSession.manifest,scheduledScoringCapability,{actorId:syncOptions.participantId,phase:"countdown",epochMs:matchStartSession.startAtServerMs});
      const candidateScoringPin=sealedScoringPin(scheduledScoringCapability);
      retainedScoringPin=candidateScoringPin?.scoringVersion==="danceup-scoring-v2"
        ?{...candidateScoringPin,scoringVersion:"danceup-scoring-v2" as const}:null;
      return scheduleMultiplayerAudioGameplay({
      session: matchStartSession,
      participantId: syncOptions.participantId,
      transport: prepared.transport,
      scoringCapability: scheduledScoringCapability,
      estimatedServerOffsetMs: clockSyncEstimate.offsetMs,
      ...(suppressLegacyAudioWarmup ? { isCurrent: () => !abandoned() } : {}),
      // Presentation-only callback. Never mutates WebAudio/shared timing.
      callbacks: { onJudgement: event => {
        diagnosticsRef.current?.recordJudgement(event);
        setGameplayPresentationJudgement(event);
        // Lossy presentation only, directly from the actual resolved-turn callback.
        // No catch-up replay on reconnect and no room/audio/score mutation.
        const current = roomRef.current;
        const binding = current.matchStart;
        const wire = transportRef.current;
        const diagnostics = diagnosticsRef.current;
        diagnostics?.recordRemotePresentation(attemptKey, "send-callback", "observed");
        if (!scheduledRuntime || gameplayRuntimeRef.current !== scheduledRuntime ||
            !audioScheduleMountedRef.current || audioScheduleIdentityRef.current !== attemptKey ||
            gameplayAudioRef.current !== prepared) {
          diagnostics?.recordRemotePresentation(attemptKey, "send-scope", "runtime"); return;
        }
        if (!binding || (current.status !== "countdown" && current.status !== "playing") ||
            current.roomId !== matchStartSession.manifest.roomId ||
            binding.matchId !== matchStartSession.matchId || binding.roomRevision !== matchStartSession.roomRevision ||
            binding.startRevision !== matchStartSession.startRevision || binding.startAtServerMs !== matchStartSession.startAtServerMs) {
          diagnostics?.recordRemotePresentation(attemptKey, "send-scope", "identity"); return;
        }
        if (!wire || wire.status !== "connected" || wire.roomId !== current.roomId ||
            wire.participantId !== syncOptions.participantId) {
          diagnostics?.recordRemotePresentation(attemptKey, "send-scope", "wire"); return;
        }
        const accepted = validatePresentationJudgement({ manifest: matchStartSession.manifest,
          participantId: syncOptions.participantId, candidate: event,
          nowSongTimeMs: prepared.transport.getCurrentTimeMs(), durationMs: prepared.transport.durationMs,
          ...(diagnostics ? { trace: (reason: RemoteJudgementTraceReason) => diagnostics.recordRemotePresentation(attemptKey, "send-validation", reason) } : {}) });
        if (!accepted) return;
        const flight = wire.send({ kind: "player-judgement", roomRevision: matchStartSession.manifest.roomRevision,
          matchId: matchStartSession.matchId, startRevision: matchStartSession.startRevision, event: accepted });
        if (diagnostics) void flight.then(
          () => diagnostics.recordRemotePresentation(attemptKey, "send-ack", "ok"),
          () => diagnostics.recordRemotePresentation(attemptKey, "send-ack", "rejected"));
        else void flight.catch(() => { /* Never queue or replay an expired judgement. */ });
      } },
      });
    })().then(result => {
      if(!result)return;
      if (abandoned()) {
        result.runtime?.stop();
        // If this attempt scheduled a source after a true match change or
        // unmount, stop it; never allow a stale audio owner to linger.
        if (suppressLegacyAudioWarmup) {
          if (result.status === "scheduled") result.cancelScheduledSource?.();
        } else prepared.transport.reset();
        return;
      }
      if (result.status === "late") {
        if(offered&&mountedControl){
          terminalLateMountedAudioKeyRef.current=attemptKey;
          setLateMountedAudio({key:attemptKey,lateByMs:result.plan.lateByMs});
        }
        setGameplayHandoffError(
          `Shared start epoch is already late by ${Math.round(result.plan.lateByMs)} ms; epoch was not moved.`,
        );
        setSyncDetail("P5.5 LATE CLIENT · shared epoch remains immutable.");
        return;
      }

      gameplayRuntimeRef.current?.stop();
      scheduledRuntime = result.runtime;
      gameplayRuntimeRef.current = result.runtime;
      recordC3StartCheckpoint("shared-epoch-audio-scheduled");
      setGameplaySchedule({
        retainedScoringPin,
        sessionKey: matchStartSessionKey,
        transport: prepared.transport,
        runtime: result.runtime,
        plan: result.plan,
        startAtServerMs: matchStartSession.startAtServerMs as number,
      });
      setGameplayHandoffError(null);
      setSyncDetail(
        `AUDIO SCHEDULED · shared epoch ${Math.round(result.plan.startAtServerMs)} · lead ${Math.round(result.plan.leadTimeMs)} ms.`,
      );
    }).catch(error => {
      if (abandoned()) return;
      gameplayScheduleAttemptRef.current = null;
      setGameplayHandoffError(
        error instanceof Error ? error.message : "Shared WebAudio scheduling failed.",
      );
    }).finally(() => {
      if (activeAudioScheduleAttemptRef.current === attempt) {
        activeAudioScheduleAttemptRef.current = null;
      }
    });

    return () => {
      // Dependencies such as audioActivationNonce or the NTP estimate may
      // change while source.start() is pending. Retain the same in-flight
      // attempt in that case. Cancel ONLY after true epoch/session change;
      // the mount cleanup independently handles true unmount.
      if (audioScheduleIdentityRef.current !== attemptKey
        || (suppressLegacyAudioWarmup && !reviewedScheduleCurrent())) {
        attempt.cancelled = true;
        if (gameplayScheduleAttemptRef.current === attemptKey) {
          gameplayScheduleAttemptRef.current = null;
        }
      }
    };
    // IMPORTANT: matchStartSession and syncOptions are object references,
    // not schedule identity. A room revision can reconstruct the former
    // while leaving the canonical epoch unchanged. Only the primitives
    // below may restart this scheduling effect.
  }, [
    // On Safari the AudioContext may have been suspended and a previous
    // attempt can fail. A NEW explicit user gesture is a permitted retry
    // ONLY against the same immutable epoch (the bridge rejects LATE).
    audioActivationNonce,
    clockSyncEstimate?.offsetMs,
    gameplayAudioReadyKey,
    gameplaySchedule?.sessionKey,
    matchStartSessionKey,
    matchStartSession?.startAtServerMs,
    syncOptions?.participantId,
    returnedWhilePeersResolve,
    suppressLegacyAudioWarmup ? reviewedAudioReady : undefined,
    currentReviewedIdentity?.sha256,
    currentReviewedIdentity?.durationMs,
    currentReviewedIdentity?.audioVersion,
  ]);

  useEffect(() => {
    // A timed-out retained enter-playing is a read-only convergence task,
    // including when the existing stage has already adopted Playing.
    // The dispatcher refuses every other unknown operation or stale owner.
    if(mountedControl?.playingRecoveryPending()){
      void mountedControl.recoverPlaying().catch(()=>{});return;
    }
    if (!syncOptions
      || !matchStartSession
      || !matchStartSessionKey
      || !gameplaySchedule
      || gameplaySchedule.sessionKey !== matchStartSessionKey
      || !gameplayActive
      || estimatedServerNowMs === null
      || matchStartSession.startAtServerMs === null) return;
    if (room.status === "playing") return;
    if (room.status !== "countdown") return;

    // Room status is metadata only. Give the server epoch a small margin so
    // clock-estimation error cannot promote PLAYING before the canonical epoch.
    if (estimatedServerNowMs < matchStartSession.startAtServerMs + 150) return;

    const attemptKey = `${matchStartSessionKey}:r${room.revision}`;
    if (playingTransitionAttemptRef.current === attemptKey) return;
    playingTransitionAttemptRef.current = attemptKey;

    void runServerMutation({
      action: "enter-playing",
      expectedRevision: room.revision,
      actorParticipantId: syncOptions.participantId,
      matchId: matchStartSession.matchId,
      roomRevision: matchStartSession.roomRevision,
      startRevision: matchStartSession.startRevision,
    }, "PLAYING · WebAudio owns the gameplay clock.").catch(error => {
      playingTransitionAttemptRef.current = null;
      setGameplayHandoffError(
        error instanceof Error ? error.message : "Canonical playing transition failed.",
      );
    });
  }, [
    estimatedServerNowMs,
    gameplayActive,
    gameplaySchedule,
    matchStartSession,
    matchStartSessionKey,
    room.revision,
    room.status,
    syncOptions,
    mountedControl,
  ]);

  const toggleSlot = (slotIndex: RoomSlotIndex) => {
    if (!hostView || frozenMatchManifest) return;
    const slot = room.slots.find(item => item.slotIndex === slotIndex);
    if (!slot || slot.state === "occupied") return;

    if (syncOptions) {
      void runServerMutation({
        action: slot.state === "open" ? "close-slot" : "open-slot",
        expectedRevision: room.revision,
        actorParticipantId: room.hostParticipantId,
        slotIndex,
      }, "Slot state synced.").catch(error => {
        setSyncDetail(error instanceof Error ? error.message : "Slot update failed.");
      });
      return;
    }

    setRoom(current => slot.state === "open"
      ? closeSlot(current, current.hostParticipantId, slotIndex)
      : openSlot(current, current.hostParticipantId, slotIndex));
  };

  const requestReady = (desiredReady: boolean) => {
    if (!syncOptions || readyAttemptRef.current || leftRoom) return;
    const participantId = syncOptions.participantId;
    if(mountedControl){
      const current=mountedControl.verifiedForRender();
      const unavailable="Chưa xác nhận READY. Chờ đồng bộ phòng; nếu có biên nhận cũ, hãy kiểm tra trước khi gửi lại.";
      if(!current||current.role!=="guest"||current.actorId!==participantId
        ||current.snapshot!==roomRef.current||current.snapshot.status!=="waiting"){
        setReadyFailure({desiredReady,message:unavailable});return;
      }
      const attempt={};readyAttemptRef.current=attempt;
      setReadyIntentPending(true);setReadyFailure(null);
      void mountedControl.control({action:"ready",expectedRevision:current.snapshot.revision,participantId,ready:desiredReady})
        .then(snapshot=>{
          if(readyAttemptRef.current!==attempt)return;
          if(snapshot)setSyncDetail("Ready state synced.");
          else setReadyFailure({desiredReady,message:unavailable});
        }).catch(()=>{
          if(readyAttemptRef.current===attempt)setReadyFailure({desiredReady,message:unavailable});
        }).finally(()=>{
          if(readyAttemptRef.current!==attempt)return;
          readyAttemptRef.current=null;setReadyIntentPending(false);
        });return;
    }
    const local = roomRef.current.participants.find(p => p.participantId === participantId);
    if (!local || local.kind !== "human" || local.role !== "guest" || roomRef.current.status !== "waiting") return;
    const attempt = {};
    readyAttemptRef.current = attempt;
    setReadyIntentPending(true);
    setReadyFailure(null);
    void retryReadyCas({
      participantId, desiredReady, hostParticipantId: roomRef.current.hostParticipantId,
      readCurrent: () => roomRef.current,
      cancelled: () => readyAttemptRef.current !== attempt,
      refreshCanonical: async timeoutMs => {
        const snapshot = await fetchRoomSnapshot(syncOptions.roomId, timeoutMs);
        if (readyAttemptRef.current === attempt) adoptServerSnapshot(snapshot);
        return snapshot;
      },
      mutate: (current, timeoutMs) => runServerMutation({
        action: "ready", expectedRevision: current.revision, participantId, ready: desiredReady,
      }, undefined, timeoutMs),
    }).then(result => {
      if (readyAttemptRef.current !== attempt) return;
      if (result) setSyncDetail("Ready state synced.");
      else setActionNotice("Phòng hoặc quyền Host đã thay đổi. Kiểm tra trạng thái trước khi READY lại.");
    }).catch(error => {
      if (readyAttemptRef.current !== attempt) return;
      setReadyFailure({ desiredReady, message: error instanceof Error ? error.message : "Ready update failed." });
    }).finally(() => {
      if (readyAttemptRef.current !== attempt) return;
      readyAttemptRef.current = null;
      setReadyIntentPending(false);
    });
  };

  const toggleReady = () => {
    if (viewer.kind !== "human" || viewer.role !== "guest" || readyAttemptRef.current || reviewedReadyProbeRef.current) return;
    if (viewer.readyState !== "ready") {
      const activated = activateGameplayAudioFromGesture();
      if (mountedControl && suppressLegacyAudioWarmup && syncOptions) {
        const context = gameplayAudioContextRef.current;
        if (!activated || !context) return;
        const attempt = {};
        const clickedRoom = roomRef.current;
        reviewedReadyProbeRef.current = attempt;
        setReadyIntentPending(true);
        const current = () => reviewedReadyProbeRef.current === attempt && context === gameplayAudioContextRef.current
          && audioScheduleMountedRef.current && clickedRoom.status === "waiting"
          && sameReviewedRoomSnapshot(clickedRoom, roomRef.current)
          && mountedControl.verifiedForRender()?.snapshot === roomRef.current;
        void verifyReviewedAudioGestureClock(context, current).then(() => {
          if (!current()) {
            if (reviewedReadyProbeRef.current === attempt) setGameplayHandoffError("Phòng đã thay đổi. Hãy bấm Sẵn sàng lại.");
            return;
          }
          if (reviewedClockFailureRef.current === context) reviewedClockFailureRef.current = null;
          reviewedReadyProbeRef.current = null;
          setReadyIntentPending(false);
          requestReady(true);
        }).catch(error => {
          if (current()) {
            reviewedClockFailureRef.current = context;
            reviewedPrimeRef.current?.stop();
            reviewedPrimeRef.current = null;
            setGameplayHandoffError(error instanceof Error ? error.message : "Reviewed audio clock unavailable.");
          }
        }).finally(() => {
          if (reviewedReadyProbeRef.current === attempt) {
            reviewedReadyProbeRef.current = null;
            setReadyIntentPending(false);
          }
        });
        return;
      }
    }
    if (syncOptions) {
      if (viewer.participantId !== syncOptions.participantId) return;
      requestReady(viewer.readyState !== "ready");
      return;
    }
    setRoom(current => setGuestReady(current, viewer.participantId, viewer.readyState !== "ready"));
  };

  // Liveness is server-owned metadata, independent of RoomState/CAS. Every
  // visible human member reports presence while WAITING. A Guest may request
  // recovery, but only the server may transfer Host after 75s without a
  // Host heartbeat; a single iOS background pause must not move authority.
  useEffect(() => {
    if (mountedControl||!initialSync?.entryFlow || !syncOptions
      || room.status !== "waiting" || leftRoom || leaveIntentPending) return;
    let disposed = false;
    let busy = false;
    const checkMember = async () => {
      if (disposed || busy || entryRemovedRef.current || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const memberResponse = await fetch("/api/multiplayer/room", {
          method: "POST", cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "heartbeat", roomId: syncOptions.roomId,
            actorParticipantId: syncOptions.participantId,
          }),
        });
        const memberData = await memberResponse.json() as {
          ok: boolean; active?: boolean;
        };
        // The presence RPC is WAITING-only: inactive may mean the server
        // advanced to PRELOADING while this tab missed its Realtime hint.
        // A failed heartbeat is not proof that membership was removed.
        if (disposed || entryRemovedRef.current || !memberResponse.ok || !memberData.ok) return;
        // Host must also reconcile while its heartbeat remains active:
        // missing a JOIN/READY revision hint otherwise leaves START gated by
        // a stale local roster indefinitely until a foreground reconnect.
        // Liveness is advisory; RoomState revision remains authoritative.

        // Reconcile from canonical authority before interpreting an inactive
        // lease as removal or attempting waiting-only Host recovery.
        const latest = await fetchRoomSnapshot(syncOptions.roomId);
        if (disposed || entryRemovedRef.current || latest.revision < roomRef.current.revision) return;
        if (await observeEntryGuestRead(syncOptions, latest, () => !disposed) || disposed || entryRemovedRef.current
          || latest.revision < roomRef.current.revision) return;
        if (latest.revision > roomRef.current.revision) adoptServerSnapshot(latest);
        if (!latest.participants.some(item => item.participantId === syncOptions.participantId)) {
          setSyncDetail("Bạn không còn trong phòng đang chờ.");
          return;
        }
        if (!memberData.active || latest.status !== "waiting"
          || latest.hostParticipantId === syncOptions.participantId) return;

        const response = await fetch("/api/multiplayer/room", {
          method: "POST", cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "recover-host",
            roomId: syncOptions.roomId,
            expectedRevision: latest.revision,
            actorParticipantId: syncOptions.participantId,
          }),
        });
        const result = await response.json() as {
          ok: boolean; conflict?: boolean; transferred?: boolean;
          snapshot?: RoomState | null;
        };
        if (disposed || !response.ok || !result.ok) return;
        if (result.snapshot && isCanonicalRoomSnapshot(result.snapshot)
          && result.snapshot.revision >= roomRef.current.revision) {
          adoptServerSnapshot(result.snapshot);
          if (result.transferred && transportRef.current?.status === "connected") {
            void transportRef.current.send({
              kind: "room-revision", roomRevision: result.snapshot.revision,
              reason: "participant",
            }).catch(() => undefined);
          }
        }
      } catch {
        // A transient offline browser must not self-elect a Host or modify
        // the match epoch. Retrying the next heartbeat is sufficient.
      } finally {
        busy = false;
      }
    };
    void checkMember();
    const interval = window.setInterval(() => { void checkMember(); }, 20_000);
    document.addEventListener("visibilitychange", checkMember);
    window.addEventListener("pageshow", checkMember);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", checkMember);
      window.removeEventListener("pageshow", checkMember);
    };
  }, [
    initialSync?.entryFlow, syncOptions?.roomId, syncOptions?.participantId,
    room.status, leftRoom, leaveIntentPending,
  ]);

  const leaveRoom = () => {
    if(mountedControl){
      const visible=()=>document.visibilityState==="visible"&&navigator.onLine!==false;
      if(entryRemovedRef.current||entryManualLeaveRef.current||leaveIntentPending||leftRoom||resultsReadOnly||!visible())return;
      const before=mountedControl.current();
      if(!before||before.snapshot.status!=="waiting"||before.snapshot.matchStart!==null)return;
      if(!window.confirm("Bạn có muốn rời phòng?")||!visible())return;
      const after=mountedControl.current();
      if(!after||after.snapshot!==before.snapshot||after.actorId!==before.actorId||after.role!==before.role)return;
      const finish=onMountedWaitingLeaveConfirmed?.(mountedControl);
      if(onMountedWaitingLeaveConfirmed&&!finish)return;
      entryManualLeaveRef.current=true;
      void mountedControl.leave().then(accepted=>finish?.(accepted),()=>finish?.(false))
        .finally(()=>{entryManualLeaveRef.current=false;});
      return;
    }
    if (entryRemovedRef.current || leaveIntentPending || leftRoom) return;

    if (syncOptions) {
      if (room.hostParticipantId === syncOptions.participantId) {
        // The QA fixture has no role transfer. MVP hands the room to the
        // earliest joined human Guest, or closes it if nobody remains.
        if (!initialSync?.entryFlow || room.status !== "waiting") {
          setSyncDetail("Đang trong trận hoặc phòng QA: không thể đóng phòng tại đây.");
          return;
        }
        if (!window.confirm("Rời phòng? Quyền Host sẽ chuyển cho Guest vào sớm nhất; phòng chỉ đóng nếu không còn Guest.")) return;
        setLeaveIntentPending(true);
        void (async () => {
          let expectedRevision = roomRef.current.revision;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const response = await fetch("/api/multiplayer/room", {
              method: "POST",
              cache: "no-store",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "host-leave",
                roomId: syncOptions.roomId,
                expectedRevision,
                actorParticipantId: syncOptions.participantId,
              }),
            });
            if (response.status === 404) {
              window.location.assign("/rooms");
              return;
            }
            const data = await response.json() as {
              ok: boolean; closed?: boolean; transferred?: boolean;
              conflict?: boolean; reason?: string;
              snapshot?: RoomState | null; error?: string;
            };
            if (!response.ok || !data.ok) {
              throw new Error(data.error ?? "Không thể đóng phòng.");
            }
            if (data.closed || data.transferred) {
              if (data.transferred && data.snapshot
                && transportRef.current?.status === "connected") {
                try {
                  await transportRef.current.send({
                    kind: "room-revision",
                    roomRevision: data.snapshot.revision,
                    reason: "participant",
                  });
                } catch {
                  // Server CAS already succeeded; Guest foreground refresh
                  // and periodic member polling will recover the new Host.
                }
              }
              setLeftRoom(true);
              transportRef.current?.disconnect();
              window.location.assign("/rooms");
              return;
            }
            if (!data.conflict || !data.snapshot
              || !isCanonicalRoomSnapshot(data.snapshot)
              || data.snapshot.status !== "waiting") {
              throw new Error("Phòng đã bắt đầu hoặc không thể đóng.");
            }
            expectedRevision = data.snapshot.revision;
            adoptServerSnapshot(data.snapshot);
          }
          throw new Error("Phòng vừa thay đổi. Vui lòng thử Rời phòng lại.");
        })().catch(error => {
          setSyncDetail(error instanceof Error ? error.message : "Không thể đóng phòng.");
        }).finally(() => {
          setLeaveIntentPending(false);
        });
        return;
      }
      if (room.hostParticipantId === syncOptions.participantId) return;

      const localParticipant = room.participants.find(
        item => item.participantId === syncOptions.participantId,
      );
      if (!localParticipant) {
        entryManualLeaveRef.current = true;
        setLeftRoom(true);
        setSyncDetail("Guest already left the room.");
        if (initialSync?.entryFlow) window.location.assign("/rooms");
        return;
      }

      entryManualLeaveRef.current = true;
      setLeaveIntentPending(true);
      void runServerMutation({
        action: "leave",
        expectedRevision: room.revision,
        participantId: syncOptions.participantId,
      }, "Guest left the room.").then(result => {
        if (result.conflict) throw new Error("Phòng vừa thay đổi. Hãy thử rời phòng lại.");
        setLeftRoom(true);
        setReadyIntentPending(false);
        setPresentParticipantIds(current =>
          current.filter(participantId => participantId !== syncOptions.participantId)
        );
        setSelectedParticipantId(room.hostParticipantId);
        setPanel(null);
        transportRef.current?.disconnect();
        setSyncStatus("disconnected");
        setSyncDetail("Bạn đã rời phòng.");
        if (initialSync?.entryFlow) window.location.assign("/rooms");
      }).catch(error => {
        setSyncDetail(error instanceof Error ? error.message : "Leave room failed.");
      }).finally(() => {
        entryManualLeaveRef.current = false;
        setLeaveIntentPending(false);
      });
      return;
    }

    if (viewer.kind === "human" && viewer.role === "guest") {
      setRoom(current => removeParticipant(current, viewer.participantId));
      setLeftRoom(true);
      setSelectedParticipantId(room.hostParticipantId);
      setPanel(null);
    }
  };

  const freezeMatchForStart = () => {
    if ((mountedControl&&!mountedControl.persistentRequested())||!hostView || startIntentPending || startGestureAttemptRef.current || frozenMatchManifest) return;
    const liveGate=assessStartGate(roomRef.current);
    if(!liveGate.allowed){
      if(mountedControl){setSyncDetail(liveGate.reason);updateStartAvailability(value=>value+1);}
      return;
    }
    // Preserve the original live guard as defense in depth; no audio unlock
    // or mutation while the mounted authority is temporarily unavailable.
    if (syncOptions && (mountedControl?!mountedControl.current():canonicalSyncRef.current?.key !== syncKey
      || canonicalSyncRef.current?.state !== "verified" || transportRef.current?.status !== "connected")) {
      if(mountedControl){setSyncDetail(startWaitAuthority);updateStartAvailability(value=>value+1);}
      return;
    }
    reviewedWaitingAudio.pause();
    const audioActivated = activateGameplayAudioFromGesture();
    const startAudioContext = gameplayAudioContextRef.current;
    if (mountedControl && suppressLegacyAudioWarmup && (!audioActivated || !startAudioContext)) return;
    if (!room.selectedSongId) {
      setSyncDetail("A selected song is required before Start.");
      return;
    }

    launchObservationRef.current = { sessionKey: null, atMs: performance.now(), origin: "host-start" };
    recordC3StartCheckpoint("start-intent");
    const gestureAttempt = mountedControl && suppressLegacyAudioWarmup && startAudioContext ? Symbol("reviewed-start") : null;
    if (gestureAttempt) {
      startGestureAttemptRef.current = gestureAttempt;
      setStartGestureProofPending(true);
    }
    setStartIntentPending(true);
    setSyncDetail("Freezing authoritative room into MatchManifest…");

    const clickedRoom = roomRef.current;
    void (async () => {
      if (!clickedRoom.selectedSongId) throw new Error("Selected song is required.");
      if (mountedControl && suppressLegacyAudioWarmup && startAudioContext && gestureAttempt) {
        const current = () => startGestureAttemptRef.current === gestureAttempt
          && audioScheduleMountedRef.current && clickedRoom.status === "waiting"
          && sameReviewedRoomSnapshot(clickedRoom, roomRef.current) && startAudioContext === gameplayAudioContextRef.current
          && mountedControl.verifiedForRender()?.snapshot === roomRef.current;
        try {
          await verifyReviewedAudioGestureClock(startAudioContext, current);
          if (!current()) return;
          if (reviewedClockFailureRef.current === startAudioContext) reviewedClockFailureRef.current = null;
          const releaseStartedAt = performance.now();
          let released = false, releaseInterrupted = false;
          // The transport's proof observer is already disposed. Latch any
          // visibility/audio state transition until the visual commit resolves.
          const onReleaseInterrupted = () => {
            releaseInterrupted = true;
            const pending = startVisualCommitRef.current;
            if (pending?.attempt === gestureAttempt) {
              startVisualCommitRef.current = null;
              pending.resolve(false);
            }
          };
          document.addEventListener("visibilitychange", onReleaseInterrupted);
          startAudioContext.addEventListener("statechange", onReleaseInterrupted);
          try {
            if (document.visibilityState !== "visible" || startAudioContext.state !== "running") onReleaseInterrupted();
            if (!releaseInterrupted) released = await new Promise<boolean>(resolve => {
              startVisualCommitRef.current = { attempt: gestureAttempt, resolve };
              setStartGestureProofPending(false);
            });
          } finally {
            document.removeEventListener("visibilitychange", onReleaseInterrupted);
            startAudioContext.removeEventListener("statechange", onReleaseInterrupted);
          }
          if (QA_PINNED_RELEASE_WARMUP) {
            try { console.info("[qa-reviewed-start-visual-release] " + JSON.stringify({
              committed: released, interrupted: releaseInterrupted, elapsedMs: Math.round(performance.now() - releaseStartedAt),
              scopeCurrent: current(),
            })); } catch {}
          }
          if (!current()) return;
          if (releaseInterrupted || document.visibilityState !== "visible" || startAudioContext.state !== "running") {
            throw new Error("Reviewed audio was interrupted during visual release.");
          }
          if (!released) return;
        }
        catch (error) {
          if (current()) {
            reviewedClockFailureRef.current = startAudioContext;
            reviewedPrimeRef.current?.stop();
            reviewedPrimeRef.current = null;
            setGameplayHandoffError(error instanceof Error ? error.message : "Reviewed audio clock unavailable.");
          }
          return; // No START issued; avoid a needless canonical mutation recovery.

        }
      }
      recordC3StartCheckpoint("start-canonical-fetch");
      recordC3StartCheckpoint("start-animation-metadata-fetch");
      // Both reads are fresh. Resolve metadata for the exact clicked revision
      // concurrently with the canonical GET, then reject any revision change.
      const [latest, content] = await Promise.all([
        syncOptions ? (mountedControl?mountedControl.refreshStage().then(snapshot=>{if(!snapshot)throw Error("Mounted START phase not verified.");return snapshot;}):fetchStartCanonicalSnapshot(syncOptions.roomId)).then(snapshot => {
          recordC3StartCheckpoint("start-canonical-read-complete");
          return snapshot;
        }) : Promise.resolve(clickedRoom),
        prepareLobbyMatchFreezeInput({
          roomId: clickedRoom.roomId,
          roomRevision: clickedRoom.revision,
          songId: clickedRoom.selectedSongId,
          serverOwnsSeed: Boolean(syncOptions),
          containsM3: clickedRoom.participants.some(item => isM3CatalogAvatar(item.avatar)),
        }).then(result => {
          recordC3StartCheckpoint("start-metadata-resolved");
          return result;
        }),
      ]);

      if (latest.roomId !== clickedRoom.roomId || latest.revision !== clickedRoom.revision
        || latest.revision !== roomRef.current.revision) {
        if (syncOptions) adoptServerSnapshot(latest);
        throw new Error("Room changed before Start. State refreshed; press Start again.");
      }

      recordC3StartCheckpoint("start-canonical-confirmed");
      const gate = roomContainsNonPlayableCharacter(latest.participants.map(item => item.avatar))
        ? { allowed: false, reason: "Nhân vật hoặc trang phục chưa hợp lệ để bắt đầu." }
        : canStartRoom(latest);
      if (!gate.allowed) {
        throw new Error(`Room cannot start: ${gate.reason}.`);
      }
      if (!latest.selectedSongId) throw new Error("Selected song is required.");

      // No redundant second GET: the START route itself reads the current
      // canonical row, asserts expectedRevision, validates Host/Ready/manifest
      // and performs atomic CAS. Unobserved changes MUST conflict there.
      // No mutation retry or START replay on a conflict.
      const finalSnapshot = latest;

      const actorParticipantId = syncOptions?.participantId ?? viewer.participantId;
      const manifest = freezeLobbyMatch(
        finalSnapshot,
        actorParticipantId,
        content,
      );
      const startRevision = (finalSnapshot.matchStart?.startRevision ?? 0) + 1;

      if (syncOptions) {
        recordC3StartCheckpoint("start-preload-cas-request");
        const result = await runServerMutation({
          action: "start-preload",
          expectedRevision: finalSnapshot.revision,
          actorParticipantId,
          startRevision,
          manifest,
        });
        if (result.conflict || !result.snapshot.matchStart) {
          throw new Error("Room changed before preload handoff. State refreshed; press Start again.");
        }
        const session = restoreRoomMatchStartSession(result.snapshot.matchStart);
        recordC3StartCheckpoint("start-preloading-confirmed");
        setFrozenMatchManifest(session.manifest);
        setSyncDetail(
          `PRELOADING · ${session.matchId} · room r${session.roomRevision} · start r${session.startRevision}.`,
        );
        return;
      }

      const transition = beginLobbyPreload(
        finalSnapshot,
        actorParticipantId,
        manifest,
        startRevision,
      );
      roomRef.current = transition.room;
      setRoom(transition.room);
      setFrozenMatchManifest(transition.session.manifest);
      setSyncDetail(
        `PRELOADING · ${transition.session.matchId} · room r${transition.session.roomRevision} · start r${transition.session.startRevision}.`,
      );
    })().catch(error => {
      recordC3StartCheckpoint("start-error");
      if (launchObservationRef.current?.sessionKey === null) launchObservationRef.current = null;
      setFrozenMatchManifest(null);
      const reason = error instanceof Error ? error.message : "Match freeze failed.";
      if (syncKey) setCanonicalHealth({
        key: syncKey, state: "checking",
        message: "Đang xác minh lại phòng sau START thất bại…",
      });
      setSyncDetail(reason);
      // A rejected START does not imply a broken Waiting Room. Re-read the
      // canonical room automatically; do not replay START or recreate actors.
      if (roomRef.current.status === "waiting") void recoverRoomSyncRef.current?.();
    }).finally(() => {
      if (gestureAttempt && startGestureAttemptRef.current === gestureAttempt) {
        startGestureAttemptRef.current = null;
        setStartGestureProofPending(false);
      }
      setStartIntentPending(false);
    });
  };

  const changeModeQa = () => {
    if (frozenMatchManifest||room.modeId===BOSS_ROOM_MODE) return;
    const nextMode = room.modeId === "solo-easy-battle" ? "team-easy" : "solo-easy-battle";
    if (syncOptions) {
      void runServerMutation({
        action: "mode",
        expectedRevision: room.revision,
        actorParticipantId: room.hostParticipantId,
        modeId: nextMode,
      }, "Mode synced; human guest Ready reset.").catch(error => {
        setSyncDetail(error instanceof Error ? error.message : "Mode update failed.");
      });
      return;
    }
    setRoom(current => changeMode(current, current.hostParticipantId, nextMode));
  };

  const previousStagePage = () => {
    if (viewMode === "close" || viewMode === "wide") {
      const currentIndex = Math.max(0, orderedParticipants.findIndex(item => item.participantId === selectedParticipantId));
      const leftIndex = (currentIndex + 1) % orderedParticipants.length;
      setSelectedParticipantId(orderedParticipants[leftIndex]?.participantId ?? null);
      return;
    }
    setStagePage(current => (current - 1 + stagePageCount) % stagePageCount);
  };

  const nextStagePage = () => {
    if (viewMode === "close" || viewMode === "wide") {
      const currentIndex = Math.max(0, orderedParticipants.findIndex(item => item.participantId === selectedParticipantId));
      const rightIndex = (currentIndex - 1 + orderedParticipants.length) % orderedParticipants.length;
      setSelectedParticipantId(orderedParticipants[rightIndex]?.participantId ?? null);
      return;
    }
    setStagePage(current => (current + 1) % stagePageCount);
  };

  const selectParticipant = (participant: RoomParticipant) => {
    setSelectedParticipantId(participant.participantId);
    setPanel("player");
    setActionNotice(null);
  };

  const refreshSongAuthority = async (roomId: string) => {
    if(mountedControl){const current=mountedControl.current();return !!current&&current.snapshot.roomId===roomId;}
    setSongNeedsRefresh(true);
    try {
      const current = await fetchRoomSnapshot(roomId);
      if (current.revision < roomRef.current.revision) return false;
      adoptServerSnapshot(current);
      setSongNeedsRefresh(false);
      return true;
    } catch {
      return false;
    }
  };

  const canSelectGoldenSong = Boolean(syncOptions) && hostView && room.status === "waiting" && !songNeedsRefresh
    && canonicalVerified && browserOnline
    && !frozenMatchManifest && !startIntentPending && !leaveIntentPending && !leftRoom;

  const openSongPicker = () => {
    if (!hostView || frozenMatchManifest || songPendingRef.current) return;
    if (!goldenEntry) setSongDraft(room.selectedSongId ?? "aloha");
    setSongFeedback(null);
    setSongSearch("");
    setPanel("song");
    if (goldenEntry && songNeedsRefresh) {
      setSongFeedback("Đang kiểm tra lại bài đang chọn…");
      void refreshSongAuthority(room.roomId).then(verified => {
        setSongFeedback(verified ? null : "Chưa xác minh được phòng. Đóng và mở lại để kiểm tra.");
      });
    }
  };

  // Keep keyboard focus in the drawer when a pending row becomes disabled.
  useEffect(() => {
    if (goldenEntry && panel === "song" && !songPending && songFeedback
      && document.activeElement === songStatusRef.current) {
      songCloseRef.current?.focus({ preventScroll: true });
    }
  }, [goldenEntry, panel, songPending, songFeedback]);

  const selectGoldenSong = async (songId: string, trigger: HTMLButtonElement) => {
    const current = roomRef.current;
    const mountedOwn = mountedControl?.current();
    const songAuthority = mountedControl
      ? mountedOwn?.snapshot === current && mountedOwn.role === "host" && mountedOwn.actorId === syncOptions?.participantId
      : canonicalSyncRef.current?.key === syncKey && canonicalSyncRef.current?.state === "verified" && transportRef.current?.status === "connected";
    if (!goldenEntry || !canSelectGoldenSong || !syncOptions || songPendingRef.current
      || navigator.onLine === false || !songAuthority
      || current.status !== "waiting" || current.matchStart || current.roomId !== syncOptions.roomId
      || current.hostParticipantId !== syncOptions.participantId || !SONGS.some(song => song.id === songId && song.playable)
      || (current.modeId===BOSS_ROOM_MODE&&!isReviewedBossSong(songId))) return;

    if (songId === current.selectedSongId) {
      setPanel(active => active === "song" ? null : active);
      return;
    }

    // Reserve synchronously: two taps in the same render must not send two writes.
    songPendingRef.current = true;
    if (document.activeElement === trigger) songStatusRef.current?.focus({ preventScroll: true });
    setSongPending(true);
    setSongFeedback(null);
    try {
      const result = await runServerMutation({
        action: "song",
        expectedRevision: current.revision,
        actorParticipantId: current.hostParticipantId,
        songId,
      }, "Giữ nguyên trạng thái sẵn sàng.");
      if (result.conflict || (mountedControl ? result.snapshot.selectedSongId : roomRef.current.selectedSongId) !== songId) {
        setSongFeedback("Phòng vừa thay đổi. Kiểm tra lại bài đang chọn.");
        return;
      }
      setPanel(active => active === "song" ? null : active);
    } catch {
      // A lost reply is not a denial. Reconcile once, never resend this action.
      const verified = await refreshSongAuthority(current.roomId);
      setSongFeedback(verified
        ? "Không nhận được xác nhận đổi bài. Đã kiểm tra lại bài đang chọn."
        : "Chưa xác minh được phòng. Đóng và mở lại để kiểm tra.");
    } finally {
      songPendingRef.current = false;
      setSongPending(false);
    }
  };

  const confirmSong = () => {
    const song = SONGS.find(item => item.id === songDraft);
    if (!hostView || frozenMatchManifest || !song?.playable || (room.modeId===BOSS_ROOM_MODE&&!isReviewedBossSong(song.id))) return;

    if (syncOptions) {
      void runServerMutation({
        action: "song",
        expectedRevision: room.revision,
        actorParticipantId: room.hostParticipantId,
        songId: song.id,
      }, "Giữ nguyên trạng thái sẵn sàng.").then(() => {
        setPanel(null);
      }).catch(error => {
        setSyncDetail(error instanceof Error ? error.message : "Song update failed.");
      });
      return;
    }

    setRoom(current => changeSong(current, current.hostParticipantId, song.id));
    setPanel(null);
  };

  const stageLocked = !hostView || Boolean(frozenMatchManifest) || room.status !== "waiting"
    || startIntentPending || leaveIntentPending || leftRoom;
  const legacyStage = LEGACY_STAGES.find(stage => stage.id === room.selectedStageId);

  const openStagePicker = () => {
    if (stageLocked || stagePendingRef.current) return;
    if (!goldenEntry) setStageDraft(room.selectedStageId);
    setStageFeedback(null);
    setPanel("stage");
  };

  const closePicker = () => {
    if ((panel === "stage" && stagePendingRef.current) || (panel === "song" && songPendingRef.current)) return;
    setPanel(null);
  };

  const selectStage = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const stageId = event.currentTarget.value;
    const current = roomRef.current;
    if (!syncOptions || stageLocked || stagePendingRef.current || current.status !== "waiting"
      || current.hostParticipantId !== syncOptions.participantId || current.roomId !== syncOptions.roomId
      || !STAGES.some(stage => stage.id === stageId)) return;

    if (stageId === current.selectedStageId) {
      setPanel(null);
      return;
    }

    // Serialize taps before React commits disabled controls. Never retry a lost CAS.
    stagePendingRef.current = true;
    setStagePending(true);
    setStageFeedback(null);
    try {
      const result = await runServerMutation({
        action: "stage",
        expectedRevision: current.revision,
        actorParticipantId: current.hostParticipantId,
        stageId,
      }, "Stage synced; human guest Ready reset.");
      // runServerMutation applies a canonical conflict snapshot without throwing.
      if (result.conflict || roomRef.current.selectedStageId !== stageId) {
        setStageFeedback("Phòng vừa thay đổi. Kiểm tra lại sân khấu đang chọn.");
        return;
      }
      setPanel(active => active === "stage" ? null : active);
    } catch (error) {
      setSyncDetail(error instanceof Error ? error.message : "Stage update failed.");
      setStageFeedback("Không thể xác nhận sân khấu. Vui lòng kiểm tra lại.");
    } finally {
      stagePendingRef.current = false;
      setStagePending(false);
    }
  };

  const confirmStage = () => {
    if (!hostView || frozenMatchManifest) return;

    if (syncOptions) {
      void runServerMutation({
        action: "stage",
        expectedRevision: room.revision,
        actorParticipantId: room.hostParticipantId,
        stageId: stageDraft,
      }, "Stage synced; human guest Ready reset.").then(() => {
        setPanel(null);
      }).catch(error => {
        setSyncDetail(error instanceof Error ? error.message : "Stage update failed.");
      });
      return;
    }

    setRoom(current => changeStage(current, current.hostParticipantId, stageDraft));
    setPanel(null);
  };

  const transferHostToSelectedParticipant = () => {
    if(mountedControl)return; // no legacy host-transfer on mounted owner
    // Only the current canonical Host may transfer in an unfrozen
    // waiting room. QA fixtures cannot produce a real host transfer.
    if (!syncOptions || !initialSync?.entryFlow || !hostView
      || manualHostTransferPending || leaveIntentPending
      || room.status !== "waiting" || frozenMatchManifest
      || !selectedParticipant || selectedParticipant.kind !== "human"
      || selectedParticipant.role !== "guest"
      || selectedParticipant.participantId === room.hostParticipantId) return;

    const targetParticipantId = selectedParticipant.participantId;
    const targetName = selectedParticipant.displayName;
    if (!window.confirm(
      `Chuyển quyền Host cho ${targetName}? Bạn sẽ trở thành Guest, vẫn ở trong phòng. Tất cả Guest cần READY lại.`,
    )) return;

    setManualHostTransferPending(true);
    setActionNotice(null);
    void (async () => {
      // Re-read authority after the confirmation dialog. A member can leave,
      // a Host can change, or a match can freeze during the user gesture.
      const latest = await fetchRoomSnapshot(syncOptions.roomId);
      if (latest.revision > roomRef.current.revision) adoptServerSnapshot(latest);
      if (latest.status !== "waiting" || (latest.matchStart ?? null) !== null
        || latest.hostParticipantId !== syncOptions.participantId
        || !latest.participants.some(member =>
          member.participantId === targetParticipantId
          && member.kind === "human" && member.role === "guest"
        )) {
        throw new Error("Phòng hoặc Guest đã thay đổi. Hãy chọn lại người nhận Host.");
      }
      const result = await runServerMutation({
        action: "transfer-host",
        expectedRevision: latest.revision,
        actorParticipantId: syncOptions.participantId,
        targetParticipantId,
      }, `Đã chuyển quyền Host cho ${targetName}. Bạn vẫn ở trong phòng.`);
      if (result.conflict) throw new Error("RoomState vừa thay đổi; vui lòng thử lại.");
      if (result.snapshot.hostParticipantId !== targetParticipantId
        || result.snapshot.participants.some(member =>
          member.participantId === syncOptions.participantId
          && member.role !== "guest"
        )) {
        throw new Error("Chuyển Host chưa được server xác nhận.");
      }
      setSelectedParticipantId(targetParticipantId);
      setPanel(null);
      setViewMode("center");
      setStagePage(0);
    })().catch(error => {
      setActionNotice(error instanceof Error ? error.message : "Không thể chuyển Host.");
    }).finally(() => {
      setManualHostTransferPending(false);
    });
  };

  const kickSelectedParticipant = async () => {
    if (!kickAvailable || kickHardLocked || kickPendingRef.current || !selectedParticipant) return;
    const clickedRoom = roomRef.current;
    const actorParticipantId = kickActorId;
    const kickedId = selectedParticipant.participantId;
    const intent = kickIntentKey(room, actorParticipantId, kickedId);
    if (!intent) return;

    // Read the live context again after the dialog and canonical GET. A stale
    // confirm cannot silently migrate to another selection, identity or revision.
    const sameWritableContext = () => {
      const live = kickContextRef.current;
      return !entryRemovedRef.current && !entryManualLeaveRef.current && !live.hardLocked && live.panel === "player" && live.syncKey === syncKey
        && live.actorId === actorParticipantId && live.targetId === kickedId
        && !songPendingRef.current && !stagePendingRef.current && !readyAttemptRef.current
        && !preloadExitInFlightRef.current
        && (mountedControl?Boolean(mountedControl.current()):(!syncOptions || (navigator.onLine !== false && transportRef.current?.status === "connected")));
    };
    const stillWritable = () => sameWritableContext()
      && (mountedControl?Boolean(mountedControl.current()):(!syncOptions || (!activeRoomRecoveryRef.current
        && canonicalSyncRef.current?.key === syncKey && canonicalSyncRef.current?.state === "verified")));
    // Focus changes around the native confirmation can start the existing
    // canonical recovery. Await it, never launch/retry a recovery from Kick.
    let recoveryWaitRemainingMs = 8000;
    const awaitExistingVerification = async () => {
      if (stillWritable()) return true;
      if (!syncOptions || !sameWritableContext() || canonicalSyncRef.current?.key !== syncKey
        || canonicalSyncRef.current?.state !== "checking" || recoveryWaitRemainingMs <= 0) return false;
      const active = activeRoomRecoveryRef.current;
      if (!active || active.key !== syncKey) return false;
      const began = performance.now();
      let timer: number | undefined;
      try {
        const finished = await Promise.race([
          active.promise.then(() => true),
          new Promise<false>(resolve => { timer = window.setTimeout(() => resolve(false), recoveryWaitRemainingMs); }),
        ]);
        return finished && performance.now() - began <= recoveryWaitRemainingMs && stillWritable();
      } finally {
        if (timer !== undefined) window.clearTimeout(timer);
        recoveryWaitRemainingMs = Math.max(0, recoveryWaitRemainingMs - (performance.now() - began));
      }
    };
    const resetSelection = () => {
      // Do not dismiss a different player panel opened while the request was pending.
      const live = kickContextRef.current;
      if (live.panel !== "player" || live.targetId !== kickedId || live.syncKey !== syncKey
        || live.actorId !== actorParticipantId) return;
      setSelectedParticipantId(actorParticipantId);
      setPanel(null);
      setViewMode("center");
      setStagePage(0);
    };

    kickPendingRef.current = true;
    setKickPending(true);
    try {
      if ((!stillWritable() && !(await awaitExistingVerification())) || !stillWritable()
        || kickIntentKey(clickedRoom, actorParticipantId, kickedId) !== intent
        || kickIntentKey(roomRef.current, actorParticipantId, kickedId) !== intent) return;
      if (!window.confirm(`Kick khỏi phòng: ${selectedParticipant.displayName}?`)) return;
      setActionNotice(null);
      if ((!stillWritable() && !(await awaitExistingVerification())) || !stillWritable()
        || kickIntentKey(roomRef.current, actorParticipantId, kickedId) !== intent) {
        throw new Error("Phòng đã thay đổi. Hãy chọn và xác nhận lại người chơi.");
      }
      if (!syncOptions) {
        // Preserve the standalone local-QA room, without any server mutation.
        const next = removeParticipant(roomRef.current, kickedId);
        roomRef.current = next;
        setRoom(next);
        resetSelection();
        return;
      }

      const latest = mountedControl?.current()?.snapshot ?? (mountedControl?null:await fetchRoomSnapshot(syncOptions.roomId));
      if(!latest)throw new Error("Phiên phòng chưa được xác minh.");
      if (!mountedControl&&kickContextRef.current.syncKey === syncKey && latest.roomId === syncOptions.roomId
        && latest.revision > roomRef.current.revision) adoptServerSnapshot(latest);
      if ((!stillWritable() && !(await awaitExistingVerification())) || !stillWritable()
        || kickIntentKey(latest, actorParticipantId, kickedId) !== intent
        || kickIntentKey(roomRef.current, actorParticipantId, kickedId) !== intent) {
        throw new Error("Phòng đã thay đổi. Hãy chọn và xác nhận lại người chơi.");
      }
      // Server CAS rejects changes between the canonical GET and this one POST.
      const result = await runServerMutation({
        action: "kick",
        expectedRevision: latest.revision,
        actorParticipantId: syncOptions.participantId,
        participantId: kickedId,
      });
      if (result.conflict || result.snapshot.roomId !== latest.roomId
        || result.snapshot.revision !== latest.revision + 1
        || result.snapshot.participants.some(member => member.participantId === kickedId)) {
        throw new Error("Chưa xác nhận được Kick. Hãy kiểm tra lại phòng.");
      }
      if (kickContextRef.current.syncKey !== syncKey || kickContextRef.current.actorId !== actorParticipantId
        || roomRef.current.roomId !== latest.roomId || roomRef.current.hostParticipantId !== actorParticipantId
        || roomRef.current.participants.some(member => member.participantId === kickedId)) {
        throw new Error("Phòng đã thay đổi sau Kick. Hãy kiểm tra lại phòng.");
      }
      setSyncDetail(`Đã kick ${selectedParticipant.displayName} khỏi phòng.`);
      resetSelection();
    } catch (error) {
      setActionNotice(error instanceof Error ? error.message : "Không thể xác nhận Kick. Hãy đồng bộ lại phòng.");
    } finally {
      kickPendingRef.current = false;
      setKickPending(false);
    }
  };

  const playerAction = (label: string) => setActionNotice(`${label} sẽ được nối dữ liệu thật ở milestone tương ứng.`);

  const recoverPreloadAck = (positiveOnly:boolean) => {
    if (preloadAttemptRef.current === matchStartSessionKey || loadedRecoveryRef.current) return;
    if(!mountedControl){
      if(positiveOnly)return;
      setPreloadCasFailure(null);
      setPreloadRetryNonce(value => value + 1);
      return;
    }
    if(!matchStartSession||!matchStartSessionKey||!syncOptions)return;
    const session=matchStartSession,key=matchStartSessionKey,actorId=syncOptions.participantId;
    const audio=gameplayAudioRef.current;
    const identity=currentReviewedTransportIdentity(roomRef.current,session);
    const validate=(snapshot:RoomState)=>{
      const approved=currentReviewedTransportIdentity(snapshot,session);
      const live=currentReviewedTransportIdentity(roomRef.current,session);
      const recoveryPhase=(status:RoomState["status"])=>status==="preloading"||status==="countdown"||status==="playing";
      return Boolean(recoveryPhase(snapshot.status)&&recoveryPhase(roomRef.current.status)&&snapshot.participants.some(p=>p.participantId===actorId&&p.kind==="human")
        &&audio&&identity&&approved&&live&&gameplayAudioRef.current===audio&&audio.sessionKey===key
        &&approved.sha256===identity.sha256&&approved.audioVersion===identity.audioVersion&&approved.durationMs===identity.durationMs
        &&live.sha256===identity.sha256&&live.audioVersion===identity.audioVersion&&live.durationMs===identity.durationMs
        &&audio.transport.matchesReviewedTransportIdentity(approved)&&audio.transport.matchesReviewedTransportIdentity(live));
    };
    if(!validate(roomRef.current))return;
    const scope={matchId:session.matchId,roomRevision:session.roomRevision,startRevision:session.startRevision,actorId};
    if(positiveOnly&&(document.visibilityState!=="visible"||automaticLoadedRecoveryKeyRef.current===key
      ||!mountedControl.canRecoverLoaded(scope,validate)))return;
    const controller=new AbortController();
    loadedRecoveryRef.current=controller;
    setLoadedRecoveryPending(true);
    const timeout=window.setTimeout(()=>controller.abort(),12_000);
    void mountedControl.recoverLoaded(scope,controller.signal,validate,positiveOnly,positiveOnly?()=>{
      if(controller.signal.aborted||loadedRecoveryRef.current!==controller
        ||document.visibilityState!=="visible"||automaticLoadedRecoveryKeyRef.current===key)return false;
      automaticLoadedRecoveryKeyRef.current=key;
      return true;
    }:undefined)
      .then(outcome=>{
        if(controller.signal.aborted||loadedRecoveryRef.current!==controller||!outcome||!validate(roomRef.current))return;
        setPreloadCasFailure(previous=>previous?.sessionKey===key?null:previous);
        if(!positiveOnly&&outcome!=="loaded")setPreloadRetryNonce(value=>value+1);
        // A genuine detached positive receipt may advance canonical state but
        // it grants no control authority. Fresh normal read/ACK/read only;
        // never late-start if the signed phase is already PLAYING.
        if(positiveOnly&&outcome==="loaded"&&!mountedControl.verifiedForRender()
          &&(roomRef.current.status==="preloading"||roomRef.current.status==="countdown")
          &&navigator.onLine!==false&&document.visibilityState==="visible"&&allowRoomRecoveryRef.current)
          void recoverRoomSyncRef.current?.();
      }).catch(()=>{}).finally(()=>{
        window.clearTimeout(timeout);
        if(loadedRecoveryRef.current===controller){loadedRecoveryRef.current=null;setLoadedRecoveryPending(false);}
      });
  };
  // One read-only positive-receipt lookup per eligible frozen attempt. An
  // absent receipt never clears the original or triggers a retry here.
  useEffect(() => {
    if(mountedControl&&activePreloadCasFailure&&matchStartSessionKey) {
      recoverPreloadAck(true);
      // Never retry an ambiguous or potentially dispatched LOADED. Only the
      // explicit zero-send marker, exact verified frozen actor and retained
      // local assets permit one ordinary fresh attempt, with all normal gates.
      const key=matchStartSessionKey, current=roomRef.current;
      if(!activePreloadCasFailure.unsent||automaticUnsentLoadedKeyRef.current===key
        ||loadedRecoveryRef.current||preloadAttemptRef.current===key
        ||!syncOptions||current.status!=="preloading"||current.matchStart?.startAtServerMs!=null
        ||document.visibilityState!=="visible"||navigator.onLine===false||!allowRoomRecoveryRef.current
        ||preloadReadinessRef.current?.sessionKey!==key||!reviewedAudioReady
        ||(reviewedClockFailureRef.current!==null&&reviewedClockFailureRef.current===gameplayAudioContextRef.current)
        ||!current.participants.some(p=>p.participantId===syncOptions.participantId&&p.kind==="human"&&p.role===syncOptions.role&&p.loadState!=="loaded"))return;
      const match=current.matchStart;
      if(!match||key!==`${match.matchId}:${match.roomRevision}:${match.startRevision}:${syncOptions.participantId}`)return;
      const ready=mountedControl.current();
      if(!ready||ready.snapshot!==current||ready.actorId!==syncOptions.participantId||ready.role!==syncOptions.role){
        if(automaticUnsentSyncKeyRef.current!==key&&!mountedControl.verifiedForRender()){
          automaticUnsentSyncKeyRef.current=key;
          void recoverRoomSyncRef.current?.();
        }
        return;
      }
      automaticUnsentLoadedKeyRef.current=key;
      setPreloadCasFailure(previous=>previous?.sessionKey===key?null:previous);
      setPreloadRetryNonce(value=>value+1);
    }
    // Recheck only on an existing render, including when pending occupancy
    // clears. The synchronous local guard coalesces calls; no timer/poll.
  });

  // Mount the gameplay scene as soon as WebAudio is scheduled, during the
  // shared COUNTDOWN rather than waiting until its epoch. The existing React
  // stage/actor can warm underneath the banner and survives the epoch.
  if (!returnedWhilePeersResolve && gameplaySchedule && matchStartSession
    && gameplaySchedule.sessionKey === matchStartSessionKey) {
    const { content } = matchStartSession.manifest;
    const frozenSong = SONGS.find(song => song.id === content.songId);
    const reviewedAudio = room.matchStart?.reviewedAudio;
    const resultWitness = reviewedAudio && syncOptions && matchStartSession.startAtServerMs !== null
      ? { roomId: syncOptions.roomId, actorParticipantId: syncOptions.participantId,
        matchId: matchStartSession.matchId, startRevision: matchStartSession.startRevision,
        epochMs: matchStartSession.startAtServerMs, reviewedAudio } : null;
    const state=resultsReturn.current?.state;
    const verifiedReturnedPeerIds=resultWitness && state && room.status==="playing" && state.roomStatus==="playing" &&
      state.roomId===resultWitness.roomId && state.actorParticipantId===resultWitness.actorParticipantId &&
      state.snapshotRevision===room.revision && state.matchId===resultWitness.matchId &&
      state.startRevision===resultWitness.startRevision && state.epochMs===resultWitness.epochMs &&
      state.reviewedAudio.sha256===resultWitness.reviewedAudio.sha256 &&
      state.reviewedAudio.durationMs===resultWitness.reviewedAudio.durationMs
      ? state.returnedCurrentParticipantIds.filter(id=>id!==resultWitness.actorParticipantId &&
        matchStartSession.manifest.participants.some(p=>p.kind==="human"&&p.participantId===id)) : undefined;
    // Only reuse existing local portraits matching the exact frozen character look and room.
    const resultsPortraits = portraits?.roomId === matchStartSession.manifest.roomId
      ? Object.fromEntries(matchStartSession.manifest.participants.flatMap((member): [string, string][] => {
        const look = waitingRoomPortraitKey(member);
        const src = look ? portraits.byLook.get(look) : undefined;
        return src ? [[member.participantId, src]] : [];
      })) : undefined;
    const canonicalScoringPin=room.matchStart?deriveCanonicalFrozenScoringPin(room.matchStart,room.roomId):null;
    return (
      <LiveMultiplayerGameplay
        launchArtwork={launchArtwork}
        rankOwner={mountedControl?.rankOwner}
        retainedScheduledScoringPin={gameplaySchedule.retainedScoringPin}
        verifiedScoringPin={canonicalScoringPin?.scoringVersion==="danceup-scoring-v2"?{...canonicalScoringPin,scoringVersion:"danceup-scoring-v2"}:null}
        resultsPortraits={resultsPortraits}
        verifiedReturnedPeerIds={verifiedReturnedPeerIds}
        resultsTrack={{ songId: content.songId, title: frozenSong?.title }}
        resultsReturn={resultWitness ? {
          onNaturalEnd: () => {
            playingLifecycleRef.current?.observeInvalidation();
            return resultsReturn.observeNaturalEnd(resultWitness);
          },
          onReturnIntent: () => resultsReturn.requestReturn(resultWitness),
          onRecheckReturn: () => resultsReturn.recheckReturn(resultWitness),
        } : undefined}
        manifest={matchStartSession.manifest}
        participantId={syncOptions?.participantId ?? viewer.participantId}
        stageId={room.selectedStageId}
        presentationJudgement={gameplayPresentationJudgement}
        roomStatus={room.status}
        runtime={gameplaySchedule.runtime}
        startAtServerMs={gameplaySchedule.startAtServerMs}
        remotePresentationLocalStartMonotonicMs={gameplaySchedule.plan.localStartMonotonicMs}
        estimatedServerOffsetMs={suppressLegacyAudioWarmup
          ? gameplaySchedule.plan.startAtServerMs - gameplaySchedule.plan.localStartMonotonicMs
          : (clockSyncEstimate?.offsetMs ?? 0)}
        transport={gameplaySchedule.transport}
        audioContextState={gameplayAudioContextState}
        scoreTransport={transportRef.current}
        startRevision={matchStartSession.startRevision}
        performanceDiagnostics={performanceDiagnostics}
        remotePresentationDiagnosticScope={`${gameplaySchedule.sessionKey}:${gameplaySchedule.startAtServerMs}`}
        launchObservation={launchObservationRef.current}
        diagnosticAudioContext={performanceDiagnostics ? gameplayAudioContextRef.current : null}
        loadedParticipantIds={matchStartSession.participants.filter(item => item.state === "loaded").map(item => item.participantId)}
      />
    );
  }

  const dockSlots = goldenEntry ? goldenSlots : sketchVisualSlots;
  const slotDock = (
<section
          className={styles.slotDock}
          data-testid="waiting-room-avatar-strip"
          data-visual-order={goldenEntry ? "host-centered" : visualPreset === "sketch" ? "stage-left-to-right" : "slot-index"}
        >
          {dockSlots.map((slot, displayIndex) => {
            const participant = slot.state === "occupied" ? participantById.get(slot.participantId) : null;
            const status = participant && resultsReadOnly ? "" : (goldenEntry
              ? participant?.role === "host" ? "" : participant
                ? participant.readyState === "ready" ? "Sẵn sàng" : "Chưa sẵn sàng"
                : slot.state === "open" ? "Trống" : "Đóng"
              : participant ? statusLabel(participant) : slot.state.toUpperCase());
            const selected = participant?.participantId === selectedParticipantId;
            const portraitKey = goldenEntry && participant ? waitingRoomPortraitKey(participant) : null;
            const catalogPortrait = participant ? participantPortraitUrl(participant) : null;
            const portraitUrl = goldenEntry && catalogPortrait === "/room-ui/demo-avatar.svg"
              ? (portraitKey && portraits?.roomId === room.roomId ? portraits.byLook.get(portraitKey) ?? null : null)
              : catalogPortrait;
            return (
              <button
                className={`${styles.slot} ${styles[slot.state]} ${participant?.role === "host" ? styles.slotHost : ""} ${selected ? styles.slotSelected : ""}`}
                disabled={resultsReadOnly || (!participant && !hostView)}
                key={slot.slotIndex}
                data-testid={`slot-${slot.slotIndex}`}
                data-selected={selected ? "1" : "0"}
                aria-label={goldenEntry ? participant
                  ? `Vị trí ${slot.slotIndex + 1}, ${participant.displayName}${participant.role === "host" ? ", chủ phòng" : ""}${status && participant.role !== "host" ? `, ${status}` : ""}`
                  : `Vị trí ${slot.slotIndex + 1}, ${status}` : undefined}
                aria-pressed={goldenEntry && participant ? selected : undefined}
                data-ready={!resultsReadOnly && goldenEntry && participant ? participant.readyState : undefined}
                onClick={() => {
                  if (!participant) toggleSlot(slot.slotIndex);
                  else if (goldenEntry) setSelectedParticipantId(participant.participantId);
                  else selectParticipant(participant);
                }}
                type="button"
              >
                <span className={styles.slotNumber}>
                  {!goldenEntry && visualPreset === "sketch" ? displayIndex + 1 : slot.slotIndex + 1}
                </span>
                <span className={styles.slotAvatar}>
                  {goldenEntry && participant ? (
                    <WaitingRoomCardImage key={portraitUrl ?? portraitKey ?? participant.participantId}
                      testId={`slot-avatar-image-${slot.slotIndex}`} src={portraitUrl}
                      initials={initials(participant.displayName)} />
                  ) : participant && portraitUrl ? (
                    <img
                      alt=""
                      aria-hidden="true"
                      data-testid={`slot-avatar-image-${slot.slotIndex}`}
                      src={portraitUrl}
                    />
                  ) : participant ? initials(participant.displayName) : slot.state === "open" ? "+" : "×"}
                </span>
                {goldenEntry && participant?.role === "host" && (
                  <svg className={styles.goldenHostCrown} viewBox="0 0 28 24" aria-hidden="true" focusable="false">
                    <path d="M3 7l6 5 5-8 5 8 6-5-3 12H6z" fill="#ED9C27" stroke="#FFE89A" strokeWidth="1.5" strokeLinejoin="round"/>
                    <path d="M6 10l4 5 4-7 4 7 4-5-2 6H8z" fill="#FFF1AF"/>
                    <path d="M6.5 21h15" stroke="#FFCA58" strokeWidth="2" strokeLinecap="round"/>
                    <circle cx="3" cy="6" r="1.7" fill="#FFE991"/>
                    <circle cx="14" cy="3" r="1.9" fill="#FFF7CF"/>
                    <circle cx="25" cy="6" r="1.7" fill="#FFE991"/>
                  </svg>
                )}
                {status && <strong>{status}</strong>}
              </button>
            );
          })}
        </section>
  );
  const stageCardContent = (
    <>
      <span className={`${styles.goldenArt} ${styles.stageArt}`} aria-hidden="true">
        <WaitingRoomCardImage
          key={room.selectedStageId}
          testId="hud-stage-thumbnail"
          src={currentStage?.thumbnail ?? null}
          initials={currentStage ? initials(currentStage.name) : "–"}
        />
      </span>
      <span className={styles.goldenCardText}><small>Sân khấu</small><b>{stageName}</b></span>
    </>
  );
  const dockCards = goldenEntry ? (
    <div className={styles.goldenCards}>
      {hostView ? (
        <button type="button" className={styles.goldenCard} data-testid="change-song-button"
          aria-haspopup="dialog" disabled={Boolean(frozenMatchManifest || room.status !== "waiting")} onClick={openSongPicker}>
          <span className={styles.goldenArt} aria-hidden="true">{currentSong.accent}</span>
          <span className={styles.goldenCardText}><b data-testid="song-title">{currentSong.title}</b><small>BPM {currentSong.bpm} · {currentSong.duration}</small></span>
          <span aria-hidden="true">›</span>
        </button>
      ) : (
        <div className={styles.goldenCard}>
          <span className={styles.goldenArt} aria-hidden="true">{currentSong.accent}</span>
          <span className={styles.goldenCardText}><b data-testid="song-title">{currentSong.title}</b><small>BPM {currentSong.bpm} · {currentSong.duration}</small></span>
        </div>
      )}
      {hostView ? (
        <button type="button" className={styles.goldenCard} data-testid="change-stage-button"
          aria-haspopup="dialog" disabled={Boolean(frozenMatchManifest || room.status !== "waiting")} onClick={openStagePicker}>
          {stageCardContent}
          <span aria-hidden="true">›</span>
        </button>
      ) : (
        <div className={styles.goldenCard}>
          {stageCardContent}
        </div>
      )}
    </div>
  ) : null;
  const footerControls = (
<footer className={`${styles.actions} ${!resultsReadOnly && viewer.kind === "human" && viewer.role === "guest" ? styles.actionsGuest : ""}`}>
          <button
            className={styles.leaveButton}
            data-testid="leave-button"
            disabled={Boolean(resultsReadOnly || leaveIntentPending || leftRoom || (
              hostView && (!initialSync?.entryFlow || room.status !== "waiting")
            ))}
            onClick={leaveRoom}
            title={hostView && !initialSync?.entryFlow
              ? "Host leave cần room-close/host-transfer flow."
              : undefined}
            type="button"
          >
            ↪ {leaveIntentPending ? "ĐANG XỬ LÝ..." : leftRoom ? "ĐÃ RỜI PHÒNG"
              : hostView && initialSync?.entryFlow && !goldenEntry ? "Rời phòng · Chuyển Host" : "Rời phòng"}
          </button>
          {viewer.kind === "human" && viewer.role === "guest" ? (
            <button
              className={!resultsReadOnly && viewer.readyState === "ready" ? styles.readyButtonActive : styles.readyButton}
              data-testid="ready-button"
              disabled={Boolean(
                resultsReadOnly || readyIntentPending
                || (mountedControl&&!canonicalVerified)
                || leftRoom
                || room.status !== "waiting"
                || (syncOptions?.role === "guest"
                  && !room.participants.some(item => item.participantId === syncOptions.participantId))
              )}
              onClick={toggleReady}
              type="button"
            >
              {resultsReadOnly ? resultsReadOnlyControlLabel
                : `✓ ${readyIntentPending ? "ĐANG CẬP NHẬT" : viewer.readyState === "ready" ? "ĐÃ SẴN SÀNG" : "SẴN SÀNG"}`}
            </button>
          ) : !goldenEntry ? (
            <button className={styles.stagePickerButton} data-testid="change-stage-button" onClick={openStagePicker} type="button">
              ♜ Đổi sân khấu
            </button>
          ) : null}
          {hostView ? (
            <button
              className={startGate.allowed && !startIntentPending && !matchStartSession
                ? styles.startButton
                : styles.startButtonDisabled}
              data-testid="start-button"
              disabled={Boolean(
                resultsReadOnly || !startGate.allowed
                || startIntentPending
                || frozenMatchManifest
                || matchStartSession
              )}
              title={!startGate.allowed ? startGate.reason ?? undefined : undefined}
              onClick={freezeMatchForStart}
              type="button"
            >
              {resultsReadOnly ? resultsReadOnlyControlLabel : startIntentPending
                ? "⏳ ĐANG KHÓA"
                : matchStartSession
                  ? room.status === "countdown" ? "⏱ COUNTDOWN" : "⏳ PRELOADING"
                  : frozenMatchManifest
                    ? "✓ MATCH ĐÃ KHÓA"
                    : startGate.reason===startWaitSong ? "⏳ ĐANG ĐỔI NHẠC"
                      : startGate.reason===startWaitStage ? "⏳ ĐANG ĐỔI SÂN KHẤU"
                        : startGate.reason===startWaitAuthority ? "⏳ CHỜ XÁC MINH"
                          : "▶ Bắt đầu"}
            </button>
          ) : !resultsReadOnly ? (
            <button
              className={styles.startButtonDisabled}
              data-testid="guest-start-status"
              disabled
              type="button"
            >
              {matchStartSession
                ? room.status === "countdown" ? "⏱ COUNTDOWN" : "⏳ PRELOADING"
                : "⌛ CHỜ HOST BẮT ĐẦU"}
            </button>
          ) : null}
        </footer>
  );
  const renderPanel = () => (<>
{panel === "song" && (
              <section className={`${styles.sheet} ${styles.songSheet}`} aria-busy={goldenEntry && songPending}>
                <div className={styles.sheetHeader}>
                  <div><small>THƯ VIỆN</small><strong>{goldenEntry ? "Chọn nhạc" : "Song Picker"}</strong></div>
                  <button ref={songCloseRef} onClick={closePicker} disabled={goldenEntry && songPending} aria-label="Đóng" type="button">×</button>
                </div>
                <div className={styles.songTabs}>
                  <button className={styles.chipActive} type="button">Tất cả</button>
                  <button disabled={goldenEntry} type="button">Audition</button>
                  <button disabled={goldenEntry} type="button">Hot</button>
                  <button disabled={goldenEntry} type="button">Yêu thích</button>
                </div>
                <label className={styles.searchBox} {...textFieldFocus}>⌕<input aria-label="Tìm nhạc" value={songSearch} onChange={event => setSongSearch(event.target.value)} placeholder="Tìm nhạc, tên bài hát, nghệ sĩ…" /></label>
                {!goldenEntry && <div className={styles.filterRow}>
                  <span>BPM⌄</span><span>Độ khó⌄</span><span>Mới nhất</span><span>↝</span>
                </div>}
                <div className={styles.songList}>
                  {filteredSongs.filter(song=>room.modeId!==BOSS_ROOM_MODE||isReviewedBossSong(song.id)).map(song => (
                    <button
                      className={(goldenEntry ? room.selectedSongId : songDraft) === song.id ? styles.songRowSelected : styles.songRow}
                      disabled={!song.playable || (goldenEntry && songPending)}
                      aria-disabled={goldenEntry && song.playable && !canSelectGoldenSong ? true : undefined}
                      tabIndex={goldenEntry && song.playable && !canSelectGoldenSong ? -1 : undefined}
                      data-testid={`song-option-${song.id}`}
                      key={song.id}
                      aria-pressed={(goldenEntry ? room.selectedSongId : songDraft) === song.id}
                      onClick={event => { if (goldenEntry) void selectGoldenSong(song.id, event.currentTarget); else setSongDraft(song.id); }}
                      type="button"
                    >
                      <span className={styles.songThumb}>{song.accent}</span>
                      <span className={styles.songRowText}><strong>{song.title}</strong><small>{song.artist}</small><em>{song.bpm} BPM · {song.duration}</em></span>
                      <span className={`${styles.difficulty} ${styles[`difficulty${song.difficulty}`]}`}>{song.difficulty}</span>
                      {!song.playable && <span className={styles.coming}>SOON</span>}
                    </button>
                  ))}
                </div>
                {goldenEntry ? (
                  <>
                    <p className={styles.sheetHint}>Đổi nhạc vẫn giữ nguyên trạng thái sẵn sàng.</p>
                    <p ref={songStatusRef} className={styles.sheetHint} role="status" tabIndex={-1} data-testid="song-picker-status">
                      {songPending ? "Đang xác nhận bài nhạc…" : songFeedback
                        ?? (canSelectGoldenSong ? "Chạm vào bài nhạc để chọn ngay." : "Chờ kết nối phòng để chọn nhạc.")}
                    </p>
                  </>
                ) : (
                  <div className={styles.sheetActions}>
                    <button className={styles.randomButton} type="button">⤨ Ngẫu nhiên</button>
                    <button className={styles.confirmButton} data-testid="song-confirm" disabled={!SONGS.find(song => song.id === songDraft)?.playable} onClick={confirmSong} type="button">✓ Xác nhận</button>
                  </div>
                )}
              </section>
            )}

            {panel === "stage" && goldenEntry && (
              <section className={styles.stagePopup} data-testid="golden-stage-picker">
                <header className={styles.stageTitle}>
                  <h2>
                    <svg aria-hidden="true" width="30" height="21" viewBox="0 0 60 42" fill="none" stroke="currentColor">
                      <ellipse cx="30" cy="33" rx="28" ry="6" fill="#681bc0" strokeWidth="2" />
                      <ellipse cx="30" cy="32" rx="19" ry="3" stroke="white" strokeWidth="1.5" />
                      <path d="M9 25V5m42 20V5M6 7l3-4 3 4M48 7l3-4 3 4" strokeWidth="3" />
                      <path d="M9 8l17 17H9Zm42 0L34 25h17Z" stroke="none" fill="#af48ff" opacity=".7" />
                      <path d="m30 10 2.2 6L38 18l-5.8 2-2.2 6-2-6-6-2 6-2Z" fill="white" stroke="none" />
                    </svg>
                    Chọn sân khấu
                  </h2>
                  <button className={styles.stageClose} onClick={closePicker} disabled={stagePending} aria-label="Đóng" type="button">
                    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16"><path d="M2 2 14 14M14 2 2 14" stroke="currentColor" strokeWidth="2.4" /></svg>
                  </button>
                  <p role="status">
                    {stagePending ? "Đang đổi sân khấu…" : !hostView ? "Chỉ chủ phòng có thể đổi sân khấu."
                      : stageFeedback ?? "Chạm vào sân khấu để chọn ngay"}
                  </p>
                </header>
                <div className={styles.stageRows} aria-busy={stagePending}>
                  {STAGES.map(stage => {
                    const selected = stage.id === room.selectedStageId;
                    return (
                      <button type="button" className={styles.stageRow} key={stage.id}
                        data-testid={`stage-option-${stage.id}`} aria-pressed={selected}
                        value={stage.id} disabled={stagePending || stageLocked} onClick={selectStage}>
                        <span className={styles.stageThumb} aria-hidden="true">
                          {/* Reuse the same small local capture as the HUD and room list. */}
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img alt="" width="384" height="160" decoding="async" src={getStagePickerThumbnail(stage.id)}
                            onError={event => { event.currentTarget.hidden = true; }} />
                          <span>Ảnh không khả dụng</span>
                        </span>
                        <span className={styles.stageCopy}><strong>{stage.name}</strong><small>{stage.detail}</small></span>
                        {selected && (
                          <svg className={styles.stageCheck} aria-hidden="true" viewBox="0 0 20 20">
                            <path d="m4 10 4 4 8-8" stroke="currentColor" strokeWidth="2.4" fill="none" />
                          </svg>
                        )}
                      </button>
                    );
                  })}
                </div>
                {legacyStage && <p className={styles.stageLegacy}>Hiện tại: {legacyStage.name}</p>}
              </section>
            )}

            {panel === "stage" && !goldenEntry && (
              <section className={styles.sheet}>
                <div className={styles.sheetHeader}>
                  <div><small>SÂN KHẤU</small><strong>Chọn sân khấu</strong></div>
                  <button onClick={() => setPanel(null)} aria-label="Đóng" type="button">×</button>
                </div>
                <div className={styles.stageGrid}>
                  {STAGES.map(stage => (
                    <button
                      className={stageDraft === stage.id ? styles.stageCardSelected : styles.stageCard}
                      data-testid={`stage-option-${stage.id}`}
                      key={stage.id}
                      aria-pressed={stageDraft === stage.id}
                      onClick={() => setStageDraft(stage.id)}
                      type="button"
                    >
                      <span>{stage.icon}</span>
                      <strong>{stage.name}</strong>
                      <small>{stage.detail}</small>
                    </button>
                  ))}
                </div>
                <p className={styles.sheetHint}>Đổi sân khấu là thay đổi match config và sẽ reset Ready của guest.</p>
                <div className={styles.sheetActions}>
                  <button className={styles.cancelButton} onClick={() => setPanel(null)} type="button">Hủy</button>
                  <button className={styles.confirmButton} data-testid="stage-confirm" onClick={confirmStage} type="button">✓ Xác nhận</button>
                </div>
              </section>
            )}

            {panel === "player" && selectedParticipant && (
              <section className={`${styles.sheet} ${styles.playerSheet}`} data-testid="player-sheet">
                <div className={styles.sheetHeader}>
                  <div><small>NGƯỜI CHƠI</small><strong>{selectedParticipant.displayName}</strong></div>
                  <button onClick={() => setPanel(null)} aria-label="Đóng" type="button">×</button>
                </div>
                <div className={styles.playerIdentity}>
                  <span className={styles.playerAvatar}>{initials(selectedParticipant.displayName)}</span>
                  <div>
                    <strong>{selectedParticipant.displayName}</strong>
                    <span>{statusLabel(selectedParticipant)}</span>
                  </div>
                </div>
                <div className={styles.playerActions}>
                  <button onClick={() => playerAction("Xem avatar")} type="button">● <span>Xem avatar</span></button>
                  <button onClick={() => playerAction("Xem đồ")} type="button">◆ <span>Xem đồ</span></button>
                  <button onClick={() => playerAction("Thông tin")} type="button">▤ <span>Thông tin</span></button>
                  <button onClick={() => playerAction("Chat riêng")} type="button">● <span>Chat riêng</span></button>
                  {!mountedControl&&hostView && initialSync?.entryFlow && room.status === "waiting"
                    && !frozenMatchManifest && selectedParticipant.kind === "human"
                    && selectedParticipant.role === "guest" && (
                    <button
                      className={styles.transferHostButton}
                      data-testid="transfer-host-button"
                      disabled={manualHostTransferPending || leaveIntentPending}
                      onClick={transferHostToSelectedParticipant}
                      type="button"
                    >
                      ♛ <span>{manualHostTransferPending ? "ĐANG CHUYỂN HOST..." : "Chuyển Host"}</span>
                    </button>
                  )}
                  {kickAvailable && (
                    <button className={styles.kickButton} data-testid="kick-button"
                      disabled={kickLocked || kickPending} onClick={kickSelectedParticipant} type="button">
                      ⌁ <span>{kickPending ? "ĐANG XỬ LÝ..." : "Kick khỏi phòng"}</span>
                    </button>
                  )}
                </div>
                {actionNotice && <p className={styles.actionNotice}>{actionNotice}</p>}
              </section>
            )}
  </>);

  const checkingReviewedAudio = room.status === "preloading" && Boolean(room.matchStart?.reviewedAudio) && !reviewedAudioReady;
  const inlinePreparingFooter = Boolean(room.status === "preloading" && matchStartSession && preparingExit
    && !preparingExitNotice && !activePreloadContentFailure && !activePreloadCasFailure
    && !activeClockSyncFailure && !gameplayHandoffError && (!syncOptions || canonicalVerified)
    && !(checkingReviewedAudio && (audioActivationNonce === 0 || allParticipantsLoaded)));

  return (
    <>
    <main className={styles.shell} data-testid="lobby-root" onClickCapture={event => {
      // iOS needs a real user gesture. Never create/resume audio merely from
      // mounting the room. READY and START keep their existing activation.
      if (event.nativeEvent.isTrusted && waitingWarmupEnabled
        && (!gameplayAudioContextRef.current || gameplayAudioContextRef.current.state === "closed")) {
        activateGameplayAudioFromGesture();
      }
    }}>
      <section
        className={`${styles.phone} ${goldenEntry ? styles.goldenEntry : ""}`}
        inert={resultsReadOnly || undefined}
        data-presentation="full-stage-glass"
        data-visual-preset={visualPreset}
        data-room-artwork={showRoomArtwork ? (roomArtworkReady ? "ready" : "fallback") : undefined}
      >
        {showRoomArtwork && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className={styles.goldenRoomBackdrop}
            data-testid="waiting-room-backdrop"
            src="/room-ui/danceup-waiting-backdrop-v3.webp"
            width={941}
            height={1672}
            alt=""
            aria-hidden="true"
            draggable={false}
            decoding="async"
            onLoad={() => setRoomArtworkReady(true)}
            onError={() => setRoomArtworkReady(false)}
          />
        )}
        <header className={styles.header}>
          {!goldenEntry && <button className={styles.iconButton} type="button" aria-label="Back"
            onClick={initialSync?.entryFlow
              ? () => room.status === "waiting" ? leaveRoom() : window.location.assign("/rooms")
              : undefined}>‹</button>}
          <div className={styles.titleBlock}>
            <strong>{room.roomName}</strong>
            <span data-testid="room-summary">ID: {room.roomId} <i /> {modeLabel(room.modeId)} <i /> {orderedParticipants.length}/{Math.min(room.maxPlayers, WAITING_ROOM_MAX_PLAYERS)}</span>
          </div>
          <div className={styles.headerRight}>
            <button className={styles.iconButton} data-testid="room-settings-button" onClick={() => setSettingsOpen(open => !open)} type="button" aria-label="Room settings">⚙</button>
            <small data-testid="sync-status" className={syncOptions ? (syncStatus === "connected" ? styles.syncLive : styles.syncOffline) : ""}>{syncOptions ? `${syncStatus === "connected" ? "●" : "○"} ${hostView ? "Host" : "Guest"}` : hostView ? "Host" : "Guest"}</small>
            {syncOptions && room.status === "waiting" && (
              postReturnReproofKey && !canonicalVerified ? (
                <button className={styles.syncIndicator} type="button" data-testid="post-return-retry"
                  style={{ pointerEvents: "auto", minHeight: 28, minWidth: 64 }}
                  data-sync-state={!browserOnline ? "offline" : canonicalSync?.state === "checking" ? "syncing" : "reconnecting"} aria-label="Đồng bộ lại phòng sau khi kết thúc trận"
                  title="Xác minh lại kết nối phòng, không bắt đầu trận."
                  disabled={!browserOnline || canonicalSync?.state === "checking"}
                  onClick={() => recoverPostReturn(false)}
                >{!browserOnline ? "○ OFFLINE" : canonicalSync?.state === "checking" ? "↻ SYNC" : "↻ RETRY"}</button>
              ) : <span className={styles.syncIndicator}
                data-testid="room-sync-indicator" data-sync-state={roomSyncVisual}
                role="status" aria-live="polite"
                title={canonicalVerified ? "Trạng thái đồng bộ phòng đã xác minh" : canonicalSync?.message ?? "Trạng thái đồng bộ phòng"}
              >{roomSyncVisualText}{assetWarmup && (
                <span data-testid="room-asset-warmup" data-warmup-state={assetWarmup.phase}
                  className={styles.assetWarmupIndicator}
                  title="Chuẩn bị tài nguyên trước trận trên thiết bị này; START vẫn kiểm tra chính thức."
                >{" · "}{mountedControl ? (assetWarmup.phase === "ready" ? "CACHE CHECKED"
                  : assetWarmup.phase === "partial" ? "CACHE PARTIAL"
                  : assetWarmup.total ? `CACHE ${assetWarmup.completed}/${assetWarmup.total}` : "↻ CACHE")
                  : assetWarmup.phase === "ready" ? "✓ ASSETS"
                  : assetWarmup.phase === "partial" ? "ASSET CHECK"
                  : assetWarmup.total ? `ASSETS ${assetWarmup.completed}/${assetWarmup.total}` : "↻ ASSETS"}</span>
              )}{audioWarmup.status && (
                <span data-testid="room-audio-warmup" data-audio-warmup-state={audioWarmup.status}
                  className={styles.assetWarmupIndicator} data-warmup-state={audioWarmup.status}
                  title="Chuẩn bị nhạc trên thiết bị; không phát nhạc trước START."
                >{audioWarmup.status === "ready" ? " · ♪✓" : audioWarmup.status === "partial" ? " · ♪?" : " · ♪↻"}</span>
              )}</span>
            )}
          </div>
        </header>

        {settingsOpen && !resultsReadOnly && (
          <aside className={styles.settingsPopover} data-testid="room-settings-panel">
            <strong>{initialSync?.entryFlow ? "CÀI ĐẶT PHÒNG" : "ROOM QA"}</strong>
            {syncOptions ? (
              <div className={styles.settingsMeta}>
                {initialSync?.entryFlow ? (
                  <>
                    <span>Kết nối · {syncStatus === "connected" ? "Đã kết nối" : "Đang đồng bộ"}</span>
                    {room.status === "waiting" && (
                      <>
                        <span data-testid="warmup-settings-assets">{mountedControl ? "Kiểm tra đệm cục bộ" : "Tài nguyên máy này"} · {mountedControl ? (assetWarmup?.phase === "ready"
                          ? "Đã kiểm tra" : assetWarmup?.phase === "partial" ? "Kiểm tra một phần" : "Đang kiểm tra")
                          : assetWarmup?.phase === "ready"
                          ? "Đã chuẩn bị" : assetWarmup?.phase === "partial" ? "Kiểm tra khi START"
                          : assetWarmup?.total ? `${assetWarmup.completed}/${assetWarmup.total}` : "Đang chuẩn bị"}</span>
                        <span data-testid="warmup-settings-audio">Nhạc · {audioWarmup.status === "ready"
                          ? "Đã decode" : audioWarmup.status === "warming" ? "Đang decode"
                          : audioWarmup.status === "partial" ? "Kiểm tra khi START" : "Chạm màn hình để chuẩn bị"}</span>
                        <span>READY là trạng thái người chơi; LOADED chỉ xác nhận sau START.</span>
                      </>
                    )}
                    {syncStatus !== "connected" && syncDetail && <span>{syncDetail}</span>}
                  </>
                ) : (
                  <>
                    <span>Realtime · {syncStatus.toUpperCase()}</span>
                    <span>Client · {hostView ? "HOST" : "GUEST"}</span>
                    <span>Sync room · {syncOptions.roomId}</span>
                    {syncDetail && <span>{syncDetail}</span>}
                  </>
                )}
              </div>
            ) : (
              <div className={styles.settingsRow}>
                <span>View as</span>
                {room.participants.filter(item => item.kind === "human").map(participant => (
                  <button
                    className={participant.participantId === viewer.participantId ? styles.settingsSelected : styles.settingsButton}
                    key={participant.participantId}
                    onClick={() => setViewParticipantId(participant.participantId)}
                    type="button"
                  >
                    {participant.role === "host" ? "HOST" : "GUEST"}
                  </button>
                ))}
              </div>
            )}
            <div className={styles.settingsCamera} data-testid="camera-preset-controls">
              <span>Camera</span>
              <div>
                {(["wide", "center", "close"] as WaitingRoomStageView[]).map(mode => {
                  const label = mode === "wide" ? "Wide" : mode === "center" ? "Center" : "Close";
                  return (
                    <button
                      aria-label={`${label} view`}
                      aria-pressed={viewMode === mode}
                      className={viewMode === mode ? styles.settingsCameraActive : styles.settingsCameraButton}
                      key={mode}
                      onClick={() => {
                        setViewMode(mode);
                        if (mode === "close" && !selectedParticipantId) {
                          setSelectedParticipantId(orderedParticipants[0]?.participantId ?? null);
                        }
                      }}
                      type="button"
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
            {hostView && !initialSync?.entryFlow && room.modeId!==BOSS_ROOM_MODE && (
              <button className={styles.settingsAction} onClick={changeModeQa} type="button">Switch mode QA</button>
            )}
            <div className={styles.settingsMeta}>
              <span>Stage · {stageName}</span>
              {!initialSync?.entryFlow && (
                <>
                  <span>Start gate · {startGate.allowed ? "ENABLED" : startGate.reason}</span>
                  <span>Revision · {room.revision}</span>
                  <span>Room status · {room.status.toUpperCase()}</span>
                  <span>Host Ready · not-applicable</span>
                </>
              )}
              {!initialSync?.entryFlow && frozenMatchManifest && (
                <span data-testid="frozen-match">Frozen match · {frozenMatchManifest.matchId} · r{frozenMatchManifest.roomRevision}</span>
              )}
              {!initialSync?.entryFlow && matchStartSession && (
                <span data-testid="start-session-meta">
                  Start session · {matchStartSession.phase.toUpperCase()} · start r{matchStartSession.startRevision}
                </span>
              )}
            </div>
          </aside>
        )}

        <section className={styles.stageWrap}>
          {calibrationMode && (
            <aside className={styles.calibrationToolbar} data-testid="layout-calibration-toolbar">
              <strong>LAYOUT CALIBRATOR</strong>
              <span>1 ngón: kéo nhân vật · 2 ngón: pinch đổi kích thước</span>
              <div>
                <button data-testid="layout-calibration-reset" onClick={resetCalibrationLayout} type="button">Reset</button>
                <button data-testid="layout-calibration-export" onClick={exportCalibrationLayout} type="button">Export layout</button>
              </div>
              {calibrationExport && (
                <textarea
                  aria-label="Calibration layout JSON"
                  data-testid="layout-calibration-json"
                  readOnly
                  value={calibrationExport}
                />
              )}
            </aside>
          )}
          {/* Reviewed START keeps its mounted stage while proving the clock,
              then releases it before manifest resolution/asset preload. */}
          {hasVerifiedRoomOnce && (!startIntentPending || startGestureProofPending) && (!matchStartSession || returnedWhilePeersResolve) && <WaitingRoomStage3D
            onQaStageReady={QA_PINNED_RELEASE_WARMUP ? setQaWarmupRosterKey : undefined}
            onQaPreparationStage={QA_PINNED_RELEASE_WARMUP && mountedControl ? setQaPreparationStage : undefined}
            roomArtworkReady={showRoomArtwork ? roomArtworkReady : undefined}
            canReloadRoom={!resultsReadOnly && !startIntentPending && room.status === "waiting" && !room.matchStart && !frozenMatchManifest
              && !leftRoom && !leaveIntentPending && !manualHostTransferPending && !readyIntentPending && !stagePending}
            calibrationMode={calibrationMode}
            blueprintMode={blueprintMode}
            calibrationResetToken={calibrationResetToken}
            onCalibrationLayoutChange={setCalibrationLayout}
            participants={orderedParticipants}
            hideReadinessStatus={resultsReadOnly}
            slots={visibleSlots}
            roomId={room.roomId}
            stageId={room.selectedStageId}
            visualPreset={visualPreset}
            viewMode={viewMode}
            pageIndex={safeStagePage}
            pageSize={2}
            selectedParticipantId={selectedParticipantId}
            onSelectParticipant={selectParticipant}
            onAppearancePortrait={goldenEntry ? onAppearancePortrait : undefined}
          />}

          {(goldenTrace?.enabled || fixMapMode) && (
            <div className={styles.goldenTraceRuntimeOverlay} aria-hidden="true">
              <div className={styles.goldenTraceLegend}>
                <strong>OWNER TRACE · DIRECT VECTOR</strong>
                <span>vector = owner-authored trace geometry</span>
                <span>runtime remains unchanged underneath</span>
              </div>
              <WaitingRoomGoldenTraceSvg
                mode={goldenTrace?.mode ?? "all"}
                opacity={goldenTrace?.opacity ?? 0.72}
                testId="waiting-room-golden-trace"
              />
            </div>
          )}

          {!calibrationMode && orderedParticipants.length > 1 && (
            <>
              <button className={`${styles.stageArrow} ${styles.stageArrowLeft}`} onClick={previousStagePage} type="button" aria-label="Previous participants"><span aria-hidden="true" /></button>
              <button className={`${styles.stageArrow} ${styles.stageArrowRight}`} onClick={nextStagePage} type="button" aria-label="Next participants"><span aria-hidden="true" /></button>
            </>
          )}
          {viewMode === "center" && stagePageCount > 1 && (
            <div className={styles.stagePager} aria-hidden="true">
              {Array.from({ length: stagePageCount }, (_, index) => (
                <span className={index === safeStagePage ? styles.stageDotActive : styles.stageDot} key={index} />
              ))}
            </div>
          )}
        </section>

        {!goldenEntry && slotDock}

        {!goldenEntry && (
<section className={styles.songCard}>
          <div className={styles.cover}><span>{currentSong.accent}</span><b>{currentSong.title.slice(0, 8).toUpperCase()}</b></div>
          <div className={styles.songMeta}>
            <strong data-testid="song-title">{currentSong.title}</strong>
            <span>{currentSong.artist}</span>
            <small>BPM {currentSong.bpm} <i /> {currentSong.duration} <i /> <em>{currentSong.difficulty}</em></small>
          </div>
          {hostView && <button className={styles.changeSongButton} data-testid="change-song-button" onClick={openSongPicker} type="button">♫ Đổi nhạc</button>}
        </section>
        )}

        {startIntentPending && !matchStartSession && (
          <div className={`${styles.preloadOverlay} ${styles.stageLaunchOverlay}`} data-testid="start-intent-overlay"
            role="dialog" aria-modal="true" aria-label="Đang xác nhận bắt đầu trận đấu">
            {startGestureProofPending ? (
              <section className={styles.preloadBanner} role="status">
                <strong>PREPARING STAGE</strong><small>Đang xác minh âm thanh…</small>
              </section>
            ) : (
              <>
                <StageLaunchArtwork variant={launchArtwork}/>
                <PreparingStagePanel
                  phase="start-intent" room={room} session={null}
                  localParticipantId={syncOptions?.participantId ?? viewer.participantId}
                  progressPercent={0} allParticipantsLoaded={false}
                  audioScheduled={false} startDetail="Đang xác minh phòng và chuẩn bị trận đấu…"
                />
              </>
            )}
          </div>
        )}
        {matchStartSession && !returnedWhilePeersResolve && (
          <div className={`${styles.preloadOverlay} ${styles.stageLaunchOverlay}`} data-testid="preload-overlay"
            role="dialog" aria-modal="true" aria-label="Đang chuẩn bị trận đấu">
          <StageLaunchArtwork variant={launchArtwork}/>
          {activeMissedMountedStart?<section className={styles.preloadBanner} role="alert" data-testid="mounted-start-observation-terminal">
            <h2>KHÔNG XÁC MINH ĐƯỢC MỐC BẮT ĐẦU</h2>
            <p>Máy chủ đã chuyển sang Playing, nhưng thiết bị không xác minh được mốc Countdown của trận này. Không thể phát lại từ đầu hoặc đổi giờ bắt đầu.</p>
            <p>Không gửi kết thúc hoặc điểm thay cho lượt chơi chưa thực hiện. Phòng vẫn theo trạng thái máy chủ.</p>
            <a className={styles.preloadAudioButton} href="/rooms">QUAY LẠI SẢNH</a>
          </section>:activeLateMountedAudio?<section className={styles.preloadBanner} role="alert" data-testid="mounted-audio-late-terminal">
            <h2>ĐÃ LỠ MỐC BẮT ĐẦU</h2>
            <p>Thiết bị vào nhịp muộn {Math.round(activeLateMountedAudio.lateByMs)} ms. Trận này không thể phát lại từ đầu hoặc đổi giờ bắt đầu.</p>
            <p>Không gửi kết thúc hoặc điểm thay cho lượt chơi chưa thực hiện. Phòng vẫn theo trạng thái máy chủ.</p>
            <a className={styles.preloadAudioButton} href="/rooms">QUAY LẠI SẢNH</a>
          </section>:<PreparingStagePanel
            phase={room.status === "playing" ? "playing" : room.status === "countdown" ? "countdown" : "preloading"}
            room={room} session={matchStartSession}
            localParticipantId={syncOptions?.participantId ?? viewer.participantId}
            progressPercent={launchProgressPercent}
            allParticipantsLoaded={allParticipantsLoaded}
            audioScheduled={gameplaySchedule?.sessionKey === matchStartSessionKey}
            inlineFooter={inlinePreparingFooter}
          >
            {inlinePreparingFooter && !checkingReviewedAudio && !allParticipantsLoaded &&
              <small data-testid="preparing-inline-status">Đang tải sân khấu…</small>}
            {(room.status === "countdown" || room.status === "playing") ? (
              <em
                className={styles.preloadAllLoaded}
                data-testid="shared-countdown"
                data-countdown-label={countdownState?.label ?? "SYNC"}
              >
                <span data-testid="countdown-label">{countdownState?.label ?? "SYNC"}</span>
                {" · SHARED EPOCH · "}
                <span data-testid="clock-rtt-ms">
                  {clockSyncEstimate ? `${Math.round(clockSyncEstimate.minRoundTripMs)}ms RTT` : "CLOCK SYNC"}
                </span>
              </em>
            ) : allParticipantsLoaded ? (
              <em className={styles.preloadAllLoaded} data-testid="preload-all-loaded">
                {inlinePreparingFooter ? "Đã tải đủ · Đang đồng bộ…" : "ALL CLIENTS LOADED"}
              </em>
            ) : null}
            {room.status === "preloading" && room.matchStart?.reviewedAudio && !reviewedAudioReady && (
              <div className={styles.preloadAudioState} role="status" data-testid="reviewed-audio-preflight">
                <small>{gameplayHandoffError ?? (inlinePreparingFooter
                  ? "Đang kiểm tra âm thanh…" : "Đang xác minh âm thanh đã tải trước khi gửi LOADED…")}</small>
                {(gameplayHandoffError || audioActivationNonce === 0) && (
                  <button className={styles.preloadAudioButton} type="button" onClick={activateGameplayAudioFromGesture}>
                    KÍCH HOẠT ÂM THANH
                  </button>
                )}
              </div>
            )}
            {activePreloadContentFailure && (
              <div className={styles.preloadAudioState} data-testid="preload-content-failure">
                <small className={styles.preloadAudioError} data-testid="preload-content-error" role="alert">
                  CONTENT PRELOAD FAILED · {activePreloadContentFailure.message}
                </small>
              </div>
            )}
            {activePreloadCasFailure && (
              <div className={styles.preloadAudioState} data-testid="preload-ack-recovery">
                <small className={styles.preloadAudioError} data-testid="preload-ack-error" role="alert">
                  PRELOAD ACK RETRY · {activePreloadCasFailure.message}
                </small>
                <button
                  className={styles.preloadAudioButton}
                  data-testid="retry-preload-ack"
                  type="button"
                  disabled={loadedRecoveryPending || preloadAttemptRef.current === matchStartSessionKey}
                  onClick={() => recoverPreloadAck(false)}
                >
                  ↻ KIỂM TRA LOADED
                </button>
              </div>
            )}
            {activeClockSyncFailure && (
              <div className={styles.preloadAudioState} data-testid="clock-sync-recovery">
                <small className={styles.preloadAudioError} data-testid="clock-sync-error" role="alert">
                  CLOCK SYNC FAILED · {activeClockSyncFailure.message}
                </small>
                <button
                  className={styles.preloadAudioButton}
                  data-testid="retry-clock-sync"
                  type="button"
                  disabled={clockRetryRequestedRef.current || countdownAttemptRef.current !== null}
                  onClick={retryClockSynchronization}
                >
                  ↻ THỬ ĐỒNG BỘ LẠI
                </button>
              </div>
            )}
            {(room.status === "countdown" || room.status === "playing") && (
              <div className={styles.preloadAudioState}>
                <small data-testid="p55-audio-state">
                  {gameplaySchedule?.sessionKey === matchStartSessionKey
                    ? `AUDIO SCHEDULED · lead ${Math.round(gameplaySchedule.plan.leadTimeMs)}ms`
                    : activeClockSyncFailure
                      ? "CLOCK SYNC FAILED · retry required"
                      : gameplayAudioReadyKey === matchStartSessionKey
                        ? "AUDIO DECODED · scheduling shared epoch…"
                      : audioActivationNonce === 0
                        ? "AUDIO ACTIVATION REQUIRED"
                        : "AUDIO PREPARING…"}
                </small>
                {gameplayAudioContextState !== null && gameplayAudioContextState !== "running" && (
                  <small className={styles.preloadAudioError} data-testid="p55-audio-suspended">
                    AUDIO CONTEXT INTERRUPTED · Safari đã tạm dừng WebAudio.
                    Nếu shared epoch đã qua, client phải báo LATE; không tự dịch lịch phát.
                  </small>
                )}
                {(audioActivationNonce === 0 || gameplayHandoffError
                  || (gameplayAudioContextState !== null && gameplayAudioContextState !== "running"))
                  && !gameplaySchedule && (
                  <button
                    className={styles.preloadAudioButton}
                    data-testid="enable-gameplay-audio"
                    onClick={activateGameplayAudioFromGesture}
                    type="button"
                  >
                    🔊 KÍCH HOẠT ÂM THANH
                  </button>
                )}
                {gameplayHandoffError && (
                  <small className={styles.preloadAudioError} data-testid="p55-audio-error">
                    {gameplayHandoffError}
                  </small>
                )}
              </div>
            )}
            {preparingExit && (
              <div className={styles.preloadAudioState} data-testid="preparing-exit-controls">
                {preparingExitNotice && (
                  <small role="status" className={styles.preloadAudioError}>{preparingExitNotice.message}</small>
                )}
                <button
                  className={`${styles.preloadAudioButton} ${styles.preparingExitButton}`}
                  data-testid={preparingExitNotice?.unresolvedRevision !== undefined
                    ? "preparing-exit-readback" : preparingExit.action}
                  type="button"
                  disabled={preloadExitPending}
                  onClick={() => void exitPreparingStage(preparingExitNotice?.unresolvedRevision !== undefined)}
                >
                  {preloadExitPending ? "ĐANG XÁC MINH…"
                    : preparingExitNotice?.unresolvedRevision !== undefined ? "KIỂM TRA TRẠNG THÁI"
                    : preparingExit.action === "cancel-preload"
                      ? (inlinePreparingFooter ? "Hủy bắt đầu" : "HỦY BẮT ĐẦU")
                      : (inlinePreparingFooter ? "Rời phòng" : "RỜI PHÒNG")}
                </button>
              </div>
            )}
            {syncOptions && !canonicalVerified && (
              <div className={styles.preloadAudioState} role="status" data-testid="room-sync-recovery">
                <small className={styles.preloadAudioError}>{canonicalSync?.message ?? "Đang xác minh trạng thái phòng…"}</small>
                <button className={styles.preloadAudioButton} type="button" data-testid="retry-room-sync"
                  disabled={canonicalSync?.state === "checking"}
                  onClick={() => void recoverRoomSyncRef.current?.()}>ĐỒNG BỘ LẠI PHÒNG</button>
              </div>
            )}
          </PreparingStagePanel>}
          </div>
        )}

        {/* Waiting Room stays visible during automatic canonical reconnection.
            The compact sync indicator by Settings replaces the blocking poster.
            PRELOADING/COUNTDOWN recovery UI remains separate and unchanged. */}
        {mountedControl && suppressLegacyAudioWarmup && room.status === "waiting" && gameplayHandoffError && (
          <div className={styles.preloadAudioState} role="alert">
            <small className={styles.preloadAudioError}>Chưa xác minh được âm thanh. Hãy bấm Sẵn sàng / Bắt đầu lại. {gameplayHandoffError}</small>
          </div>
        )}
        {readyFailure && room.status === "waiting" && viewer.kind === "human" && viewer.role === "guest" && (
          <div className={styles.preloadAudioState} role="alert" data-testid="ready-recovery">
            <small className={styles.preloadAudioError}>{readyFailure.message}</small>
            {!mountedControl&&<button className={styles.preloadAudioButton} type="button" data-testid="retry-ready" disabled={readyIntentPending}
              onClick={() => requestReady(readyFailure.desiredReady)}>THỬ GỬI {readyFailure.desiredReady ? "READY" : "NOT READY"} LẠI</button>}
          </div>
        )}

        {goldenEntry ? (
          <div className={styles.goldenDock} data-testid="waiting-room-golden-dock">
            {visualPreset === "sketch" && <GoldenWaitingDockSkin />}
            {slotDock}{dockCards}{footerControls}
          </div>
        ) : footerControls}

        {goldenEntry ? (
          <dialog className={panel === "stage" ? `${styles.goldenPicker} ${styles.stageDialog}` : styles.goldenPicker} ref={goldenPickerRef}
            aria-label={panel === "song" ? "Chọn nhạc" : panel === "stage" ? "Chọn sân khấu" : "Người chơi"}
            onCancel={event => { event.preventDefault(); closePicker(); }}
            onClick={event => { if (event.target === event.currentTarget) closePicker(); }}>
            {panel && !resultsReadOnly && renderPanel()}
          </dialog>
        ) : panel && !resultsReadOnly && (
          <div className={styles.overlay} role="presentation" onMouseDown={event => {
            if (event.target === event.currentTarget) setPanel(null);
          }}>{renderPanel()}</div>
        )}

        <div className={styles.safeBottom} />
      </section>
    </main>
    {performanceDiagnostics && hasVerifiedRoomOnce && canonicalVerified && !leftRoom
      && room.status === "waiting" && !matchStartSession && !resultsReadOnly
      && performanceDiagnostics.completedRemotePresentationJson() !== null && (
        <PerformanceDiagnosticsOverlay diagnostics={performanceDiagnostics} allowCopy completedOnly />
      )}
    </>
  );
}
