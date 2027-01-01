"use client";
import { useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { textFieldFocus } from "../textFieldFocus";
import type { RoomState } from "../../multiplayer/types";
import { getCharacterCatalogEntry } from "../character/character-catalog";
import { isEntryRoomId, type EntryIdentity } from "./entry-session";
import { mountedAdmissionRequested,probeOwnMountedEntryMode } from "../../multiplayer/mounted-waiting-dispatcher";
import {readRoomEntrySelection} from "../../multiplayer/room-entry-mode";
import { createBrowserAdmissionOwner } from "../../multiplayer/mounted-admission-client";
import { parseM3LobbyAppearance } from "../character/m3-lobby-appearance";
import { getRoomStagePresentation } from "../multiplayer/stage-picker-thumbnails";
import CurrencyIcon from "../CurrencyIcon";
import styles from "./RoomBrowser.module.css";
import RoomProfileAvatar from "./RoomProfileAvatar";
import OwnProfileOverlay from "./OwnProfileOverlay";
import DashboardPulseMenu from "./DashboardPulseMenu";
import EntryLoadingScreen from "./EntryLoadingScreen";
import {useRoomDepartureLoading} from "./RoomDepartureLoadingProvider";
import { readPerformanceDiagnosticsOptIn } from "../diagnostics/performance-diagnostics-opt-in";
import { BOSS_ROOM_MODE,BOSS_ROOM_PROTOCOL,BOSS_ONLINE_TEST_CLIENT_ENABLED,BOSS_ROOM_AVATAR } from "../../multiplayer/boss-room-contract";

type RoomSummary = { roomId: string; roomName: string; modeId: string; playerCount: number; maxPlayers: number; openSlots: number };
type RoomResponse = { ok: boolean; error?: string; conflict?: boolean; snapshot?: RoomState };
type Section = "rooms" | "friends" | "shop" | "bag";
type Filter = "all" | "solo" | "team" | "playing";
type IconName = "home" | "shop" | "bag" | "friends" | "plus" | "person" | "refresh" | "enter" | "sparkle" | "music" | "settings";
type DisplayRoom = { id: string; title: string; players: number; capacity: number; full: boolean; mode: "solo" | "team" | "boss" };
const QA_M3_PROFILE_CACHE_WITNESS = process.env.NEXT_PUBLIC_VERCEL_ENV === "preview"
  && process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF === "pc1-preview/dm37-qa-b920bc8"
  && process.env.NEXT_PUBLIC_VERCEL_GIT_REPO_ID === "1346275720";
type QaM3WarmupWitness = {
  participantId: string;
  appearance: string;
  status: "warming" | "ready" | "partial";
  cached: number;
  total: number;
};
const API = "/api/multiplayer/room";
// Opt-in, document-local timings only. No identity, URL, storage or requests.
function markEntryPerf(step: "profile-request"|"profile-receipt"|"player-warmup-settled"|"boss-warmup-settled"|"dashboard-committed") {
  try {
    const name="danceup:entry:"+step;
    performance.clearMarks(name);
    performance.mark(name);
  } catch { /* diagnostics never affect entry */ }
}
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CREATE_MODES = [
  { id: "solo-easy-battle", label: "Pop tự do", note: "Solo Easy · Chơi được", available: true },
  { id: "ballroom-preview", label: "Khiêu vũ", note: "Mode mẫu · Sắp ra mắt", available: false },
  { id: BOSS_ROOM_MODE, label: "Boss hiện đại", note: BOSS_ONLINE_TEST_CLIENT_ENABLED ? "Phòng Boss · Chơi được" : "Sắp ra mắt", available: BOSS_ONLINE_TEST_CLIENT_ENABLED },
] as const;
type CreateModeId = (typeof CREATE_MODES)[number]["id"];
const NAV: { id: Section; label: string; icon: IconName }[] = [
  { id: "rooms", label: "Phòng", icon: "home" },
  { id: "shop", label: "Shop", icon: "shop" },
  { id: "bag", label: "Túi đồ", icon: "bag" },
  { id: "friends", label: "Bạn bè", icon: "friends" },
];

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const art: Record<IconName, ReactNode> = {
    home: <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z" />,
    shop: <><path d="M3 4h2l2 12h12l2-9H6" /><circle cx="9" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></>,
    bag: <><path d="M5 8h14l2 13H3L5 8Z" /><path d="M9 9V6a3 3 0 0 1 6 0v3" /></>,
    friends: <><circle cx="9" cy="7" r="3" /><path d="M3 20v-2a6 6 0 0 1 12 0v2M17 11a3 3 0 1 0-1-6M18 14c2.5.5 4 2 4 5v1" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    person: <><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5 9a8 8 0 0 1 13-3l2 1M4 17l2 1a8 8 0 0 0 13-3" /></>,
    enter: <path d="m10 7 5 5-5 5M4 12h11M19 4h2v16h-2" />,
    sparkle: <path d="m12 2 2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2L12 2Z" />,
    music: <><path d="M9 19V5l12-2v14M9 8l12-2" /><circle cx="6" cy="19" r="3" /><circle cx="18" cy="17" r="3" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M10 2h4l.6 2.4 2 1.1 2.3-.9 2 3.5-1.9 1.7v2.3l1.9 1.7-2 3.5-2.3-.9-2 1.1L14 20h-4l-.6-2.4-2-1.1-2.3.9-2-3.5L5 12.2V9.9L3.1 8.2l2-3.5 2.3.9 2-1.1L10 2Z" /></>,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{art[name]}</svg>;
}
function RoomCover({ src }: { src?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return (
    <span className={styles.coverPlaceholder} aria-hidden="true">
      <svg width="30" height="24" viewBox="0 0 30 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M2 4h26v16H2zM3 4l4 7-4 9M27 4l-4 7 4 9M7 16h16M11 16l4-8 4 8" />
      </svg>
    </span>
  );
  return (
    // eslint-disable-next-line @next/next/no-img-element -- reuse the four W12 optimized, same-origin WebPs
    <img alt="" width="384" height="160" decoding="async" className={styles.coverScene}
      src={src} onError={() => setFailed(true)} />
  );
}

// Keep previews separate from the list contract. Only the current visible
// cards are queried; a projection failure never disables a room action.
function useVisibleRoomStages(rooms: RoomSummary[], displayed: DisplayRoom[], enabled: boolean) {
  const scroller = useRef<HTMLDivElement>(null);
  const [projection, setProjection] = useState<{
    source: RoomSummary[]; stages: Map<string, ReturnType<typeof getRoomStagePresentation>>; checked: Set<string>;
  }>();
  // Keep last confirmed images while refreshing surviving rows. Removed
  // rooms are evicted immediately; a new null/miss clears the old image.
  const beginRefresh = useCallback((source: RoomSummary[]) => {
    setProjection(previous => ({
      source, checked: new Set<string>(),
      stages: new Map(source.map(room => [room.roomId, previous?.stages.get(room.roomId)])),
    }));
  }, []);

  useEffect(() => {
    const list = scroller.current;
    if (!enabled || !list || !displayed.length || projection?.source !== rooms || typeof IntersectionObserver === "undefined") return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(entries => {
      const ids = entries.flatMap(entry => {
        const id = (entry.target as HTMLElement).dataset.roomId;
        return entry.isIntersecting && id && isEntryRoomId(id) && !projection.checked.has(id) ? [id] : [];
      });
      if (!ids.length) return;
      observer.disconnect();
      const batch = [...new Set(ids)].slice(0, 8);
      const next = new Map(projection.stages);
      batch.forEach(id => next.set(id, undefined));
      void (async () => {
        try {
          const response = await fetch(API + "?browse=stages&ids=" + batch.join(","), {
            cache: "no-store", signal: controller.signal,
          });
          if (response.ok) {
            const data = await response.json() as {ok: boolean; stages?: { roomId: string; selectedStageId: string | null }[]};
            if (data.ok && Array.isArray(data.stages)) {
              for (const row of data.stages) {
                if (batch.includes(row.roomId)) next.set(row.roomId, getRoomStagePresentation(row.selectedStageId));
              }
            }
          }
        } catch { /* Keep neutral covers until the next canonical refresh. */ }
        if (!controller.signal.aborted) setProjection(current => current === projection
          ? { source: rooms, stages: next, checked: new Set([...projection.checked, ...batch]) } : current);
      })();
    }, { root: list });
    list.querySelectorAll("[data-room-id]").forEach(card => observer.observe(card));
    return () => { observer.disconnect(); controller.abort(); };
  }, [rooms, displayed, enabled, projection]);
  return { scroller, stages: projection?.stages, beginRefresh };
}

async function readResponse(response: Response): Promise<RoomResponse> {
  const data = await response.json() as RoomResponse;
  if (!response.ok || !data.ok || !data.snapshot) throw new Error(data.error ?? `Room request failed (${response.status})`);
  return data;
}
const isTeamMode = (modeId: string) => modeId.toLowerCase().includes("team");

export default function RoomBrowser() {
  const departureLoading=useRoomDepartureLoading();
  const clearDepartureLoading=departureLoading?.clear;
  const roomDescriptionPrefix = useId();
  const [identity, setIdentity] = useState<EntryIdentity | null>(null);
  const [qaM3Warmup, setQaM3Warmup] = useState<QaM3WarmupWitness | null>(null);
  const [accountState, setAccountState] = useState<"checking" | "account" | "error">("checking");
  const [initialized, setInitialized] = useState(false);
  const entryPerfRef = useRef(false);
  const entryWarmupStopped = useRef(false);
  useLayoutEffect(()=>{
    if(initialized){
      if(entryPerfRef.current) markEntryPerf("dashboard-committed");
      clearDepartureLoading?.();
    }
  },[initialized,clearDepartureLoading]);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [unconfirmedRooms, setUnconfirmedRooms] = useState<Map<string, number>>(() => new Map());
  const [roomName, setRoomName] = useState("");
  const [createMode, setCreateMode] = useState<CreateModeId>("solo-easy-battle");
  const [joinId, setJoinId] = useState("");
  const [loading, setLoading] = useState(false);
  const admissionBusyText = "Đang xác nhận yêu cầu phòng…";
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [admissionNotice,setAdmissionNotice]=useState("");
  const [browseError, setBrowseError] = useState("");
  const [dashboardHint, setDashboardHint] = useState(false);
  const [pulseMenuFor, setPulseMenuFor] = useState<EntryIdentity | null>(null);
  const pulseMenuTrigger=useRef<HTMLButtonElement>(null);
  const [profileOpenFor, setProfileOpenFor] = useState<EntryIdentity | null>(null);
  const [portraitJobs, setPortraitJobs] = useState<ReadonlySet<symbol>>(() => new Set());
  const onPortraitJobChange = useCallback((token: symbol, active: boolean) => {
    setPortraitJobs(previous => {
      if (previous.has(token) === active) return previous;
      const next = new Set(previous);
      if (active) next.add(token); else next.delete(token);
      return next;
    });
  }, []);
  const portraitRendererIdle = portraitJobs.size === 0;
  const profileTrigger = useRef<HTMLButtonElement>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  // Exact in-memory own authenticated identity only; never adopt a guest or stale account.
  const profileOverlayOpen = profileOpenFor !== null && profileOpenFor === identity
    && accountState === "account" && !loggingOut && !loading;
  const pulseMenuOpen=pulseMenuFor!==null&&pulseMenuFor===identity&&accountState==="account"&&!loggingOut&&!loading&&!profileOverlayOpen;
  const [section, setSection] = useState<Section>("rooms");
  const [filter, setFilter] = useState<Filter>("all");
  const [createOpen, setCreateOpen] = useState(false);
  useEffect(()=>{if(pulseMenuFor&&(!pulseMenuOpen||createOpen))setPulseMenuFor(null)},[pulseMenuFor,pulseMenuOpen,createOpen]);
  const browserRef = useRef<HTMLElement>(null);
  const roomHeadingRef = useRef<HTMLHeadingElement>(null);
  const quickJoinRef = useRef<HTMLButtonElement>(null);
  const rejectedJoinFocus = useRef<{ roomId: string; origin: "code" | "card" } | null>(null);
  const createDialog = useRef<HTMLDialogElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const createSubmitRef = useRef<HTMLButtonElement>(null);
  const recoveryFocusRef = useRef(false);
  const previousLoadingRef = useRef(false);
  const mountedAdmissionRef = useRef<ReturnType<typeof createBrowserAdmissionOwner>>(null);
  const mountedLifeRef = useRef({epoch:0,active:true,identity});
  if(mountedLifeRef.current.identity!==identity){
    mountedLifeRef.current.epoch++;
    mountedLifeRef.current.identity=identity;
    mountedAdmissionRef.current?.invalidate();mountedAdmissionRef.current=null;
  }
  const revokeMountedAdmission=()=>{
    mountedLifeRef.current.active=false;mountedLifeRef.current.epoch++;
    mountedAdmissionRef.current?.invalidate();mountedAdmissionRef.current=null;
  };
  useEffect(()=>{
    if(!mountedAdmissionRequested())return;
    mountedLifeRef.current.active=true;mountedLifeRef.current.epoch++;
    window.addEventListener("pagehide",revokeMountedAdmission);
    return()=>{window.removeEventListener("pagehide",revokeMountedAdmission);revokeMountedAdmission();};
  },[]);
  const mountedOwner=()=>{
    const life=mountedLifeRef.current,epoch=life.epoch,actor=identity;
    if(!mountedAdmissionRequested()||!actor||!life.active)return null;
    if(!mountedAdmissionRef.current)mountedAdmissionRef.current=createBrowserAdmissionOwner(actor.participantId,
      ()=>life.active&&life.epoch===epoch&&life.identity===actor&&document.visibilityState==="visible");
    return mountedAdmissionRef.current;
  };
  const finishMountedAdmission=(owner:NonNullable<ReturnType<typeof createBrowserAdmissionOwner>>,result:Awaited<ReturnType<NonNullable<ReturnType<typeof createBrowserAdmissionOwner>>["begin"]>>)=>{
    if(mountedAdmissionRef.current!==owner||!owner.isCurrent())return;
    if(result.kind==="verified"){window.location.assign("/rooms/"+encodeURIComponent(result.roomId));return;}
    if(result.kind==="released"){setError("");setAdmissionNotice("Phòng cũ đã đóng và yêu cầu tham gia gốc chưa thành công. Bạn có thể chọn phòng mới.");setLoading(false);return;}
    setError("Chưa xác minh kết quả vào phòng. Hãy kiểm tra biên nhận gốc, không thử tạo/tham gia mới.");
    setLoading(false);
  };
  const reconcileMountedAdmission=async()=>{
    if(loading)return;
    const owner=mountedOwner();if(!owner)return;
    recoveryFocusRef.current=true;
    setLoading(true);setError("");setAdmissionNotice("");finishMountedAdmission(owner,await owner.reconcile());
  };


  useEffect(() => {
    const dialog = createDialog.current;
    if (createOpen && dialog && !dialog.open) dialog.showModal();
    if (!createOpen && dialog?.open) dialog.close();
  }, [createOpen, loading]);

  useEffect(() => {
    const completed = previousLoadingRef.current && !loading;
    previousLoadingRef.current = loading;
    if (!completed) return;
    const restoreReceipt = recoveryFocusRef.current;
    recoveryFocusRef.current = false;
    const dialog = createDialog.current;
    if (document.activeElement !== document.body && document.activeElement !== document.documentElement
      && document.activeElement !== dialog) return;
    const receipt = restoreReceipt
      ? (createOpen ? dialog : browserRef.current)?.querySelector<HTMLButtonElement>('[data-testid="entry-reconcile-admission"]')
      : null;
    const target = receipt && !receipt.disabled ? receipt : createOpen && dialog?.open
      ? createSubmitRef.current : restoreReceipt ? roomHeadingRef.current : null;
    if (target && !(target instanceof HTMLButtonElement && target.disabled)) target.focus();
  }, [createOpen, loading, error]);

  const closeCreate = () => {
    if (loading) return;
    setError("");
    setCreateOpen(false);
  };

  const displayRooms = useMemo(() => {
    return rooms.map((room): DisplayRoom => ({
      id: room.roomId, title: room.roomName,
      players: room.playerCount, capacity: room.maxPlayers,
      full: room.openSlots < 1,
      mode: room.modeId===BOSS_ROOM_MODE?"boss":isTeamMode(room.modeId) ? "team" : "solo",
    })).filter(room => filter === "all" || filter === room.mode);
  }, [rooms, filter]);
  const { scroller, stages, beginRefresh } = useVisibleRoomStages(rooms, displayRooms,
    initialized && !!identity && !loading && section === "rooms");
  const refreshSequence = useRef(0);
  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    setRefreshing(true);
    try {
      const response = await fetch(API + "?browse=1", { cache: "no-store" });
      const data = await response.json() as { ok: boolean; rooms?: RoomSummary[]; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? "Không tải được phòng.");
      if (sequence !== refreshSequence.current) return;
      const nextRooms = data.rooms ?? [];
      setRooms(nextRooms);
      // A browse already in flight when a join was rejected cannot restore availability.
      setUnconfirmedRooms(previous => {
        const remaining = new Map([...previous].filter(([, cutoff]) => sequence <= cutoff));
        return remaining.size === previous.size ? previous : remaining;
      });
      beginRefresh(nextRooms);
      // Background list refresh must not dismiss an account or room-action error.
      setBrowseError("");
    } catch (cause) {
      if (sequence === refreshSequence.current) setBrowseError(cause instanceof Error ? cause.message : "Không tải được danh sách phòng.");
    } finally { if (sequence === refreshSequence.current) setRefreshing(false); }
  }, [beginRefresh]);
  useEffect(() => {
    const diagnosticsEnabled = readPerformanceDiagnosticsOptIn();
    entryPerfRef.current = QA_M3_PROFILE_CACHE_WITNESS && diagnosticsEnabled;
    entryWarmupStopped.current = false;
    let cancelled = false;
    const canWarm = () => !cancelled && !entryWarmupStopped.current
      && document.visibilityState === "visible" && navigator.onLine !== false;
    const mark = (step: Parameters<typeof markEntryPerf>[0]) => {
      if(entryPerfRef.current && !cancelled) markEntryPerf(step);
    };
    if (QA_M3_PROFILE_CACHE_WITNESS) setQaM3Warmup(null);
    const params = new URLSearchParams(window.location.search);
    setJoinId(params.get("room")?.trim() ?? "");
    void (async () => {
      try {
        // The own-character endpoint verifies the current session and returns
        // its authenticated owner ID from the same server-side session.
        // An auth probe is needed only to distinguish a denied profile from
        // a confirmed signed-out account; it never authorizes a denied profile.
        mark("profile-request");
        const saved = await fetch("/api/account/character", {
          credentials: "same-origin", cache: "no-store",
        });
        if (cancelled) return;
        if (saved.status === 401) {
          const authResponse = await fetch("/api/auth", { credentials: "same-origin", cache: "no-store" });
          if (!authResponse.ok) throw new Error("Không thể xác minh tài khoản.");
          const auth = await authResponse.json() as { authenticated?: boolean; user?: unknown } | null;
          if (cancelled) return;
          if (auth?.authenticated === false && auth.user === null) {
            cancelled = true;
            window.location.replace("/auth?next=" + encodeURIComponent("/rooms" + window.location.search));
            return;
          }
          throw new Error("Không xác minh được nhân vật tài khoản.");
        }
        if (!saved.ok) throw new Error("Không tải được nhân vật tài khoản.");
        const data = await saved.json() as { ok?: boolean; ownerId?: unknown; profile?: EntryIdentity["profile"] | null } | null;
        if (cancelled) return;
        const userId = data?.ownerId;
        if (data?.ok !== true || typeof userId !== "string" || !ACCOUNT_ID.test(userId) || (data.profile !== null &&
            (typeof data.profile?.characterAssetId !== "string" ||
              !getCharacterCatalogEntry(data.profile.characterAssetId)?.m3RigFamily))) {
          throw new Error("Không xác minh được nhân vật tài khoản.");
        }
        mark("profile-receipt");
        setAccountState("account");
        setIdentity(data.profile ? { participantId: "player-" + userId, profile: data.profile } : null);
        if (data.profile) {
          void refresh();
          const catalog = getCharacterCatalogEntry(data.profile.characterAssetId);
          const look = catalog?.m3RigFamily
            ? parseM3LobbyAppearance(catalog.id, data.profile) : null;
          if (look) {
            // Start a small, non-blocking immutable-asset warm-up for the
            // server-authoritative account look only. No profile/PII is
            // stored in Cache Storage. Completed cache entries may be used
            // after document navigation; in-flight JS is document-local.
            const witnessIdentity = QA_M3_PROFILE_CACHE_WITNESS
              ? { participantId: "player-" + userId, appearance: JSON.stringify(look) } : null;
            if (witnessIdentity) setQaM3Warmup({ ...witnessIdentity,
              status: "warming", cached: 0, total: 0 });
            void import("../character/m3-asset-cache")
              .then(async module => {
                if (!canWarm() || !("caches" in window)) {
                  if(witnessIdentity && !cancelled && !entryWarmupStopped.current)
                    setQaM3Warmup({ ...witnessIdentity, status:"partial", cached:0, total:0 });
                  return;
                }
                const completedKeys = new Set<string>();
                const results = await Promise.allSettled([
                  module.warmM3AppearanceAssets(catalog!.id, look, { shouldContinue: canWarm, completedKeys }),
                  module.warmM3GreetingAsset(),
                ]);
                if(cancelled) return;
                if(results[0].status === "fulfilled" && canWarm()) mark("player-warmup-settled");
                // Observe only the player's cache; a slow optional witness
                // must not hold up the next background job.
                if(witnessIdentity) void module.inspectM3AppearanceCache(catalog!.id, look)
                  .then(check => {
                    if(cancelled || entryWarmupStopped.current) return;
                    const complete = results[0].status === "fulfilled"
                      && check.total > 0 && check.cached === check.total;
                    setQaM3Warmup({ ...witnessIdentity, status: complete ? "ready" : "partial",
                      cached: check.cached, total: check.total });
                  }).catch(() => {
                    if(!cancelled && !entryWarmupStopped.current)
                      setQaM3Warmup({ ...witnessIdentity, status: "partial", cached: 0, total: 0 });
                  });
                // The closed Boss look is public artwork, not a room actor.
                // Only start after the player's two byte workers have settled.
                // Cache keys shared with the player are never fetched twice by
                // this speculative pass, even if cache persistence failed.
                if (!BOSS_ONLINE_TEST_CLIENT_ENABLED || results[0].status !== "fulfilled" || !canWarm()) return;
                const connection = (navigator as Navigator & {connection?: {saveData?: boolean; effectiveType?: string}}).connection;
                if(connection?.saveData || connection?.effectiveType==="slow-2g" || connection?.effectiveType==="2g") return;
                const bossLook = parseM3LobbyAppearance(BOSS_ROOM_AVATAR.characterAssetId, BOSS_ROOM_AVATAR.m3Appearance);
                if(!bossLook) return;
                try {
                  await module.warmM3AppearanceAssets(BOSS_ROOM_AVATAR.characterAssetId, bossLook,
                    { shouldContinue: canWarm, completedKeys, maxWorkers: 1 });
                  if(canWarm()) mark("boss-warmup-settled");
                } catch { /* normal room loading retries assets on demand */ }
              })
              .catch(() => {
                if (witnessIdentity && !cancelled && !entryWarmupStopped.current) {
                  setQaM3Warmup({ ...witnessIdentity, status: "partial", cached: 0, total: 0 });
                }
                /* Waiting Room can retry via normal asset loading. */
              });
          }
        }
      } catch (cause) {
        if (cancelled) return;
        setIdentity(null);
        setAccountState("error");
        setError(cause instanceof Error ? cause.message : "Không xác minh được tài khoản.");
      } finally {
        if (!cancelled) setInitialized(true);
      }
    })();
    return () => { cancelled = true; };
  }, [refresh]);
  useEffect(() => {
    if (!identity) return;
    const refreshVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    const timer = window.setInterval(refreshVisible, 30_000);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("pageshow", refreshVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("pageshow", refreshVisible);
    };
  }, [identity, refresh]);

  const logout = async () => {
    if (loading || loggingOut || accountState !== "account") return;
    entryWarmupStopped.current=true;
    if(mountedAdmissionRequested())revokeMountedAdmission();
    setProfileOpenFor(null);
    setLoggingOut(true);
    setError("");
    try {
      const response = await fetch("/api/auth", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "logout" }),
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) throw new Error(result.error ?? "Đăng xuất không thành công.");
      // Navigation destroys all account-specific in-memory profile state. The
      // guest browser identity is not promoted into this account's profile.
      setIdentity(null);
      window.location.replace("/auth");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể đăng xuất.");
      setLoggingOut(false);
    }
  };

  const roomAvatarLook = () => {
    if (!identity) return null;
    const entry = getCharacterCatalogEntry(identity.profile.characterAssetId);
    if (!entry?.m3RigFamily) return undefined;
    const look = parseM3LobbyAppearance(entry.id, identity.profile);
    if (!look) throw new Error("Diện mạo M3 đã lưu không hợp lệ. Hãy quay lại Tạo hình.");
    return look;
  };
  const create = async () => {
    if (!identity || loading) return;
    const officialBoss=createMode===BOSS_ROOM_MODE&&BOSS_ONLINE_TEST_CLIENT_ENABLED;
    if (createMode !== "solo-easy-battle" && !officialBoss) return;
    if(officialBoss&&!mountedAdmissionRequested()){setError("Phòng Boss cần luồng xác minh phòng mới.");return;}
    const title = roomName.trim() || `Phòng của ${identity.profile.name}`;
    entryWarmupStopped.current=true;
    setLoading(true); setError(""); setAdmissionNotice("");
    try {
      if(mountedAdmissionRequested()){
        const owner=mountedOwner();
        if(!owner)throw Error("Chưa xác minh phiên tạo phòng.");
        finishMountedAdmission(owner,await owner.begin({operation:"create",roomId:null,expectedRevision:0,
          intent:{displayName:identity.profile.name,characterAssetId:identity.profile.characterAssetId,
            m3Appearance:roomAvatarLook(),roomName:title,modeId:officialBoss?BOSS_ROOM_MODE:"solo-easy-battle",
             ...(officialBoss?{bossProtocol:BOSS_ROOM_PROTOCOL}:{})}}));return;
      }
      const result = await readResponse(await fetch(API, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create", participantId: identity.participantId,
          displayName: identity.profile.name, characterAssetId: identity.profile.characterAssetId,
          m3Appearance: roomAvatarLook(), roomName: title,
          modeId: createMode,
        }),
      }));
      window.location.assign("/rooms/" + encodeURIComponent(result.snapshot!.roomId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không tạo được phòng.");
      setLoading(false);
    }
  };
  useEffect(() => {
    const recovery = rejectedJoinFocus.current;
    if (loading || !recovery) return;
    rejectedJoinFocus.current = null;
    // Busy controls can lose focus. Recover only if focus was lost,
    // preserving any new focus and never opening a mobile keyboard by force.
    if (document.activeElement !== document.body && document.activeElement !== document.documentElement) return;
    const launcher = recovery.origin === "code" ? quickJoinRef.current
      : browserRef.current?.querySelector<HTMLButtonElement>(
        `[data-room-id="${CSS.escape(recovery.roomId)}"] button`,
      );
    (launcher && !launcher.disabled ? launcher : roomHeadingRef.current)?.focus();
  }, [loading, error]);

  const join = async (value: string, origin: "code" | "card") => {
    if (!identity || loading) return;
    const roomId = value.trim();
    if (!isEntryRoomId(roomId)) {
      setError("Mã phòng không hợp lệ. Hãy chọn phòng từ danh sách.");
      return;
    }
    entryWarmupStopped.current=true;
    setLoading(true); setError(""); setAdmissionNotice("");
    try {
      const classify=mountedAdmissionRequested();
      const owner=classify?mountedOwner():null;
      const stillCurrent=()=>!!owner&&mountedAdmissionRef.current===owner&&owner.isCurrent();
      let first:Awaited<ReturnType<typeof readRoomEntrySelection>>=null;
      if(classify){
        if(!owner?.mayBegin())throw Error("Chưa xác minh biên nhận gốc. Không gửi yêu cầu mới.");
        const prior=await probeOwnMountedEntryMode(roomId,identity.participantId,stillCurrent);
        if(!stillCurrent()||!owner.mayBegin()||prior==="blocked")throw Error("Chưa xác minh quyền tham gia hiện tại.");
        if(prior==="mounted"){window.location.assign("/rooms/"+encodeURIComponent(roomId));return;}
        first=await readRoomEntrySelection(roomId);
        if(!first||!stillCurrent()||!owner.mayBegin())throw Error("Chưa xác minh chế độ phòng.");
        if(first.mode.controlMode==="mounted"){
          const snapshot=first.snapshot;
          const isBoss=snapshot.modeId===BOSS_ROOM_MODE;
          if(isBoss&&!BOSS_ONLINE_TEST_CLIENT_ENABLED)throw Error("Bản này chưa hỗ trợ phòng Boss.");
          if(snapshot.status!=="waiting"||snapshot.participants.some(p=>p.participantId===identity.participantId))
            throw Error("Không thể cấp lại quyền tham gia. Hãy kiểm tra biên nhận gốc.");
          const free=snapshot.slots.find(slot=>slot.state==="open"&&slot.slotIndex>0&&slot.slotIndex<5);
          if(!free)throw Error("Phòng đã đầy hoặc không có slot mở.");
          finishMountedAdmission(owner,await owner.begin({operation:"join",roomId,expectedRevision:snapshot.revision,
            intent:{displayName:identity.profile.name,characterAssetId:identity.profile.characterAssetId,
              m3Appearance:roomAvatarLook(),slotIndex:free.slotIndex,
               ...(isBoss?{bossProtocol:BOSS_ROOM_PROTOCOL}:{})}}));return;
        }
      }
      for (let attempt = 0; attempt < 4; attempt++) {
        let snapshot:RoomState;
        if(classify){
          const pair=attempt===0?first:await readRoomEntrySelection(roomId);
          if(!pair||pair.mode.controlMode!=="legacy"||!stillCurrent()||!owner?.mayBegin())throw Error("Chế độ phòng đã thay đổi hoặc chưa xác minh.");
          snapshot=pair.snapshot;
        }else{
          const response=await readResponse(await fetch(API+"?roomId="+encodeURIComponent(roomId),{cache:"no-store"}));
          snapshot=response.snapshot!;
        }
        const existing = snapshot.participants.find(member => member.participantId === identity.participantId);
        if (existing) {
          if (existing.kind !== "human") throw new Error("Participant không hợp lệ.");
          window.location.assign("/rooms/" + encodeURIComponent(roomId));
          return;
        }
        if (snapshot.status !== "waiting") {
          const cutoff = refreshSequence.current;
          setUnconfirmedRooms(previous => new Map(previous).set(roomId, cutoff));
          throw new Error("Phòng đã bắt đầu.");
        }
        const free = snapshot.slots.find(slot => slot.state === "open" && slot.slotIndex > 0 && slot.slotIndex < 5);
        if (!free) throw new Error("Phòng đã đầy hoặc không có slot mở.");
        const joined = await readResponse(await fetch(API, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "join", roomId, expectedRevision: snapshot.revision,
            participantId: identity.participantId, displayName: identity.profile.name,
            slotIndex: free.slotIndex, characterId: identity.profile.characterAssetId,
            characterAssetId: identity.profile.characterAssetId,
            m3Appearance: roomAvatarLook(),
          }),
        }));
        if (joined.conflict) continue;
        if (!joined.snapshot!.participants.some(member => member.participantId === identity.participantId)) {
          throw new Error("Room join chưa được xác nhận.");
        }
        window.location.assign("/rooms/" + encodeURIComponent(roomId));
        return;
      }
      throw new Error("Phòng thay đổi liên tục. Vui lòng thử lại.");
    } catch (cause) {
      rejectedJoinFocus.current = { roomId, origin };
      setError(cause instanceof Error ? cause.message : "Không thể tham gia phòng.");
      setLoading(false);
    }
  };

  if (!initialized) return departureLoading?.active?null:<EntryLoadingScreen phase="session" />;
  // Keep the original launcher and its modal mounted during admission. The
  // destination document owns the single room-loading artwork.
  if (!identity) return (
    <main className={styles.shell}>
      <section className={styles.onboarding}>
        <span className={styles.brand}>AUDITION <em>MOBILE</em></span>
        <span className={styles.onboardingSymbol}><Icon name="sparkle" size={38} /></span>
        <h1>{accountState === "error" ? "Không thể tải tài khoản" : "Hãy tạo nhân vật trước"}</h1>
        <p>{accountState === "account"
          ? "Tài khoản chưa có nhân vật M3. Hãy tạo nhân vật duy nhất của bạn."
          : accountState === "error" ? error : "Hãy đăng nhập để vào sảnh phòng."}</p>
        <a className={styles.onboardingButton} href={accountState === "error" ? "/auth" : "/character/create"}>
          {accountState === "error" ? "Tài khoản" : "Tạo nhân vật"}
        </a>
      </section>
    </main>
  );

  const isRoomSection = section === "rooms";
  const sectionLabel = section === "friends" ? "Bạn bè" : section === "shop" ? "Shop" : "Túi đồ";

  // Keep the authenticated profile witness in memory; expose only the
  // cache state and counts, never participant identity or appearance.
  const qaCurrentWarmup = QA_M3_PROFILE_CACHE_WITNESS && accountState === "account"
    && !loggingOut && qaM3Warmup?.participantId === identity.participantId
    && qaM3Warmup.appearance === JSON.stringify(parseM3LobbyAppearance(identity.profile.characterAssetId, identity.profile))
    ? qaM3Warmup : null;
  return (
    <main ref={browserRef} className={styles.shell} data-testid="entry-room-browser"
      data-qa-m3-profile-cache={qaCurrentWarmup?.status}
      data-qa-m3-profile-cached={qaCurrentWarmup?.cached}
      data-qa-m3-profile-total={qaCurrentWarmup?.total}>
      <div className={styles.app}>
        <div className={styles.content} inert={loading || undefined}>
          <header className={styles.playerBar}>
            <div className={styles.player}>
              <button ref={profileTrigger} type="button" className={styles.avatar} data-testid="profile-dashboard-trigger"
                aria-expanded={profileOverlayOpen} aria-haspopup="dialog" aria-label="Thông tin nhân vật"
                disabled={loading || loggingOut || accountState !== "account"} onClick={() => { if (loading) return; setDashboardHint(true); setProfileOpenFor(identity); }}>
                <RoomProfileAvatar profile={identity.profile} active={!loading && !loggingOut && !profileOverlayOpen}
                  onPortraitJobChange={onPortraitJobChange} />
              </button>
              <strong title={identity.profile.name}>{identity.profile.name}</strong>
            </div>
            <span className={styles.brandMark}>
              {/* eslint-disable-next-line @next/next/no-img-element -- small transparent, immutable runtime logo */}
              <img src="/danceup-entry/danceup-logo-v1.png" alt="DanceUp" width={404} height={248} />
            </span>
            <div className={styles.wallet} aria-label="Tiền tệ chưa khả dụng">
              <span><CurrencyIcon kind="coin" /> —<span className={styles.srOnly}> Coin chưa khả dụng</span></span>
              <span><CurrencyIcon kind="gem" /> —<span className={styles.srOnly}> Gem chưa khả dụng</span></span>
              <button type="button" disabled aria-label="Nạp tiền chưa khả dụng"><Icon name="plus" size={15} /></button>
            </div>
          </header>
          {dashboardHint && <div className={styles.notice}>
            <p data-testid="dashboard-coming-soon" role="status">Cấp độ và số dư sẽ được bổ sung sau.</p>
            {accountState === "account" && <button type="button" data-testid="room-browser-logout"
              disabled={loading || loggingOut} onClick={() => void logout()}>{loggingOut ? "Đang thoát…" : "Đăng xuất"}</button>}
          </div>}
          {profileOverlayOpen && <OwnProfileOverlay profile={identity.profile} rendererAvailable={portraitRendererIdle}
            onClose={() => setProfileOpenFor(null)} returnFocusRef={profileTrigger} />}
          {isRoomSection ? <>
            <section className={styles.roomSection} aria-labelledby="room-browser-heading">
              <div className={styles.hero}>
                <span className={styles.crown} aria-hidden="true"><svg viewBox="0 0 30 24" width="28" height="22"><path d="M2 6l7 6L15 2l6 10 7-6-4 14H6Z" fill="currentColor" /></svg></span>
                <h1 id="room-browser-heading" ref={roomHeadingRef} tabIndex={-1}>Danh sách phòng chờ</h1>
                <span aria-hidden="true" className={styles.eyebrow}>WAITING LIST</span>
              </div>
              <nav className={styles.filters} aria-label="Bộ lọc phòng">
                {([["all", "Tất cả"], ["solo", "Solo"], ["team", "Team"], ["playing", "Đang chơi"]] as const).map(([value, label]) => (
                  <button type="button" key={value} aria-pressed={filter === value} className={filter === value ? styles.filterActive : ""}
                    disabled={loading} onClick={() => { if (!loading) setFilter(value); }}>{label}</button>
                ))}
              </nav>
              <form className={styles.joinQuick} {...textFieldFocus} aria-label="Vào phòng bằng mã"
                onSubmit={event => { event.preventDefault(); void join(joinId, "code"); }}>
                <Icon name="enter" size={17} />
                <input aria-label="Mã phòng" data-testid="entry-room-code" maxLength={64} disabled={loading}
                  placeholder="Nhập mã phòng" value={joinId} onChange={event => setJoinId(event.target.value)} />
                <button ref={quickJoinRef} type="submit" disabled={loading || !joinId.trim()}>{loading ? "Đang xác minh…" : "Tham gia"}</button>
              </form>
              <div className={styles.listTools}>
                <button className={styles.refresh} type="button" disabled={loading || refreshing}
                  onClick={() => { if (!loading) void refresh(); }} aria-label="Làm mới danh sách phòng">
                  <Icon name="refresh" size={16} /><span>{refreshing ? "Đang tải…" : "Làm mới"}</span>
                </button>
              </div>
              {browseError && <p className={styles.error} role="alert">{browseError}</p>}
              {!createOpen && error && <p className={styles.error} role="alert">{error}</p>}
              {admissionNotice&&<p role="status">{admissionNotice}</p>}
              {mountedAdmissionRequested()&&!loading&&error&&<button type="button" data-testid="entry-reconcile-admission" onClick={()=>void reconcileMountedAdmission()}>Kiểm tra biên nhận gốc</button>}
              <div ref={scroller} className={styles.roomScroll} role="region" aria-label="Danh sách phòng cuộn" data-testid="entry-room-scroll" tabIndex={0}>
                <div className={styles.roomList}>
                  {displayRooms.map(room => {
                    const stage = stages?.get(room.id);
                    const modeLabel = room.mode==="boss"?"Boss":room.mode === "team" ? "Team" : "Solo";
                    const unconfirmed = unconfirmedRooms.has(room.id);
                    const availabilityLabel = unconfirmed ? "Chưa xác nhận" : room.full ? "Đầy phòng" : "Còn chỗ";
                    const availabilityStyle = unconfirmed ? styles.unknownTag : room.full ? styles.fullTag : styles.waitTag;
                    const descriptionId = roomDescriptionPrefix + "-room-" + room.id;
                    return (
                      <article key={room.id} className={styles.room} data-room-id={room.id}>
                        <button type="button" className={styles.roomAction} data-testid="entry-join-room"
                          disabled={loading || room.full} onClick={() => void join(room.id, "card")}
                          aria-label={`${room.title} · Mã phòng ${room.id}`}
                          aria-describedby={descriptionId}>
                          <span className={styles.cover}>
                            <RoomCover key={stage?.id ?? "neutral"} src={stage?.thumbnail} />
                          </span>
                          <span className={styles.roomDetails}>
                            <strong>{room.title}</strong>
                            <span>{modeLabel} · {room.id}</span>
                            <span className={styles.capacity}>
                              <Icon name="person" size={13} /> {room.players}/{room.capacity}
                              {stage && <span className={styles.stageName} data-testid="room-stage-name">{stage.name}</span>}
                            </span>
                          </span>
                          <span className={availabilityStyle}>{availabilityLabel}</span>
                          <span className={styles.chevron} aria-hidden="true">›</span>
                        </button>
                        <span id={descriptionId} hidden>{`Chế độ ${modeLabel}. ${room.players} trên ${room.capacity} người. ${availabilityLabel}.${stage ? ` Sân khấu ${stage.name}.` : ""}`}</span>
                      </article>
                    );
                  })}
                </div>
                {!browseError && displayRooms.length === 0 && <p className={styles.empty} role="status">
                  {refreshing ? "Đang tải danh sách phòng…" : filter === "playing" ? "Danh sách hiện chưa cung cấp phòng đang chơi."
                    : filter === "all" ? "Chưa có phòng. Hãy tạo phòng để bắt đầu." : "Không có phòng phù hợp với bộ lọc."}
                </p>}
              </div>
            </section>
            <button className={styles.createCard} ref={createTrigger} data-testid="entry-open-create-room" type="button"
              aria-haspopup="dialog" disabled={loading} onClick={() => {
                if (loading) return;
                setRoomName(""); setCreateMode("solo-easy-battle"); setError(""); setCreateOpen(true);
              }}><Icon name="plus" size={23} /> Tạo phòng</button>
          </> : <section className={styles.comingSoon}>
            <Icon name={section === "shop" ? "shop" : section === "bag" ? "bag" : "friends"} size={42} />
            <h1>{sectionLabel}</h1>
            <p>Sắp ra mắt.</p>
            <button type="button" className={styles.backToRooms} disabled={loading} onClick={() => { if (!loading) setSection("rooms"); }}>Trở về danh sách phòng</button>
          </section>}
        </div>
        {loading && !createOpen && <p className={`${styles.admissionBusy} ${styles.admissionBusyLobby}`} role="status" aria-live="polite" aria-atomic="true">{admissionBusyText}</p>}
        <footer className={styles.bottomNav} aria-label="Điều hướng chính" inert={loading || undefined}>
          {NAV.map(item => <button key={item.id} type="button"
            aria-current={section === item.id ? "page" : undefined}
            className={section === item.id ? styles.navActive : ""} disabled={loading} onClick={() => { if (!loading) setSection(item.id); }}>
            <Icon name={item.icon} size={22} /><span>{item.label}</span>
          </button>)}
          <button ref={pulseMenuTrigger} type="button" data-testid="dashboard-menu-trigger" aria-haspopup="dialog" aria-expanded={pulseMenuOpen}
            disabled={loading||loggingOut||accountState!=="account"||createOpen||profileOverlayOpen}
            onClick={()=>setPulseMenuFor(identity)}><Icon name="settings" size={22}/><span>Menu</span></button>
        </footer>
        {pulseMenuOpen&&!createOpen&&<DashboardPulseMenu onClose={()=>setPulseMenuFor(null)} returnFocusRef={pulseMenuTrigger}/>}
        <dialog className={styles.createDialog} ref={createDialog} aria-labelledby="create-room-title"
          onCancel={event => { event.preventDefault(); closeCreate(); }}
          onClose={() => { if (loading) return; setCreateOpen(false); createTrigger.current?.focus(); }}>
          <form onSubmit={event => { event.preventDefault(); if (createOpen) void create(); }} aria-busy={loading}>
            <div className={styles.dialogHeader}>
              <span className={styles.dialogBadge}><Icon name="sparkle" size={26} /></span>
              <div><h2 id="create-room-title">Tạo phòng</h2><p>Thiết lập phòng nhảy của bạn</p></div>
              <button type="button" className={styles.close} aria-label="Hủy tạo phòng" disabled={loading} onClick={closeCreate}>×</button>
            </div>
            <fieldset className={styles.modeGroup} disabled={loading}>
              <legend>Chọn chế độ chơi</legend>
              <div className={styles.modeChoices}>
                {CREATE_MODES.map((mode, index) => (
                  <button key={mode.id} type="button" aria-pressed={createMode === mode.id}
                    className={createMode === mode.id ? styles.modeActive : ""}
                    onClick={() => setCreateMode(mode.id)} data-testid={`entry-mode-${mode.id}`}>
                    <Icon name={index === 0 ? "music" : index === 1 ? "sparkle" : "settings"} size={24} />
                    <strong>{mode.label}</strong>
                    <small>{mode.available ? "Chơi được" : "Sắp ra mắt"}</small>
                  </button>
                ))}
              </div>
              {createMode === BOSS_ROOM_MODE && BOSS_ONLINE_TEST_CLIENT_ENABLED ?
                <p className={styles.modeNotice} role="status">Phòng 5 chỗ: AI Boss tự Ready, có thể mời thêm 3 người.</p>
                : createMode !== "solo-easy-battle" &&
                <p className={styles.modeNotice} role="status">Chế độ này sắp ra mắt. Chọn Pop tự do để tạo phòng.</p>}
            </fieldset>
            {<div className={styles.nameField} {...textFieldFocus}>
              <label htmlFor="roomName">Tên phòng</label>
              <div>
                <input id="roomName" data-testid="entry-room-name" maxLength={32} disabled={loading}
                  placeholder={`Phòng của ${identity.profile.name}`} value={roomName}
                  onChange={event => setRoomName(event.target.value)} />
                <span aria-hidden="true">{roomName.length}/32</span>
              </div>
            </div>}
            {createOpen && error && <p className={styles.error} role="alert">{error}</p>}
            {admissionNotice&&<p role="status">{admissionNotice}</p>}
              {mountedAdmissionRequested()&&!loading&&error&&<button type="button" data-testid="entry-reconcile-admission" onClick={()=>void reconcileMountedAdmission()}>Kiểm tra biên nhận gốc</button>}
            <button className={styles.createCard} data-testid="entry-create-room" ref={createSubmitRef} type="submit"
              disabled={loading || (createMode !== "solo-easy-battle" && !(createMode === BOSS_ROOM_MODE && BOSS_ONLINE_TEST_CLIENT_ENABLED))}>
              <Icon name="plus" size={22} /> {loading ? "Đang xác minh…" : "Tạo phòng"}
            </button>
          </form>
          {loading && createOpen && <p className={styles.admissionBusy} role="status" aria-live="polite" aria-atomic="true">{admissionBusyText}</p>}
        </dialog>
      </div>
    </main>
  );
}
