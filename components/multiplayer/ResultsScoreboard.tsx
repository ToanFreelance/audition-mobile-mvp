"use client";

import { useState } from "react";
import { isCapturedPortrait, type ResultsRankingStatus, type ResultsScoreRow } from "../../multiplayer/results-scoreboard";
import { authenticatedRankDisplay, type RankedResultsDisplay } from "../../multiplayer/rank-results-display";
import styles from "./LiveMultiplayerGameplay.module.css";

function ResultPortrait({ name, src }: { name: string; src: unknown }) {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const captured = isCapturedPortrait(src);
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  return (
    <span className={styles.resultsRowAvatar} aria-hidden="true" title={captured && state === "ready" ? "Ảnh nhân vật" : "Chưa có ảnh nhân vật"}>
      {state !== "ready" && initials}
      {captured && state !== "error" && (
        // Existing 96px local portrait capture; no additional renderer or network source.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" src={src} width={30} height={30} decoding="async"
          style={state === "ready" ? undefined : { display: "none" }}
          onLoad={() => setState("ready")} onError={() => setState("error")} />
      )}
    </span>
  );
}

export default function ResultsScoreboard({ rows: unrankedRows, portraits, rankedDisplay, legacyUnranked = false }: {
  rows: readonly ResultsScoreRow[]; portraits?: Readonly<Record<string, string>>;
  rankedDisplay?: RankedResultsDisplay;
  /** Caller has checked the frozen historical V1 marker; no final rank exists. */
  legacyUnranked?: boolean;
}) {
  const verified = authenticatedRankDisplay(rankedDisplay);
  const rows = verified?.rows ?? unrankedRows;
  // Do not render a partial/inadvertently supplied rank through ordinary row props.
  const visibleRanking: ResultsRankingStatus = verified?.rankingStatus === "final" && rows.length > 0
    && rows.every(row => row.status === "final" && row.rank !== null) ? "final"
    : verified?.rankingStatus === "unranked" || legacyUnranked ? "unranked" : "pending";
  return (
    <div className={styles.resultsScoreboard} data-testid="results-scoreboard">
      <div className={styles.resultsBoardHeader}>
        <span>Hạng</span><span>Người chơi</span><span>Điểm</span>
      </div>
      {rows.length === 0 && <p className={styles.resultsBoardPending}>Chưa xác nhận danh sách kết quả.</p>}
      <ul className={styles.resultsBoardRows} aria-label={visibleRanking === "final" ? "Danh sách xếp hạng tính từ bản ghi đã gửi"
        : visibleRanking === "unranked" ? "Danh sách người chơi của trận chưa xếp hạng" : "Danh sách người chơi của trận, chưa xác nhận xếp hạng"}>
        {rows.map(row => {
          const src = portraits && Object.prototype.hasOwnProperty.call(portraits,row.participantId)
            ? portraits[row.participantId] : undefined;
          const showFinal = visibleRanking === "final" && row.status === "final";
          const visibleRank = showFinal ? row.rank : null;
          const visibleScore = row.status === "final" && !showFinal ? null : row.score;
          const visibleStatus = row.status === "final" && !showFinal ? "pending" : row.status;
          const rankLabel = visibleRank === null ? visibleRanking === "unranked" ? "Trận chưa xếp hạng" : "Chưa xác nhận hạng" : `Hạng ${visibleRank}`;
          return (
            <li key={row.participantId} data-testid={`results-row-${row.participantId}`}
              data-local={row.local ? "1" : "0"} data-result-status={visibleStatus}
              data-returned={row.returned ? "1" : "0"} data-rank={visibleRank ?? undefined}
              className={`${styles.resultsBoardRow} ${row.local ? styles.resultsBoardLocal : ""}`}>
              <span className={styles.resultsRowRank} title={rankLabel}
                aria-label={rankLabel}>{visibleRank ?? "—"}</span>
              <span className={styles.resultsRowIdentity}>
                <ResultPortrait key={src ?? row.participantId} name={row.displayName} src={src} />
                <span className={styles.resultsRowName}>
                  <strong>{row.displayName}{row.local && <span className={styles.resultsYou}> (Bạn)</span>}</strong>
                  <small>{visibleStatus === "final" ? "Điểm tính từ bản ghi đã gửi" : visibleStatus === "local" ? "Điểm trên máy này"
                    : visibleStatus === "provisional" ? "Chưa xác minh"
                    : visibleStatus === "provisional-live" ? "Điểm tạm nhận được" : "Chờ kết quả"}
                    {row.returned && " · Đã về phòng chờ"}</small>
                </span>
              </span>
              <strong className={styles.resultsRowScore} data-testid={row.local ? "results-local-score" : undefined}>
                {visibleScore === null ? "—" : visibleScore.toLocaleString("vi-VN")}
              </strong>
            </li>
          );
        })}
      </ul>
      <small className={styles.resultsBoardPending}>{visibleRanking === "final" ? "Xếp hạng tính từ bản ghi đã gửi."
        : visibleRanking === "unranked" ? "Trận chưa xếp hạng." : "Chưa xác nhận xếp hạng."}</small>
    </div>
  );
}
