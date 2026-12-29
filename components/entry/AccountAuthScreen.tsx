"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import styles from "./AccountAuthScreen.module.css";
import { readPerformanceDiagnosticsOptIn } from "../diagnostics/performance-diagnostics-opt-in";
import { EntryField, EntryFrame, EntryGlyph } from "./AccountEntryPresentation";
import { parseLandingAccount, resolveAccountLanding, resolveLoginAccount, type LandingAccount as Account } from "./account-landing";

type ConfirmationFeedback = { kind: "confirmed" | "expired" };
const SESSION_CHECK_TIMEOUT_MS = 12_000;
const SESSION_CHECK_ERROR = "Chưa xác minh được phiên đăng nhập. Hãy kiểm tra kết nối và thử lại.";

type AuthResult = { ok?: boolean; authenticated?: boolean; pendingConfirmation?: boolean; user?: Account | null; error?: string };

function requestedRoute() {
  const value = new URLSearchParams(window.location.search).get("next");
  return value && value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")
    ? value : undefined;
}

async function authRequest(payload: Record<string, unknown>, signal?: AbortSignal) {
  const response = await fetch("/api/auth", {
    method: "POST", credentials: "same-origin", cache: "no-store", signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = await response.json() as AuthResult;
  if (!response.ok || !result.ok) throw new Error(result.error || "Không thể xác thực.");
  return result;
}

export default function AccountAuthScreen({ recoveryEnabled = false }: { recoveryEnabled?: boolean }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [account, setAccount] = useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [initializing, setInitializing] = useState(true);

  const [sessionCheckFailed, setSessionCheckFailed] = useState(false);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  // React state disables controls, but a synchronous lock also rejects a
  // second action before the next render (e.g. rapid login/logout).
  const actionPending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    readPerformanceDiagnosticsOptIn();
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // The URL is scrubbed before adoption, so retain the in-flight outcome
  // across Strict Mode's repeated effect setup without posting tokens twice.
  const confirmation = useRef<Promise<ConfirmationFeedback | null> | null>(null);

  useEffect(() => {

    if (!confirmation.current) {
      const readConfirmation = async (): Promise<ConfirmationFeedback | null> => {
        const hash = new URLSearchParams(window.location.hash.slice(1));
        const access = hash.get("access_token");
        const refresh = hash.get("refresh_token");
        if (!access && !refresh && !hash.has("error_description")) return null;
        history.replaceState(null, "", window.location.pathname + window.location.search);
        if (!access || !refresh) return { kind: "expired" };
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), SESSION_CHECK_TIMEOUT_MS);
        try {
          await authRequest({ action: "adopt", accessToken: access, refreshToken: refresh,
            expiresIn: Number(hash.get("expires_in")) || 3600 }, controller.signal);
          return { kind: "confirmed" };
        } catch {
          return { kind: "expired" };
        } finally {
          window.clearTimeout(timeout);
        }
      };
      confirmation.current = readConfirmation();
    }
    const controller = new AbortController();
    let cancelled = false;

    const initialize = async () => {
      const callback = await confirmation.current;
      if (cancelled) return;
      if (new URLSearchParams(window.location.search).get("mode") === "register") setMode("register");
      const timeout = window.setTimeout(() => controller.abort(), SESSION_CHECK_TIMEOUT_MS);
      let navigating = false;
      try {
        const response = await fetch("/api/auth", {
          cache: "no-store", credentials: "same-origin", signal: controller.signal,
        });
        if (!response.ok) throw new Error(SESSION_CHECK_ERROR);
        const data = await response.json() as AuthResult | null;
        const explicitAnonymous = data?.authenticated === false && data.user === null;
        const verifiedAccount = data?.authenticated === true ? parseLandingAccount(data.user) : null;
        if (!explicitAnonymous && !verifiedAccount) {
          throw new Error(SESSION_CHECK_ERROR);
        }
        if (cancelled) return;
        setAccount(verifiedAccount);
        if (verifiedAccount && callback?.kind !== "expired" &&
            new URLSearchParams(window.location.search).get("account") !== "1") {
          try {
            const destination = await resolveAccountLanding(verifiedAccount.id, requestedRoute());
            if (!cancelled && mounted.current) {
              window.location.replace(destination);
              navigating = true;
            }
          } catch (cause) {
            if (!cancelled) {
              setAccount(null);
              setError(cause instanceof Error ? cause.message : "Không tải được nhân vật.");
              setSessionCheckFailed(true);
            }
          }
          return;
        }
        if (callback?.kind === "confirmed") {
          setMessage(data?.authenticated === true
            ? "Email đã xác nhận. Tài khoản đã đăng nhập."
            : "Email đã xác nhận. Hãy đăng nhập để vào game.");
        } else if (callback?.kind === "expired") {
          setError("Không xác nhận được qua liên kết này. Hãy thử đăng nhập hoặc yêu cầu gửi lại email.");
        }
      } catch {
        if (!cancelled) setSessionCheckFailed(true);
      } finally {
        window.clearTimeout(timeout);
        if (!cancelled && !navigating) setInitializing(false);
      }
    };
    void initialize();
    return () => { cancelled = true; controller.abort(); };
  }, [sessionAttempt]);

  const retrySessionCheck = () => {
    if (actionPending.current) return;
    setInitializing(true);
    setSessionCheckFailed(false);
    setError("");
    setSessionAttempt(previous => previous + 1);
  };

  const beginAction = () => {
    if (busy || initializing || actionPending.current) return false;
    actionPending.current = true;
    setBusy(true);
    return true;
  };
  const endAction = () => {
    actionPending.current = false;
    if (mounted.current) setBusy(false);
  };
  const landingFailed = (cause: unknown) => {
    if (!mounted.current) return;
    setAccount(null);
    setError(cause instanceof Error ? cause.message : "Không tải được nhân vật.");
    setSessionCheckFailed(true);
  };

  const resendVerification = async () => {
    if (!email.trim() || !beginAction()) return;
    setError(""); setMessage("");
    try {
      await authRequest({ action: "resend-confirmation", email });
      setMessage("Yêu cầu đã được tiếp nhận. Nếu email đang chờ xác minh, hãy mở liên kết trong email mới rồi quay lại đăng nhập.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không gửi lại được email xác minh.");
    } finally { endAction(); }
  };

  const enterGame = async () => {
    if (!account || !beginAction()) return;
    setError("");
    let navigating = false;
    try {
      const destination = await resolveAccountLanding(account.id, requestedRoute());
      if (mounted.current) {
        window.location.replace(destination);
        navigating = true;
      }
    } catch (cause) {
      landingFailed(cause);
    } finally {
      if (!navigating) endAction();
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || initializing || actionPending.current) return;
    if (mode === "register" && new TextEncoder().encode(password).byteLength > 72) {
      setMessage(""); setError("Mật khẩu mới tối đa 72 byte UTF-8; ký tự có dấu có thể chiếm nhiều byte.");
      return;
    }
    if (!beginAction()) return;
    setError(""); setMessage("");
    let checkingLanding = false;
    let navigating = false;
    try {
      const result = await authRequest({ action: mode, email, password });
      if (!mounted.current) return;
      if (result.pendingConfirmation) {
        setMessage("Đăng ký đã được tiếp nhận. Nếu email xác nhận được bật, hãy mở email và xác nhận rồi đăng nhập.");
        setMode("login");
      } else {
        // Resolve the account-owned character before navigation. Never flash
        // Character Creation only to redirect after its heavy 3D scene mounts.
        checkingLanding = true;
        setPassword("");
        const verified = await resolveLoginAccount(result.user);
        if (!mounted.current) return;
        setAccount(verified);
        const destination = await resolveAccountLanding(verified.id, requestedRoute());
        if (mounted.current) {
          window.location.replace(destination);
          navigating = true;
        }
      }
    } catch (cause) {
      if (checkingLanding) landingFailed(cause);
      else if (mounted.current) setError(cause instanceof Error ? cause.message : "Có lỗi xác thực.");
    } finally {
      if (!navigating) endAction();
    }
  };

  const logout = async () => {
    if (!beginAction()) return;
    setError("");
    try {
      await authRequest({ action: "logout" });
      setAccount(null); setPassword("");
      setMessage("Đã đăng xuất trên thiết bị này.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không đăng xuất được.");
    } finally { endAction(); }
  };

  const isLogin = mode === "login";
  const heading = account ? "Tài khoản" : isLogin ? "Đăng nhập" : "Đăng ký";
  return (
    <EntryFrame title={heading} variant={mode} testId="account-auth-screen"
      subtitle={!account && !isLogin ? "Tạo tài khoản DanceUp ngay" : undefined}>
      {initializing ? <p role="status" className={styles.notice}>Đang xác minh phiên đăng nhập…</p> : sessionCheckFailed ? (
        <div data-testid="auth-session-retry">
          <p className={styles.error} role="alert">{error || SESSION_CHECK_ERROR}</p>
          <button className={styles.submit} type="button" onClick={retrySessionCheck}>THỬ LẠI</button>
        </div>
      ) : account ? (
        <>
          <p className={styles.account} data-testid="auth-user-email">{account.email || "Tài khoản đã đăng nhập"}</p>
          <button className={styles.submit} type="button" onClick={() => void enterGame()}
            disabled={busy} data-testid="auth-enter-game">
            {busy ? "Đang kiểm tra nhân vật…" : "VÀO GAME"}
          </button>
          <button className={styles.textButton} type="button" onClick={logout}
            disabled={busy} data-testid="auth-logout">ĐĂNG XUẤT</button>
        </>
      ) : (
        <>
          <form onSubmit={submit}>
            <EntryField label="Email" required type="email" autoComplete="email" value={email}
              onChange={e => setEmail(e.target.value)} maxLength={254} data-testid="auth-email" />
            <EntryField key={mode} label="Mật khẩu" required type="password"
              autoComplete={isLogin ? "current-password" : "new-password"} minLength={8} maxLength={128}
              value={password} onChange={e => setPassword(e.target.value)} data-testid="auth-password" />
            <button className={styles.submit} disabled={busy} type="submit" data-testid="auth-submit">
              <EntryGlyph kind={isLogin ? "play" : "person"} />
              {busy ? "Đang kiểm tra tài khoản…" : isLogin ? "Đăng nhập" : "Tạo tài khoản"}
            </button>
          </form>
          {isLogin && recoveryEnabled && <div className={styles.links}><a href="/auth/recovery">Quên mật khẩu?</a></div>}
          {!isLogin && <div className={styles.notice}>
            <EntryGlyph kind="mail" />
            <span><strong>Cần xác nhận email</strong><br />Vui lòng kiểm tra hộp thư và xác nhận tài khoản sau khi đăng ký.</span>
          </div>}
          <div className={styles.switchRow}>
            {isLogin ? "Chưa có tài khoản?" : "Đã có tài khoản?"}{" "}
            <button className={styles.textButton} disabled={busy}
              onClick={() => { setMode(isLogin ? "register" : "login"); setError(""); }} type="button">
              {isLogin ? "Đăng ký" : "Đăng nhập"}
            </button>
          </div>
          {isLogin && <button className={styles.textButton} type="button" disabled={busy || !email.trim()}
            onClick={() => void resendVerification()} data-testid="auth-resend-confirmation">
            Gửi lại email xác minh
          </button>}
        </>
      )}
      {message && <p role="status" className={styles.notice}>{message}</p>}
      {error && !sessionCheckFailed && <p role="alert" className={styles.error}>{error}</p>}
    </EntryFrame>
  );
}
