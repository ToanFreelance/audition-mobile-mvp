"use client";

import { useEffect, useState } from "react";
import type { PerformanceDiagnostics } from "./performance-diagnostics";

export default function PerformanceDiagnosticsOverlay(
  { diagnostics, scope, allowCopy = false, completedOnly = false }: {
    diagnostics: PerformanceDiagnostics; scope?: string; allowCopy?: boolean; completedOnly?: boolean;
  },
) {
  const [summary, setSummary] = useState(() => diagnostics.summary());
  useEffect(() => diagnostics.subscribe(() => setSummary(diagnostics.summary())), [diagnostics]);
  const [openedJson, setOpenedJson] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const latest = summary.samples.at(-1);
  const frames = latest?.frames as { fps: number | null; p95Ms: number | null } | undefined;
  const completedJson = allowCopy && (completedOnly || scope !== undefined)
    ? diagnostics.completedRemotePresentationJson(scope) : null;
  // Derive visibility from the current frozen value; a successor cannot expose
  // the previous attempt, even before effect cleanup.
  const showJson = completedJson !== null && openedJson === completedJson;
  const copyJson = () => {
    if (completedJson === null || diagnostics.completedRemotePresentationJson(scope) !== completedJson) return;
    setOpenedJson(completedJson);
    setCopyStatus("");
    try {
      if (!navigator.clipboard?.writeText) { setCopyStatus("Chọn văn bản để sao chép."); return; }
      void navigator.clipboard.writeText(completedJson).then(
        () => setCopyStatus("Đã sao chép JSON."),
        () => setCopyStatus("Không thể tự sao chép. Hãy chọn văn bản bên dưới."),
      );
    } catch {
      setCopyStatus("Không thể tự sao chép. Hãy chọn văn bản bên dưới.");
    }
  };
  return <aside data-testid="performance-diagnostics" aria-label="Diagnostics hiệu năng"
    style={{ position: "fixed", top: 8, left: 8, zIndex: 100, maxWidth: showJson ? "min(92vw, 440px)" : 190,
      padding: 6, font: "11px monospace", color: "white", background: "#000b", pointerEvents: "none" }}
    onKeyDown={event => event.stopPropagation()}>
    {!completedOnly && <><div>FPS {frames?.fps?.toFixed(1) ?? "—"} · p95 {frames?.p95Ms?.toFixed(1) ?? "—"} ms</div>
      <div>Read-only · mẫu mỗi 2 giây</div></>}
    {completedJson === null ? <div>JSON sau khi kết thúc bài</div> :
      <button type="button" onClick={copyJson} style={{ pointerEvents: "auto", minHeight: 44 }}>Sao chép JSON trận gần nhất đã kết thúc</button>}
    {showJson && <div style={{ pointerEvents: "auto" }}>
      <p role="status">{copyStatus}</p>
      <textarea aria-label="JSON chẩn đoán trận gần nhất đã kết thúc" readOnly value={completedJson}
        style={{ width: "100%", height: 100, fontSize: 12 }} />
      <button type="button" onClick={() => setOpenedJson(null)} style={{ minHeight: 44 }}>Đóng</button>
    </div>}
  </aside>;
}
