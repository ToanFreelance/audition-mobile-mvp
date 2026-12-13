import styles from "./EntryLoadingScreen.module.css";

const copy = {
  session: ["Đang tải sảnh phòng…", "Đang xác nhận phiên và nhân vật…"],
  room: ["ĐANG KẾT NỐI PHÒNG", "Đang xác nhận thành viên và trạng thái phòng…"],
} as const;

export default function EntryLoadingScreen({phase}: {phase: keyof typeof copy}) {
  const [title, detail] = copy[phase];
  // Approved Yuna artwork is decorative; status comes from the active verification phase.
  // These operations do not expose measurable progress.
  return (
    <main className={styles.screen} data-testid={phase === "room" ? "entry-room-cover" : undefined}>
      <section className={styles.card} data-testid="entry-shared-loading" data-loading-phase={phase}>
        <div role="status" aria-live="polite" aria-atomic="true">
          <strong>{title}</strong>
          <p>{detail}</p>
        </div>
      </section>
    </main>
  );
}
