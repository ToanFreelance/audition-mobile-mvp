# Audition Mobile — PC1 Master Execution Plan V1.0

## 0. Authority, provenance and status

Owner Toàn approved Golden Product Blueprint V1.1 as Phase 1 Complete MVP, Deputy Director Protocol V1.0 and O1–O7 on 2026-12-06 ICT, and instructed the Advisor to finalize the plan and prepare Dott handoff. This document records those decisions and execution sequencing; it is not an approval to merge, release publicly, change locked invariants, broaden secrets, incur costs, or apply destructive/shared-environment database changes. Implementation may proceed within approved scope after Dott receives the handoff. The document is on an isolated documentation work branch; existing development instructions remain unchanged. Treat the latest explicit Owner decisions here as superseding stale milestone pointers, not technical invariants. Do not confuse PC1 with historical Phase 1 Solo Easy.

- Repository: ToanFreelance/audition-mobile-mvp
- Verified development on 2026-12-06: 021466fa5b0772508b713cdbdd4ecfbc13f67038; main: 7e9e9d64c05a54e7c167aa68e048153082973908.
- Golden Blueprint: Library file `Audition-UX-Explorer-V1.1.html` (V1.1.0, baseline 021466fa; file_00000000071482098e7ece64658991b4); roadmap `06-MVP-COMPLETION-ROADMAP.md` V1.1 (file_00000000c6bc820994e407951e6db1a4). Use full V1.1 pack, screen IDs/specs, UX/UI instructions and accepted visuals where accessible. Preserve V1.0 and V1.1 artifacts. If a required reference is inaccessible, report the exact missing artifact and proceed with independent work; do not invent it.
- Read docs/PROJECT_INSTRUCTIONS.md and docs/FEATURE_TRACE_LOG.md, current source and exact branch/PR evidence. Global Dott Native AI Studio Skill V1.0.0 remains in force; do not create a new orchestration engine.
- Existing exact development CI: [Security real Auth and M3 duo QA](https://github.com/ToanFreelance/audition-mobile-mvp/actions/runs/45783700089) success; [Lobby QA QC](https://github.com/ToanFreelance/audition-mobile-mvp/actions/runs/45783700055) success; GitHub Vercel status success. Historical evidence only for its actual scope; no fresh tests or live deployment inspection claimed. PR #33 merged. PR #23 draft, non-mergeable; #19/#35 drafts isolated. Five-human, physical iPhone performance and V9 readiness remain open.

## 1. Owner Decision Register — approved

| ID | Decision | Operational scope |
|---|---|---|
| O1 | Closed testing → Invite Beta | Closed PC1-A acceptance; invited beta after full PC1 gates. Public release separate approval. |
| O2 | Maximum five real human players | P4.6 required; validate 2/3/5 genuine humans, no clones/bots/fixtures as real multiplayer evidence. Do not silently reduce cap. |
| O3 | V9 pilot allowed | Feature-flagged, production default, limited V8-R2 verified pack, keep production Finish/Recovery; no automatic rollout. |
| O4 | Full Account + Guest | Signup/verify/login/resend/password reset; Guest playable, no durable rewards by default. Maintain one-character identity rules; no silent guest-to-account asset transfer. |
| O5 | Return to Room Browser | /rooms after match, fresh match/epoch/state; same-room rematch not required in PC1. |
| O6 | EXP, Level, Coin, Cosmetic | Server-authoritative, idempotent, one progression/currency path. No real-money shop, trade, P2W, fake balances or unverified client-score rewards. |
| O7 | Mobile-first, primary iPhone acceptance | Portrait 390/430 browser coverage, actual iPhone Safari primary; desktop/tablet compatible. Measure current cold/warm load, FPS, memory, thermal before proposing numeric budgets; no fabricated baseline or claims. |

Owner approved product policy, not yet exact XP/coin rates, asset assortment, device budget, or beta go-live. Dott may propose and implement ordinary tuning/configuration within scope, with evidence and Advisor review. Escalate only material product, security/authority, cost, or release decisions.

## 2. Deputy Director Protocol

- Owner/Product Director: final product direction, locked architecture changes, material scope/financial/security decisions, explicit development/main merge and release approval; physical iPhone acceptance and final product acceptance.
- Advisor/Deputy Director: roadmap/dependency priorities, spec and technical/product review, milestone acceptance recommendation, cross-lane tradeoffs and escalation. Advisor acceptance does not substitute for Owner merge or physical device approval.
- Dott/Supervisor + Lead Developer: autonomous planning, implementation, child task coordination, focused verification, defect repair and iteration; report evidence and review-ready candidates. Architect only when complexity justifies it. Independent QA and independent QC are distinct for full-stack/visual work; independent reviewers inspect actual candidate without inheriting a self-review verdict.
- Strict Native-Only. No Work/Codex unless Owner explicitly authorizes exception. QUALITY → CORRECTNESS → PERFORMANCE → SPEED. Adaptive Execution, Reason Before STOP. No arbitrary task/time caps; continue other unblocked in-scope work when a dependency is blocked. Do not claim scheduled/child execution unless actually supported and invoked. No new schedule or schedule mutation implied by this plan.
- Work on dedicated stable milestone branches from verified development; no direct development/main edits, no force pushes, no auto merge. Stable branch preview alias for physical device testing. Reconcile branch conflicts deliberately and preserve historical branches. No automatic merge/cherry-pick of sandbox PRs.
- Normal iteration: focused validation, then independent QA/QC appropriate to risk. Important integration: full relevant QA and exact-SHA evidence, with protected environments/credentials unchanged. Do not rerun already-passed unchanged tests merely to produce green evidence. Defects return to development then independent re-review. No gate weakening, no false PASS.
- Report root cause, files, before/after, exact tests/results, residual risks, branch/head/commit message, PR status and stable preview URL when relevant. Record state in existing trace log/roadmap, avoid a redundant state engine. Never mark fixture or software-rendered data as real device/live backend evidence.

## 3. Non-negotiable technical invariants

WebAudio sole authoritative clock; 4 beats/global turn; sequenceCounts total global turn budget; miss/hidden/reveal/penalty cannot alter global time. Gauge locked; L9 Finish label/reverse/red, 4 RestFinish and accepted semantics; only AUDIO END ends game. Preserve authored BPM/Space Start. RoomState server CAS, Realtime, Ready, Host Start, preload, frozen MatchManifest, shared epoch and authority intact. No actor/mixer restart for metadata changes. Catalog resolves avatar.characterAssetId → runtime asset → animation profile, preserve legacy fallback. M3 Drophunter/Neurohacker accepted; no name/gender heuristic. Stage ID → Stage Catalog → runtime asset → presentation profile → Stage3D. Maintain accepted screens and content; no broad redesign/refactor. No M4 or Phase 14 work in PC1; minimum mobile performance, security and rights remain PC1 obligations.

## 4. Execution waves and gates

Dependency ordering, not rigid sequential tickets. Each wave has focused branches and candidate review; integrate only by approved merges. Independent lanes may proceed on stable inputs without bypassing integration dependencies.

### W0 — Governance & baseline
Read this plan, full Golden Blueprint V1.1 and current source/docs. Reconcile stale milestone pointers (P5.6/S2 and PR #33 are historical integrated scope; don't reopen accepted screens). Confirm actual current HEAD, CI, PRs, available Library and V9 artifacts, and native capabilities. Record a concise initial gap matrix with screen IDs, exact source paths, observed vs proposed states and priority. Use existing trace log. Do not spend a whole turn only restating this plan if A1/A3 work is actionable. No need for a new engine. Documentation addendum merge remains Owner-gated.

### W1 — PC1-A Core Playable Loop (A1–A4)
A1 Entry/Creator: real account/guest lifecycle, verify/resend/reset and recoverable failures; preserve existing creator/accepted M3 and one-character identity. Inspect before editing; do not rebuild working Auth.
A2 Browser/Waiting Room: create/join/code/full/race/role/READY/START/reconnect/leave, retain current visuals/avatar, accepted stage picker/4 stages and Pop/Solo Easy playable mode. Distinguish ASSETS, READY, match LOADED.
Shared loading: approved Yuna/DANCE UP clean artwork; actual status/progress UI separately driven by loading state; only meaningful full-screen loads (boot, session init, initial character, room connect, substantial transitions). Preserve Preparing Stage panel, never show banner for simple wardrobe/Ready/roster metadata changes. Rights gate.
A3 Gameplay/Results: local score and P/G/C/B/M; only AUDIO END opens true result; return /rooms and play second match without carried score, epoch, actor/preload state. Preserve existing production animation/Finish. Define honest result state for interrupted match. No invented server ranking.
A4 acceptance: exact candidate SHA, focused automated and relevant real Auth/Guest duo, host-only, fresh second match, real error/recovery paths, cold/warm and portrait 390/430, physical iPhone Safari owner test. Historical 75s timeout is correctness evidence, not UX SLA. No five-human or public claims.

### W2A — B1 P4.6 Multiplayer Ensemble
After stable A2/A3 (integration after A4), reconcile draft #23 head d0d25d69eed43670f7841fb40c788878da5c98a1 vs latest development. It was non-mergeable at audit; inspect actual diff and use compatible focused implementation, never blindly merge. #23 P4.6A covers formation/actors only; complete real participant-specific choreography/judgement contract separately, server-authoritative identity/revision and actual events. 2–5 independent actors, frozen slot formation, local focus, no duplicate actor/mixer, no remote choreography inferred from local input/score. Validate rejoin/background, visibility, loading/error, all actual rig combinations, AUD01 and strict real five-human evidence (2/3/5), measured iPhone performance and safe visual fallback preserving timeline. Do not label 5 fixture meshes as 5 humans.

### W2B — B2 V9 Animation Pilot
Can pilot local actor independently with stable A3, then verify with B1. Candidate V8-R2 a3e1f75 (verify exact authorized pack/asset hashes before import). 9 shared normals: B13 B16 B20 B22 I06 I20 I22 V6-22 A07. 4 shared idle/emote: V6-19 V7-56 V7-51 V7-58 (last two one-shot). No new Finish Ready; keep production Finish/Recovery. Do not auto-map emotes to every MISS, use four Drophunter-only normals as shared pool, or promote unapproved motions. No #19/#35 merge as shortcut. Feature flag default production; verify A/B on both actual rigs/accepted wardrobe, full-song Normal/Idle/Miss/Finish, entry/exit/blends/contact/silhouette/root motion, front/3/4 and physical iPhone FPS/memory/thermal, combined ensemble budget. If candidate is unsafe, rollback flag; keep B2 pending and escalate exception, never silently remove V9. Production enable is separate gate.

### W3A — B3 Profile, Progression & Rewards
After account/result contracts stable. Real persisted profile, authorized edits within one-character rules, XP/level/coin reward path from verifiable eligible completion. No unverified score/rank-dependent reward. Design idempotent server award keyed by match/account, atomic ledger, retry/disconnect/multi-tab no duplicate reward; account vs guest separation. Show actual progression and honest pending/error states. Propose a small versioned XP/coin config for Advisor review, no real-money conversion or unapproved public economics. Schema changes via versioned reviewed migration with isolation and rollback; no live shared DB changes or new grants without explicit authorization.

### W3B — B5 Settings
Can proceed independently after A1–A3 settings contracts stable. Audio, input, camera/layout/device preferences; preserve legacy settings, local defaults and reset. No gauge recalibration or hidden live clock/ready changes. Cross-device sync only if supported by real data contract. Mobile accessibility and touch/keyboard smoke.

### W4 — B4 Shop / Inventory / Wardrobe
Depends on B3 authorized ledger/reward and profile identity; read-only concept/asset work may precede. Separate Shop, Inventory and Creator. Full-body M3 preview, thumbnails for hair/top/bottom/shoes/accessory as allowed, selected detail, Try On/Buy/Equip/Unequip, Owned/Equipped/Incompatible/Insufficient Balance states. Server-side ownership/balance/compatibility, atomic/idempotent purchase, rollback and persistence, frozen look in active match; do not replace character identity on ordinary updates. Cosmetics only; no payment/trade/bonuses. Use legitimate existing assets; no fabricated catalogue ownership. Preserve approved creator and runtime assembler.

### W5 — B6/B7 Operations, security, rights and complete MVP
B6 review begins W0 and continues all waves: least privilege, RoomState write lockdown, same-origin, credential scope, rate/abuse, secure admin boundaries, no raw tokens/emails in telemetry, retry/recovery runbook, content/asset license ledger and audience rights. Keep existing internal tools private; no public music/chart writes or new privileges without approval. Measure service reliability/entry/drop and document rollback. No blanket DB reset.
B7 integration: full A–Z account and Guest flows, 2/3/5 real remote dancers, both rigs full-song, verified reward → purchase/equip → next game, persistence/settings/ops. Exact integrated SHA, independent technical QA and product/visual QC, portrait/cold/warm and actual iPhone; document known device limitations. Owner final acceptance and explicit invite-beta go-live. If any mandatory lane pending, report PARTIAL/BLOCKED, not Complete MVP; scope exception only Owner. Public release gate separate with Auth production URL/reset, rights/privacy/abuse, deployment approval.

## 5. Acceptance, execution and escalation

- PC1-A and PC1-B are distinct gates. Preserve all historical Phase 0–14 IDs and P4.6/V9 tracks. Do not mark Phase 7–13 complete beyond actual accepted scope.
- Use evidence tied to SHA, asset hash, route, viewport, real/fixture distinction, logs/screens/video, device and cold/warm. For visual features, QC must view rendered results, judge fit against Blueprint and game feel, not just automated PASS. Owner iPhone is primary physical acceptance.
- No fabricated numerical progress or SLA. Set measured performance targets with Advisor; ask Owner only if significant quality/cap/scope tradeoff.
- Escalation: exact merge SHA, major architecture/gameplay changes, protected resource/credential/schema deployment changes, actual rights uncertainty, extra cost, public/beta release, inability to meet mandatory scope or meaningful product tradeoff. Bundle questions rather than ask one at a time. On unresolved gate, continue independent safe lane; no bypass.
- PC2 deferred: M4, global Phase 14, expanded modes/venues/social/economy/live ops, additional motion polish and new Finish. Do not remove PC1 minimal hardening or V9/P4.6.
- Current first execution: W0 quick reconciliation then W1 focused A1/A3/Shared Loading gap implementation (prioritize actual critical-path gaps after source inspection). Do not redo accepted screens or start W2 integration before W1 dependencies. First candidate on a dedicated work branch from latest development, no automatic merge. W0 planning is not PC1 implementation acceptance.

## 6. Handoff instruction for Dott

Owner approved Golden Product Blueprint V1.1, Deputy Director Protocol and O1–O7. Use this document as the approved execution plan; read pinned GitHub revision, actual repo instructions/trace and Golden V1.1 files. Start W0 + first actionable W1 gap, not another broad planning-only iteration. Strict Native-Only and independent QA/QC, Reason Before STOP, stable milestone branches, no merge without Owner. Execute the approved scope, inspect actual evidence, repair failures and continue unblocked work. If any required source is unavailable, identify exact blocker and continue other useful work. Provide a review-ready evidence report for Advisor with actual branch/SHA, tests, visual evidence, risks and next dependencies. Do not claim a future run or automatic callback unless the runtime actually provides it. No production/public release or schedule changes authorized by this handoff.