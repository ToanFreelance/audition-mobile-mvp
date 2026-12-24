"use client";

import { useEffect, useState, type FormEvent } from "react";
import styles from "./AccountAuthScreen.module.css";
import { EntryField, EntryFrame, EntryGlyph } from "./AccountEntryPresentation";

export default function AccountRecoveryScreen() {
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [coolingDown, setCoolingDown] = useState(false);
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const params = new URLSearchParams(location.search);
      if (location.search || location.hash) {
        history.replaceState(null, "", location.pathname);
        const incoming = params.get("code");
        if (incoming && !params.has("error")) setCode(incoming);
        else setError("Liên kết không hợp lệ hoặc đã hết hạn.");
      }
      setReady(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!coolingDown) return;
    const timer = window.setTimeout(() => setCoolingDown(false), 30_000);
    return () => window.clearTimeout(timer);
  }, [coolingDown]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (!code && coolingDown)) return;
    setError("");
    if (code && password !== confirmation) {
      setError("Hai mật khẩu chưa khớp.");
      return;
    }
    if (code && new TextEncoder().encode(password).byteLength > 72) {
      setError("Mật khẩu mới tối đa 72 byte UTF-8; ký tự có dấu có thể chiếm nhiều byte.");
      return;
    }
    setBusy(true);
    const reset = Boolean(code);
    try {
      const response = await fetch("/api/auth/recovery", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(reset ? { action: "reset", code, password } : { action: "request", email }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Chưa thể xử lý yêu cầu.");
      if (reset) {
        setCode(""); setPassword(""); setConfirmation(""); setComplete(true);
      } else {
        setSent(true);
        setCoolingDown(true);
      }
    } catch (cause) {
      setError(cause instanceof Error && cause.name === "Error"
        ? cause.message : "Chưa thể xử lý yêu cầu. Hãy thử lại sau.");
    } finally { setBusy(false); }
  }

  return (
    <EntryFrame variant="recovery" glyph={code || complete ? "lock" : "mail"}
      title={complete ? "Đã đổi mật khẩu" : code ? "Đặt lại mật khẩu" : "Quên mật khẩu"}
      subtitle={complete ? "Đăng nhập lại bằng mật khẩu mới để tiếp tục." : code ? undefined
        : "Nhập email tài khoản. Mở liên kết bằng đúng trình duyệt này để tiếp tục."}>
      {!ready ? <p role="status" className={styles.notice}>Đang chuẩn bị…</p> : !complete && (
        <form onSubmit={submit}>
          {code ? <>
            <EntryField label="Mật khẩu mới" type="password" autoComplete="new-password" minLength={8} maxLength={128}
              required value={password} onChange={event => setPassword(event.target.value)} />
            <EntryField label="Xác nhận mật khẩu mới" type="password" autoComplete="new-password" minLength={8}
              maxLength={128} required value={confirmation} onChange={event => setConfirmation(event.target.value)} />
          </> : <EntryField label="Nhập email của bạn" type="email" autoComplete="email" maxLength={254}
            required value={email} onChange={event => { setEmail(event.target.value); setSent(false); }} />}
          <button className={styles.submit} type="submit" disabled={busy || (!code && coolingDown)}>
            {!code && <EntryGlyph kind="send" />}
            {busy ? "Đang xử lý…" : code ? "Cập nhật mật khẩu" : sent ? "Gửi lại liên kết" : "Gửi email đặt lại mật khẩu"}
          </button>
        </form>
      )}
      {code && <p className={styles.notice}><EntryGlyph kind="lock" />Mật khẩu mới ít nhất 8 ký tự, tối đa 72 byte UTF-8.</p>}
      {sent && <p role="status" className={styles.notice}>Nếu email thuộc tài khoản đủ điều kiện, liên kết sẽ được gửi. Hãy kiểm tra hộp thư đến và thư rác. Bạn có thể gửi lại sau 30 giây.</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.links}>
        <a href="/auth"><EntryGlyph kind="arrow" />{complete ? "Đăng nhập bằng mật khẩu mới" : "Đăng nhập"}</a>
        {code && <a href="/auth/recovery">Xin liên kết mới</a>}
      </div>
    </EntryFrame>
  );
}
