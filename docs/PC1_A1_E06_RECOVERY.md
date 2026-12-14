# DM-16 / E06 — account password recovery

Scoped baseline: development `021466fa5b0772508b713cdbdd4ecfbc13f67038`. This does not close all A1 acceptance criteria.

- Server starts the Supabase password-recovery PKCE flow with S256. Only the normal recovery flow receives a fresh app-generated verifier. The HttpOnly, same-site, scoped state cookie expires after 15 minutes, is signed and ties the verifier to the requested email without serializing the plaintext email. No password or provider session is stored in the browser. The app accepts no client access token, sign-in session or client intent flag as authority to reset.
- The callback page removes the code from the address bar before displaying the form. On explicit submit, the server exchanges the one-time code with its authenticated verifier, checks the returned account against the request, and updates the password using only that provider session. A successful password change requires a fresh app sign-in. This does not claim to sign out every device. The provider owns atomic code redemption and expiry.
- The request page returns the same minimum wait and generic acknowledgement for valid-format addresses, including provider rejection and throttling. Missing app configuration is reported separately and equally for everyone. Provider rate limits remain in effect. One latest request per browser/origin; if opened in a different browser or mail viewer, start again in the target browser.
- App does not log or echo code, login credentials, email or raw upstream errors. Provider/CDN/access log query retention is outside app control and must be checked before hosted enablement. Do not attach raw callback request logs.
- Sources: [Supabase PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow), [Supabase Auth REST contract](https://github.com/supabase/auth/blob/master/openapi.yaml), [provider exchange implementation](https://github.com/supabase/auth/blob/master/internal/api/token.go).

## Hosted test gate (not configured here)

Use a separately authorized test environment, with an exact allowlisted stable HTTPS callback origin configured as server-only `AUTH_RECOVERY_ORIGIN` and a dedicated random 32-byte hex `AUTH_RECOVERY_STATE_KEY` stored as a server-only secret. Do not reuse a real key in local fixtures. Verify the provider sends an actual PKCE callback code to `/auth/recovery`, one-use/replay behavior, email delivery, and any reauthentication or rate limit policies with the authorized test account. Verify redaction and retention of query strings in hosted telemetry. Verify iPhone from same browser/alternate email client, login with the new password, and existing signup/resend/Guest. Live provider configuration, real mail, grants, CI/deploy and iPhone acceptance are not implied by fixture tests.

## Local fixtures

`E06_CHROMIUM=/path/to/chromium bash validation/run-recovery.sh` (requires repository deps and a local Chromium). Dev server binds to loopback and intercepts the synthetic provider hostname for fake responses only.
