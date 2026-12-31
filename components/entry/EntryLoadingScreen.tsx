import styles from "./EntryLoadingScreen.module.css";
import StageLaunchArtwork,{type LoadingArtworkVariant} from "../multiplayer/StageLaunchArtwork";

const copy = {
  session: ["Đang tải sảnh phòng…", "Đang xác nhận phiên và nhân vật…"],
  room: ["ĐANG XÁC MINH PHÒNG", "Đang xác nhận thành viên và trạng thái phòng…"],
} as const;

export default function EntryLoadingScreen({phase, mountedChecking = false, lookupNotice,
  mountedDeparture, departurePending = false, artwork="yuna", persistentDeparture=false, departureSlow=false, pendingDepartureSlow=false, onPendingDepartureRecovery}: {
  phase: keyof typeof copy; mountedChecking?: boolean; lookupNotice?: string;
  mountedDeparture?: "checking" | "left" | "closed"; departurePending?: boolean;
  artwork?:LoadingArtworkVariant; persistentDeparture?:boolean; departureSlow?:boolean;
  pendingDepartureSlow?:boolean; onPendingDepartureRecovery?:()=>void;
}) {
  const [title, detail] = copy[phase];
  const gateKind = mountedChecking ? "checking" : mountedDeparture;
  const isHeading = phase === "room" || mountedDeparture !== undefined;
  // Approved Yuna artwork is decorative; status comes from the active verification phase.
  // These operations do not expose measurable progress.
  return (
    <main className={styles.screen} data-testid={gateKind ? "mounted-waiting-gate" : phase === "room" ? "entry-room-cover" : undefined}
      data-gate-kind={gateKind} data-persistent-departure={persistentDeparture?"1":undefined}>
      <StageLaunchArtwork variant={artwork}/>
      <section className={styles.card} data-testid="entry-shared-loading" data-loading-phase={phase}
        aria-labelledby={gateKind ? "mounted-gate-heading" : undefined}>
        <div role="status" aria-live="polite" aria-atomic="true">
          <strong id={gateKind ? "mounted-gate-heading" : undefined} role={isHeading ? "heading" : undefined} aria-level={isHeading ? 1 : undefined}>{title}</strong>
          <p>{(mountedDeparture||persistentDeparture) && departurePending ? "Đang xác minh việc rời phòng…" : detail}</p>
          {lookupNotice && <p className={styles.notice}>{lookupNotice}</p>}
          {persistentDeparture&&departurePending&&pendingDepartureSlow&&<p className={styles.notice}>Chưa xác minh việc rời phòng. Bạn có thể xem lại trạng thái hiện tại.</p>}
        </div>
        {persistentDeparture&&departurePending&&pendingDepartureSlow&&onPendingDepartureRecovery&&<button type="button" className={styles.back} onClick={onPendingDepartureRecovery}>HIỆN TRẠNG THÁI PHÒNG</button>}
        {(phase === "room" || persistentDeparture&&departureSlow) && <a className={styles.back} href="/rooms">← Quay lại sảnh phòng</a>}
      </section>
    </main>
  );
}
