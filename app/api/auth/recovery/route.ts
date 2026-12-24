import { after, NextRequest, NextResponse } from "next/server";
import { clearAuthCookies, isSameOrigin, supabaseRequest } from "../../../../lib/account-auth";
import {
  createRecoveryState, getRecoveryConfiguration, matchesRecoveryAccount, normalizeRecoveryEmail,
  readRecoveryState, recoveryCookie, recoveryTtlSeconds,
} from "../../../../lib/account-recovery";

export const dynamic = "force-dynamic";

function json(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: {
    "cache-control": "no-store", "referrer-policy": "no-referrer",
  } });
}

function putCookie(response: NextResponse, value: string, maxAge: number) {
  response.cookies.set(recoveryCookie, value, {
    httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "strict", path: "/api/auth/recovery", maxAge,
  });
  return response;
}

const unavailable = () => json({ error: "Chưa thể đặt lại mật khẩu lúc này. Hãy thử lại sau." }, 503);
const invalidLink = () => putCookie(json({
  error: "Liên kết không hợp lệ hoặc đã hết hạn. Hãy yêu cầu email mới trên trình duyệt này.",
}, 400), "", 0);

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return json({ error: "Nguồn yêu cầu không hợp lệ." }, 403);
  const config = getRecoveryConfiguration();
  if (!config || request.headers.get("origin") !== config.origin) return unavailable();
  const { key, origin } = config;
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return json({ error: "Dữ liệu không hợp lệ." }, 415);
  }
  const maxBytes = 4096;
  if (Number(request.headers.get("content-length")) > maxBytes) {
    return json({ error: "Dữ liệu quá lớn." }, 413);
  }
  const reader = request.body?.getReader();
  if (!reader) return json({ error: "Dữ liệu không hợp lệ." }, 400);
  let data: Record<string, unknown>;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let raw = "", bytes = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return json({ error: "Dữ liệu quá lớn." }, 413);
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
    const parsed: unknown = JSON.parse(raw + decoder.decode());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    data = parsed as Record<string, unknown>;
  } catch { return json({ error: "Dữ liệu không hợp lệ." }, 400); }
  finally { reader.releaseLock(); }

  if (data.action === "request") {
    const email = normalizeRecoveryEmail(data.email);
    if (!email) return json({ error: "Email không hợp lệ." }, 400);
    const { challenge, cookie } = createRecoveryState(email, key);
    const redirectTo = new URL("/auth/recovery", origin);
    // Keep the neutral acknowledgement independent of account-dependent provider work.
    // Next.js owns the callback lifetime, bounded by the platform execution limit.
    after(async () => {
      try {
        const result = await supabaseRequest("/auth/v1/recover?redirect_to=" + encodeURIComponent(redirectTo.href), {
          method: "POST", redirect: "error",
          body: JSON.stringify({ email, code_challenge: challenge, code_challenge_method: "s256" }),
        });
        const body = result.body?.getReader();
        if (body) {
          try {
            while (!(await body.read()).done) {
              // Discard provider bytes without parsing, buffering, or logging.
            }
          } finally {
            body.releaseLock();
          }
        }
      } catch {
        // Never expose the provider outcome or retry an ambiguous request.
      }
    });
    return putCookie(json({ ok: true }), cookie, recoveryTtlSeconds);
  }

  if (data.action !== "reset") return json({ error: "Thao tác không hợp lệ." }, 400);
  const password = data.password;
  if (typeof password !== "string" || password.length < 8) {
    return json({ error: "Mật khẩu phải dài ít nhất 8 ký tự." }, 400);
  }
  if (new TextEncoder().encode(password).byteLength > 72) {
    return json({ error: "Mật khẩu mới tối đa 72 byte UTF-8; ký tự có dấu có thể chiếm nhiều byte." }, 400);
  }
  const code = data.code;
  const state = readRecoveryState(request.cookies.get(recoveryCookie)?.value, key);
  // Only the provider can exchange a code against the server-issued verifier.
  // Existing account cookies, client intent flags and client bearer tokens are not used.
  if (!state || typeof code !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(code)) {
    return invalidLink();
  }
  const stageFailure = () => putCookie(unavailable(), "", 0);
  try {
    const exchanged = await supabaseRequest("/auth/v1/token?grant_type=pkce", {
      method: "POST", signal: AbortSignal.timeout(6500), redirect: "error",
      body: JSON.stringify({ auth_code: code, code_verifier: state.verifier }),
    });
    if (exchanged.status >= 500 || exchanged.status === 429) return stageFailure();
    if (!exchanged.ok) return invalidLink();
    const { access_token, user } = await exchanged.json() as {
      access_token?: unknown; user?: { id?: unknown; email?: unknown };
    };
    if (typeof access_token !== "string" || typeof user?.id !== "string" || !user.id
      || !matchesRecoveryAccount(user.email, state.emailTag, key)) return invalidLink();

    const updated = await supabaseRequest("/auth/v1/user", {
      method: "PUT", signal: AbortSignal.timeout(6500), redirect: "error",
      body: JSON.stringify({ password }),
    }, access_token);
    if (!updated.ok) {
      const response = updated.status === 400 || updated.status === 422
        ? json({ error: "Không thể dùng mật khẩu này. Hãy yêu cầu email mới và chọn mật khẩu khác." }, 400)
        : unavailable();
      return putCookie(response, "", 0);
    }
    // No recovery session is installed in the app. Require fresh normal sign-in.
    return putCookie(clearAuthCookies(json({ ok: true })), "", 0);
  } catch { return stageFailure(); }
}
