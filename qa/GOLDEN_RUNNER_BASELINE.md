# DanceUp Hosted QA — Golden Runner Environment Baseline V1

Status: **VERIFIED credential-free runner qualification** (2026-12-10 ICT), not a product or multiplayer acceptance result. Owner-requested root-cause investigation; use as the initial known-good environment for subsequent authorized focused QA, requalify when the rolling runner image/browser changes.

## Immutable evidence

- Application reference (read-only): `7613c18b572d622d4f566074082683218c90c691`; Playwright Core `1.62.1`, exact candidate lockfile integrity verified.
- Diagnostic commit `f06bca50caf84ce1e6fe03f1e84250e460cec05a`; [actual run 48581842852, job 149277416122](https://github.com/ToanFreelance/audition-mobile-mvp/actions/runs/48581842852/job/149277416122), terminal success.
- Previous failure [run 48579639190, job 149269510550](https://github.com/ToanFreelance/audition-mobile-mvp/actions/runs/48579639190/job/149269510550).
- Standard public-repository Linux runner `ubuntu-24.04`, image version `20261129.29.1`, Ubuntu 24.04.5 LTS (rolling label; record actual image every run).
- Case A: downloaded Headless Shell 151.0.7922.34, sandbox on, full stderr: `FATAL: ... No usable sandbox!`, exit 1. Read-only sysctls: apparmor_restrict_unprivileged_userns=1, unprivileged_userns_clone=1, max_user_namespaces=55554. Existing AppArmor profile file contains `profile chrome /opt/google/chrome/chrome` and `userns,`. No missing-library output from ldd. This reproduces the prior launch failure and identifies sandbox failure; exact policy interaction is consistent with Chromium's official [AppArmor documentation](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md).
- Case B: runner-installed `/opt/google/chrome/chrome`, Google Chrome 158.0.8127.88, sandbox on, same fixture, exit 0. Actual two isolated BrowserContexts; storage isolation PASS; both shader pixels [64,128,191,255]; trusted click, running WebAudio clock Host 163ms, Guest 151ms; 3/3 PASS. No `--no-sandbox` or `--enable-unsafe-swiftshader` in actual launch. Browser version/path both differ from Case A; do not infer a version-only fix.

## Known-good launch configuration (qualification fixture)

```js
const browser = await chromium.launch({
  executablePath: '/opt/google/chrome/chrome',
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  args: ['--use-gl=angle', '--use-angle=swiftshader'],
  timeout: 15000,
});
```

Run the retained `qa/runner-qualification.cjs` with the verified Playwright Core package and `QUAL_CHROME=/opt/google/chrome/chrome`; the exact historical workflow/package bootstrap is available at the immutable diagnostic commit above. Use Node/Chrome versions as actually recorded, not assumed. Recheck installed browser executable and its version, system dependencies, profile and full launch stderr if failing. Do not globally change AppArmor/sysctl, disable Chromium sandbox, ignore TLS errors, or add unsafe renderer flags. The actual Chrome logs warn that automatic software WebGL fallback is deprecated; future browser updates may require a different supported path. Qualification is a loopback-only controlled fixture, not approval for unrestricted browsing.

## Operational use and limits

- Prefer this environment for a focused GitHub-hosted browser qualification instead of replaying the known-failing Headless Shell configuration. Standard public-repo runners currently have no runner fee; check actual quotas/other costs and existing O11 before any job.
- Keep the one-shot QA ref isolated, no inherited workflows, credentials absent for qualification, no unintended Vercel deploy, no automatic changes to main/development or access control. This archival ref has no active workflow.
- Use two isolated contexts with separate authorized identities; qualify real target origin, auth and unchanged clock API contract before live rooms; then test remaining actual AC. External Preview access remains separately gated by O11, not granted by this baseline.
- The fixture proves rendering of a tiny shader, independent cookie/localStorage and AudioContext progression. It does not prove full 3D assets/animation, real audio output (Playwright's default mute and zero-gain tone), WebAudio gameplay synchronization, Supabase Realtime, real matchmaking, reconnect, performance or iPhone Safari. Do not promote any DM29/30 QA/QC/Owner gate from this receipt.
- Archive logs/run ID, browser version, runner image and exact candidate; fail closed on drift and use independent QA/QC for product acceptance. Public logs must not contain secrets, auth/session data or user data.
