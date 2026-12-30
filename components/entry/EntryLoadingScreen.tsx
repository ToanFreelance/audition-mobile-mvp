import styles from "./EntryLoadingScreen.module.css";

const copy = {
  session: ["Đang tải sảnh phòng…", "Đang xác nhận phiên và nhân vật…"],
  room: ["ĐANG XÁC MINH PHÒNG", "Đang xác nhận thành viên và trạng thái phòng…"],
} as const;

export default function EntryLoadingScreen({phase, mountedChecking = false, lookupNotice}: {
  phase: keyof typeof copy; mountedChecking?: boolean; lookupNotice?: string;
}) {
  const [title, detail] = copy[phase];
  // Approved Yuna artwork is decorative; status comes from the active verification phase.
  // These operations do not expose measurable progress.
  return (
    <main className={styles.screen} data-testid={mountedChecking ? "mounted-waiting-gate" : phase === "room" ? "entry-room-cover" : undefined}
      data-gate-kind={mountedChecking ? "checking" : undefined}>
      <section className={styles.card} data-testid="entry-shared-loading" data-loading-phase={phase}
        aria-labelledby={mountedChecking ? "mounted-gate-heading" : undefined}>
        <div role="status" aria-live="polite" aria-atomic="true">
          <strong id={mountedChecking ? "mounted-gate-heading" : undefined} role={phase === "room" ? "heading" : undefined} aria-level={phase === "room" ? 1 : undefined}>{title}</strong>
          <p>{detail}</p>
          {lookupNotice && <p className={styles.notice}>{lookupNotice}</p>}
        </div>
        {phase === "room" && <a className={styles.back} href="/rooms">← Quay lại sảnh phòng</a>}
      </section>
    </main>
  );
}
