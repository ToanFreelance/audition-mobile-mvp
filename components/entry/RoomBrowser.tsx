"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { RoomState } from "../../multiplayer/types";
import { getCharacterCatalogEntry } from "../character/character-catalog";
import { resolveGuestEntryIdentity, isEntryRoomId, type EntryIdentity } from "./entry-session";
import { parseM3LobbyAppearance } from "../character/m3-lobby-appearance";
import styles from "./RoomBrowser.module.css";
import RoomProfileAvatar from "./RoomProfileAvatar";
import EntryLoadingScreen from "./EntryLoadingScreen";

type RoomSummary = { roomId: string; roomName: string; modeId: string; playerCount: number; maxPlayers: number; openSlots: number };
type RoomResponse = { ok: boolean; error?: string; conflict?: boolean; snapshot?: RoomState };
type Section = "rooms" | "friends" | "shop" | "bag";
type Filter = "all" | "solo" | "team" | "playing";
type IconName = "home" | "shop" | "bag" | "friends" | "plus" | "person" | "refresh" | "enter" | "sparkle" | "music" | "settings";
type DisplayRoom = { id: string; title: string; players: number; capacity: number; full: boolean; mode: "solo" | "team"; art: number };
const API = "/api/multiplayer/room";
const CREATE_MODES = [
  { id: "solo-easy-battle", label: "Pop tự do", note: "Solo Easy · Chơi được", available: true },
  { id: "ballroom-preview", label: "Khiêu vũ", note: "Mode mẫu · Sắp ra mắt", available: false },
  { id: "boss-preview", label: "Boss hiện đại", note: "Mode mẫu · Sắp ra mắt", available: false },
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
const COVER_PALETTES = [
  ["#0e1249","#6466ff","#d356fc"], ["#171140","#c057fc","#2ee1fd"],
  ["#160a34","#ff6ab3","#ffb34a"], ["#0b123b","#8e72fb","#49a8f5"],
  ["#160d45","#9251fa","#ff72b3"], ["#061738","#21a4e9","#5af3d0"],
] as const;
const COVER_SCENES = [
  "M9 38V9h9v29m3-3V19h8v19m52 0V19h8v16m3 3V9h9v29M35 32V18l20-8 20 8v14",
  "M7 34l20-24 17 27M17 35l12-14 10 16M103 34 83 10 66 37m27-2L81 21 71 37M43 14l12 12 12-12",
  "M9 39V16h15v23m62 0V16h15v23M26 21h58M42 19V8h26v11M49 13h12m-7 6v9",
  "M8 38V16l19-10 19 10v20m-29 0V20h9v16m6 0V20h9v16m7-2V15h51v21m-43-3V20h10v13m6 0V20h12v13m5 0V20h10v13",
  "M10 36V12h13v24m64 0V12h13v24M29 29h12V9h28v20h12M45 18h20m-20 5h20m-20 5h20",
  "M5 30h100M12 30V18l17-10 17 10v12m18 0V18l17-10 17 10v12M20 24h17m36 0h17m-43 3V13h16v14",
];
function roomCoverVariant(roomId: string) {
  // Pure decoration, stable for the room even if list ordering changes.
  let seed = 0;
  for (const symbol of roomId) seed = (Math.imul(seed, 31) + symbol.charCodeAt(0)) >>> 0;
  return seed % COVER_PALETTES.length;
}
function RoomCover({ variant }: { variant: number }) {
  const [base, light, accent] = COVER_PALETTES[variant];
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 110 54" preserveAspectRatio="xMidYMid slice" className={styles.coverScene}>
      <path fill={base} d="M0 0h110v54H0z" />
      <path fill={light} opacity=".17" d="M0 0h13l38 39H28ZM110 0H97L59 39h23ZM55 3l13 36H42Z" />
      <path fill={accent} opacity=".19" d="M0 41l55-7 55 7v13H0Z" />
      <path d={COVER_SCENES[variant]} fill="none" className={styles.coverLights} style={{color:light}}
        stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M0 51h110M0 44l55-8 55 8M22 53l33-17 33 17M0 50l55-14 55 14" fill="none" stroke={accent} strokeWidth=".8" opacity=".8" />
      <path fill={accent} d="M32 39h46l8 3H24Z" opacity=".85" />
      <path fill={light} d="M42 37h26l5 2H37Z" />
    </svg>
  );
}
async function readResponse(response: Response): Promise<RoomResponse> {
  const data = await response.json() as RoomResponse;
  if (!response.ok || !data.ok || !data.snapshot) throw new Error(data.error ?? `Room request failed (${response.status})`);
  return data;
}
const isTeamMode = (modeId: string) => modeId.toLowerCase().includes("team");

export default function RoomBrowser() {
  const [identity, setIdentity] = useState<EntryIdentity | null>(null);
  const [accountState, setAccountState] = useState<"checking" | "guest" | "account" | "error">("checking");
  const [initialized, setInitialized] = useState(false);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [roomName, setRoomName] = useState("");
  const [createMode, setCreateMode] = useState<CreateModeId>("solo-easy-battle");
  const [joinId, setJoinId] = useState("");
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [browseError, setBrowseError] = useState("");
  const [dashboardHint, setDashboardHint] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [section, setSection] = useState<Section>("rooms");
  const [filter, setFilter] = useState<Filter>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const createDialog = useRef<HTMLDialogElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = createDialog.current;
    if (createOpen && dialog && !dialog.open) dialog.showModal();
    if (!createOpen && dialog?.open) dialog.close();
  }, [createOpen]);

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
      mode: isTeamMode(room.modeId) ? "team" : "solo", art: roomCoverVariant(room.roomId),
    })).filter(room => filter === "all" || filter === room.mode);
  }, [rooms, filter]);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch(API + "?browse=1", { cache: "no-store" });
      const data = await response.json() as { ok: boolean; rooms?: RoomSummary[]; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? "Không tải được phòng.");
      setRooms(data.rooms ?? []);
      // Background list refresh must not dismiss an account or room-action error.
      setBrowseError("");
    } catch (cause) {
      setBrowseError(cause instanceof Error ? cause.message : "Không tải được danh sách phòng.");
    } finally { setRefreshing(false); }
  }, []);
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    setJoinId(params.get("room")?.trim() ?? "");
    void refresh();
    void (async () => {
      try {
        const authResponse = await fetch("/api/auth", { cache: "no-store" });
        if (!authResponse.ok) throw new Error("Không thể xác minh tài khoản.");
        const auth = await authResponse.json() as {
          authenticated?: boolean; user?: { id?: string } | null;
        } | null;
        if (cancelled) return;
        if (auth?.authenticated === true && typeof auth.user?.id === "string" && auth.user.id.trim()) {
          const saved = await fetch("/api/account/character", { cache: "no-store" });
          if (!saved.ok) throw new Error("Không tải được nhân vật tài khoản.");
          const data = await saved.json() as { profile: EntryIdentity["profile"] | null };
          if (cancelled) return;
          setAccountState("account");
          setIdentity(data.profile ? { participantId: "player-" + auth.user.id, profile: data.profile } : null);
          if (data.profile) {
            const catalog = getCharacterCatalogEntry(data.profile.characterAssetId);
            const look = catalog?.m3RigFamily
              ? parseM3LobbyAppearance(catalog.id, data.profile) : null;
            if (look) {
              // Start a small, non-blocking immutable-asset warm-up for the
              // server-authoritative account look only. No profile/PII is
              // stored in Cache Storage, and navigating into Waiting Room
              // reuses the same in-flight download if still pending.
              void import("../character/m3-asset-cache")
                .then(module => Promise.allSettled([
                  module.warmM3AppearanceAssets(catalog!.id, look),
                  module.warmM3GreetingAsset(),
                ]))
                .catch(() => { /* Waiting Room can retry via normal asset loading. */ });
            }
          }
        } else if (auth?.authenticated === false && auth.user === null) {
          const guest = await resolveGuestEntryIdentity();
          if (cancelled) return;
          setAccountState("guest");
          setIdentity(guest);
        } else {
          throw new Error("Không thể xác minh tài khoản. Hãy thử lại từ màn hình Tài khoản.");
        }
      } catch (cause) {
        if (cancelled) return;
        setAccountState("error");
        setError(cause instanceof Error ? cause.message : "Không xác minh được tài khoản.");
      } finally {
        if (!cancelled) setInitialized(true);
      }
    })();
    return () => { cancelled = true; };
  }, [refresh]);
  useEffect(() => {
    const refreshVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    const timer = window.setInterval(refreshVisible, 30_000);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("pageshow", refreshVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("pageshow", refreshVisible);
    };
  }, [refresh]);

  const logout = async () => {
    if (loggingOut || accountState !== "account") return;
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
    if (!identity || loading || createMode !== "solo-easy-battle") return;
    const title = roomName.trim() || `Phòng của ${identity.profile.name}`;
    setLoading(true); setError("");
    try {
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
  const join = async (value: string) => {
    if (!identity || loading) return;
    const roomId = value.trim();
    if (!isEntryRoomId(roomId)) {
      setError("Mã phòng không hợp lệ. Hãy chọn phòng từ danh sách.");
      return;
    }
    setLoading(true); setError("");
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const response = await readResponse(await fetch(API + "?roomId=" + encodeURIComponent(roomId), { cache: "no-store" }));
        const snapshot = response.snapshot!;
        const existing = snapshot.participants.find(member => member.participantId === identity.participantId);
        if (existing) {
          if (existing.kind !== "human") throw new Error("Participant không hợp lệ.");
          window.location.assign("/rooms/" + encodeURIComponent(roomId));
          return;
        }
        if (snapshot.status !== "waiting") throw new Error("Phòng đã bắt đầu.");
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
      setError(cause instanceof Error ? cause.message : "Không thể tham gia phòng.");
      setLoading(false);
    }
  };

  if (!initialized) return <EntryLoadingScreen phase="session" />;
  if (!identity) return (
    <main className={styles.shell}>
      <section className={styles.onboarding}>
        <span className={styles.brand}>AUDITION <em>MOBILE</em></span>
        <span className={styles.onboardingSymbol}><Icon name="sparkle" size={38} /></span>
        <h1>{accountState === "error" ? "Không thể tải tài khoản" : "Hãy tạo nhân vật trước"}</h1>
        <p>{accountState === "account"
          ? "Tài khoản chưa có nhân vật M3. Hãy tạo nhân vật duy nhất của bạn."
          : accountState === "error" ? error : "Sảnh phòng sử dụng nhân vật đã lưu trên thiết bị."}</p>
        <a className={styles.onboardingButton} href={accountState === "error" ? "/auth" : "/character/create"}>
          {accountState === "error" ? "Tài khoản" : "Tạo nhân vật"}
        </a>
      </section>
    </main>
  );

  const isRoomSection = section === "rooms";
  const sectionLabel = section === "friends" ? "Bạn bè" : section === "shop" ? "Shop" : "Túi đồ";

  return (
    <main className={styles.shell} data-testid="entry-room-browser">
      <div className={styles.app}>
        <div className={styles.content}>
          <header className={styles.playerBar}>
            <div className={styles.player}>
              <button type="button" className={styles.avatar} data-testid="profile-dashboard-trigger"
                aria-expanded={dashboardHint} aria-label="Thông tin nhân vật" onClick={() => setDashboardHint(value => !value)}>
                <RoomProfileAvatar profile={identity.profile} active={!loading && !loggingOut} />
              </button>
              <strong title={identity.profile.name}>{identity.profile.name}</strong>
            </div>
            <span className={styles.brandMark}>
              {/* eslint-disable-next-line @next/next/no-img-element -- small transparent, immutable runtime logo */}
              <img src="/danceup-entry/danceup-logo-v1.png" alt="DanceUp" width={404} height={248} />
            </span>
            <div className={styles.wallet} aria-label="Tiền tệ chưa khả dụng">
              <span><b aria-hidden="true">◎</b> —<span className={styles.srOnly}> Coin chưa khả dụng</span></span>
              <span><b aria-hidden="true">◆</b> —<span className={styles.srOnly}> Gem chưa khả dụng</span></span>
              <button type="button" disabled aria-label="Nạp tiền chưa khả dụng"><Icon name="plus" size={15} /></button>
            </div>
          </header>
          {dashboardHint && <div className={styles.notice}>
            <p data-testid="dashboard-coming-soon" role="status">Hồ sơ, cấp độ và số dư sẽ được bổ sung sau.</p>
            {accountState === "account" && <button type="button" data-testid="room-browser-logout"
              disabled={loggingOut} onClick={() => void logout()}>{loggingOut ? "Đang thoát…" : "Đăng xuất"}</button>}
          </div>}
          {isRoomSection ? <>
            <section className={styles.roomSection} aria-labelledby="room-browser-heading">
              <div className={styles.hero}>
                <span className={styles.crown} aria-hidden="true"><svg viewBox="0 0 30 24" width="28" height="22"><path d="M2 6l7 6L15 2l6 10 7-6-4 14H6Z" fill="currentColor" /></svg></span>
                <h1 id="room-browser-heading">Danh sách phòng chờ</h1>
                <span aria-hidden="true" className={styles.eyebrow}>WAITING LIST</span>
              </div>
              <nav className={styles.filters} aria-label="Bộ lọc phòng">
                {([["all", "Tất cả"], ["solo", "Solo"], ["team", "Team"], ["playing", "Đang chơi"]] as const).map(([value, label]) => (
                  <button type="button" key={value} aria-pressed={filter === value} className={filter === value ? styles.filterActive : ""}
                    onClick={() => setFilter(value)}>{label}</button>
                ))}
              </nav>
              <form className={styles.joinQuick} aria-label="Vào phòng bằng mã"
                onSubmit={event => { event.preventDefault(); void join(joinId); }}>
                <Icon name="enter" size={17} />
                <input aria-label="Mã phòng" data-testid="entry-room-code" maxLength={64}
                  placeholder="Nhập mã phòng" value={joinId} onChange={event => setJoinId(event.target.value)} />
                <button type="submit" disabled={loading || !joinId.trim()}>Tham gia</button>
              </form>
              <div className={styles.listTools}>
                <button className={styles.refresh} type="button" disabled={refreshing}
                  onClick={() => void refresh()} aria-label="Làm mới danh sách phòng">
                  <Icon name="refresh" size={16} /><span>{refreshing ? "Đang tải…" : "Làm mới"}</span>
                </button>
              </div>
              {browseError && <p className={styles.error} role="alert">{browseError}</p>}
              {!createOpen && error && <p className={styles.error} role="alert">{error}</p>}
              <div className={styles.roomScroll} role="region" aria-label="Danh sách phòng cuộn" data-testid="entry-room-scroll" tabIndex={0}>
                <div className={styles.roomList}>
                  {displayRooms.map(room => (
                    <article key={room.id} className={styles.room}>
                      <button type="button" className={styles.roomAction} data-testid="entry-join-room"
                        disabled={loading || room.full} onClick={() => void join(room.id)}
                        aria-label={`${room.title} · ${room.full ? "Đầy phòng" : "Vào phòng"}`}>
                        <span className={styles.cover}>
                          <RoomCover variant={room.art} />
                        </span>
                        <span className={styles.roomDetails}>
                          <strong>{room.title}</strong>
                          <span>{room.mode === "team" ? "Team" : "Solo"} · {room.id}</span>
                          <span className={styles.capacity}><Icon name="person" size={13} /> {room.players}/{room.capacity}</span>
                        </span>
                        <span className={room.full ? styles.fullTag : styles.waitTag}>{room.full ? "Đầy phòng" : "Còn chỗ"}</span>
                        <span className={styles.chevron} aria-hidden="true">›</span>
                      </button>
                    </article>
                  ))}
                </div>
                {!browseError && displayRooms.length === 0 && <p className={styles.empty} role="status">
                  {refreshing ? "Đang tải danh sách phòng…" : filter === "playing" ? "Danh sách hiện chưa cung cấp phòng đang chơi."
                    : filter === "all" ? "Chưa có phòng. Hãy tạo phòng để bắt đầu." : "Không có phòng phù hợp với bộ lọc."}
                </p>}
              </div>
            </section>
            <button className={styles.createCard} ref={createTrigger} data-testid="entry-open-create-room" type="button"
              aria-haspopup="dialog" disabled={loading} onClick={() => {
                setRoomName(""); setCreateMode("solo-easy-battle"); setError(""); setCreateOpen(true);
              }}><Icon name="plus" size={23} /> Tạo phòng</button>
          </> : <section className={styles.comingSoon}>
            <Icon name={section === "shop" ? "shop" : section === "bag" ? "bag" : "friends"} size={42} />
            <h1>{sectionLabel}</h1>
            <p>Sắp ra mắt.</p>
            <button type="button" className={styles.backToRooms} onClick={() => setSection("rooms")}>Trở về danh sách phòng</button>
          </section>}
        </div>
        <footer className={styles.bottomNav} aria-label="Điều hướng chính">
          {NAV.map(item => <button key={item.id} type="button"
            aria-current={section === item.id ? "page" : undefined}
            className={section === item.id ? styles.navActive : ""} onClick={() => setSection(item.id)}>
            <Icon name={item.icon} size={22} /><span>{item.label}</span>
          </button>)}
        </footer>
        <dialog className={styles.createDialog} ref={createDialog} aria-labelledby="create-room-title"
          onCancel={event => { event.preventDefault(); closeCreate(); }}
          onClose={() => { setCreateOpen(false); createTrigger.current?.focus(); }}>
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
              {createMode !== "solo-easy-battle" &&
                <p className={styles.modeNotice} role="status">Chế độ này sắp ra mắt. Chọn Pop tự do để tạo phòng.</p>}
            </fieldset>
            <div className={styles.nameField}>
              <label htmlFor="roomName">Tên phòng</label>
              <div>
                <input id="roomName" data-testid="entry-room-name" maxLength={32} disabled={loading}
                  placeholder={`Phòng của ${identity.profile.name}`} value={roomName}
                  onChange={event => setRoomName(event.target.value)} />
                <span aria-hidden="true">{roomName.length}/32</span>
              </div>
            </div>
            {createOpen && error && <p className={styles.error} role="alert">{error}</p>}
            <button className={styles.createCard} data-testid="entry-create-room" type="submit"
              disabled={loading || createMode !== "solo-easy-battle"}>
              <Icon name="plus" size={22} /> {loading ? "Đang tạo phòng…" : "Tạo phòng"}
            </button>
          </form>
        </dialog>
      </div>
    </main>
  );
}
