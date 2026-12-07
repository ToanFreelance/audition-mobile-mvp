"use client";

import { useEffect, useRef } from "react";
import type { MultiplayerGameplaySnapshot } from "../../multiplayer/gameplay-runtime";
import styles from "./LiveMultiplayerGameplay.module.css";

export default function MultiplayerMatchResult({ stats }: { stats: MultiplayerGameplaySnapshot["stats"] }) {
  const returnButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { returnButton.current?.focus(); }, []);

  return (
    <div className={styles.matchResultOverlay} data-testid="gameplay-audio-ended">
      <section role="dialog" aria-modal="true" aria-labelledby="match-result-title"
        aria-describedby="match-result-scope" className={`ready-card results-card ${styles.matchResultCard}`}
        onKeyDown={event => {
          // This dialog has exactly one interactive control.
          if (event.key === "Tab") event.preventDefault();
        }}>
        <span id="match-result-title">DANCE COMPLETE · AUDIO END</span>
        <h1 aria-label={`${stats.score.toLocaleString("vi-VN")} điểm cá nhân`}>
          {stats.score.toLocaleString("vi-VN")}
        </h1>
        <p data-testid="gameplay-result-judgements">
          P {stats.perfect} · G {stats.great} · C {stats.cool} · B {stats.bad} · M {stats.miss}
        </p>
        <p id="match-result-scope">Kết quả cá nhân của bài nhảy, không phải xếp hạng chung.</p>
        <button type="button" ref={returnButton} onClick={() => window.location.replace("/rooms")}>
          VỀ DANH SÁCH PHÒNG
        </button>
      </section>
    </div>
  );
}
