import styles from "./EntryLoadingScreen.module.css";

const copy = {
  session: ["Đang tải sảnh phòng…", "Đang xác nhận phiên và nhân vật…"],
  room: ["ĐANG XÁC MINH PHÒNG", "Đang xác nhận thành viên và trạng thái phòng…"],
} as const;

export default function EntryLoadingScreen({phase, mountedChecking = false, lookupNotice,
  mountedDeparture, departurePending = false}: {
  phase: keyof typeof copy; mountedChecking?: boolean; lookupNotice?: string;
  mountedDeparture?: "checking" | "left" | "closed"; departurePending?: boolean;
}) {
  const [title, detail] = copy[phase];
  const gateKind = mountedChecking ? "checking" : mountedDeparture;
  const isHeading = phase === "room" || mountedDeparture !== undefined;
  // Approved Yuna artwork is decorative; status comes from the active verification phase.
  // These operations do not expose measurable progress.
  return (
    <main className={styles.screen} data-testid={gateKind ? "mounted-waiting-gate" : phase === "room" ? "entry-room-cover" : undefined}
      data-gate-kind={gateKind}>
      <section className={styles.card} data-testid="entry-shared-loading" data-loading-phase={phase}
        aria-labelledby={gateKind ? "mounted-gate-heading" : undefined}>
        <div role="status" aria-live="polite" aria-atomic="true">
          <strong id={gateKind ? "mounted-gate-heading" : undefined} role={isHeading ? "heading" : undefined} aria-level={isHeading ? 1 : undefined}>{title}</strong>
          <p>{mountedDeparture && departurePending ? "Đang xác minh việc rời phòng…" : detail}</p>
          {lookupNotice && <p className={styles.notice}>{lookupNotice}</p>}
        </div>
        {phase === "room" && <a className={styles.back} href="/rooms">← Quay lại sảnh phòng</a>}
      </section>
    </main>
  );
}
