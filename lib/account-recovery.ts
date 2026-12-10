import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const recoveryCookie = "audition_recovery_v1";
// Absolute application reset eligibility; does not configure the provider email-token TTL.
export const recoveryTtlSeconds = 5 * 60;
// Never reaccept a legacy 15-minute state in its final five minutes.
const recoveryStateMacDomain = "state:v2";
const base64url = /^[A-Za-z0-9_-]{43}$/;

export function normalizeRecoveryEmail(value: unknown) {
  if (typeof value !== "string" || value.length > 254) return null;
  const normalized = value.trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(normalized) ? normalized : null;
}

export function recoveryOrigin(raw: string | undefined, production: boolean) {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    if (url.protocol !== "https:" && (production || url.protocol !== "http:"
      || !["localhost", "127.0.0.1"].includes(url.hostname))) return null;
    return url.origin;
  } catch { return null; }
}

export function getRecoveryConfiguration() {
  const key = process.env.AUTH_RECOVERY_STATE_KEY;
  const origin = recoveryOrigin(process.env.AUTH_RECOVERY_ORIGIN, process.env.NODE_ENV === "production");
  return key && /^[a-f0-9]{64}$/i.test(key) && origin ? { key, origin } : null;
}

function mac(key: string, domain: string, value: string) {
  return createHmac("sha256", Buffer.from(key, "hex"))
    .update(domain + "\0" + value).digest("base64url");
}

function equal(a: string, b: string) {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function createRecoveryState(email: string, key: string, now = Date.now()) {
  const verifier = randomBytes(32).toString("base64url");
  const expires = now + recoveryTtlSeconds * 1000;
  const payload = [verifier, expires, mac(key, "email", email)].join(".");
  return {
    challenge: createHash("sha256").update(verifier).digest("base64url"),
    cookie: payload + "." + mac(key, recoveryStateMacDomain, payload),
  };
}

export function readRecoveryState(value: string | undefined, key: string, now = Date.now()) {
  if (!value || value.length > 160) return null;
  const [verifier, expires, emailTag, signature, ...rest] = value.split(".");
  if (rest.length || !base64url.test(verifier) || !/^\d{13}$/.test(expires)
    || !base64url.test(emailTag) || !base64url.test(signature) || Number(expires) <= now
    || Number(expires) > now + recoveryTtlSeconds * 1000) return null;
  if (!equal(mac(key, recoveryStateMacDomain, [verifier, expires, emailTag].join(".")), signature)) return null;
  return { verifier, emailTag };
}

export function matchesRecoveryAccount(email: unknown, emailTag: string, key: string) {
  const normalized = normalizeRecoveryEmail(email);
  return normalized !== null && equal(mac(key, "email", normalized), emailTag);
}
